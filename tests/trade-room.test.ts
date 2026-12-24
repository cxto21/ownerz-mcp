import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  acceptTradeRoom, addTradePortion, cancelTradeRoom, confirmTradeRoom,
  createTradeRoom, expireTradeRooms, getTradeRoom, listTradeChatMessages,
  postTradeChatMessage, removeTradePortion, TRADE_CHAT_ALGS, tradeChatBadge,
  updateTradePortion, validateTradeRoomInput,
} from "../src/trade-room";
import { validateSignIntentInput } from "../src/sign-intents";
import {
  CHANNEL_CLASSICAL_ALG, CHANNEL_HYBRID_ALG, CHANNEL_PQC_ALG,
} from "../src/channel-pqc-crypto";
import type { AuthContext, Env } from "../src/types";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

// Fixtures only: fake addresses, in-memory SQLite as a D1 double.
// Sepolia pilot logic only; no RPC, no funds, no settlement.
const A1 = `0x${"a1".repeat(32)}`;
const A2 = `0x${"a2".repeat(32)}`;
const B1 = `0x${"b1".repeat(32)}`;
const OUTSIDER = `0x${"ee".repeat(32)}`;

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
  async batch(statements: FakeStatement[]) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(
    join(process.cwd(), "migrations", "0042_trade_rooms.sql"), "utf8"));
  const env = {
    DB: new FakeD1(db),
    KV: { get: async () => null, put: async () => undefined },
    STARKNET_RPC_URL: "https://example.invalid/rpc",
    STARKNET_CHAIN_ID: "SN_SEPOLIA",
    USDC_ADDRESS: `0x${"11".repeat(32)}`,
    CHECKOUT_CONTRACT_ADDRESS: `0x${"22".repeat(32)}`,
    STRK20_HELPER_ADDRESS: `0x${"33".repeat(32)}`,
  } as unknown as Env;
  const auth = (wallet: string, network?: AuthContext["network"]): AuthContext => ({
    accountId: `acct_${wallet.slice(2, 6)}`, apiKeyId: "key_1",
    walletAddress: wallet, scopes: [], spendingCapCredits: 0, network,
  });
  return { env, db, auth };
}

const roomInput = () => ({
  title: "Sepolia swap",
  sides: {
    a: {
      signers: [A1, A2],
      portions: [
        { signer_address: A1, token: "STRK", amount: "2.5", mode: "private" },
        { signer_address: A2, token: "USDC", amount: "10", mode: "public" },
      ],
    },
    b: {
      signers: [B1],
      portions: [
        { signer_address: B1, token: "USDC", amount: "7.25", mode: "public" },
        { signer_address: B1, token: "STRK", amount: "1", mode: "private" },
      ],
    },
  },
});

describe("trade room validation (Sepolia only)", () => {
  it("normalizes independent portions, tokens, rails and recipients", () => {
    const terms = validateTradeRoomInput(roomInput(), A1);
    expect(terms.signers).toHaveLength(3);
    expect(terms.portions.map((p) => [p.token, p.amount_display, p.mode]))
      .toEqual([
        ["STRK", "2.5", "private"], ["USDC", "10", "public"],
        ["USDC", "7.25", "public"], ["STRK", "1", "private"],
      ]);
    expect(terms.portions[0].amount_atomic).toBe("2500000000000000000");
    expect(terms.portions[0].recipient_address).toBe(B1);
    expect(terms.portions[2].recipient_address).toBe(A1);
  });

  it("rejects >5 signers, creator off side a, duplicate and bad amounts", () => {
    const six = roomInput();
    six.sides.a.signers = [A1, A2,
      `0x${"a3".repeat(32)}`, `0x${"a4".repeat(32)}`,
      `0x${"a5".repeat(32)}`, `0x${"a6".repeat(32)}`];
    expect(() => validateTradeRoomInput(six, A1)).toThrow(/1\.\.5 signers/);
    expect(() => validateTradeRoomInput(roomInput(), B1)).toThrow(/side a/);
    const dup = roomInput();
    dup.sides.b.signers = [A2];
    dup.sides.b.portions = dup.sides.b.portions.map(
      (p) => ({ ...p, signer_address: A2 }));
    expect(() => validateTradeRoomInput(dup, A1)).toThrow(/only once/);
    const badAmount = roomInput();
    badAmount.sides.b.portions[0].amount = "0.0000001"; // 7 dp > USDC 6
    expect(() => validateTradeRoomInput(badAmount, A1)).toThrow(/decimal places/);
    const zero = roomInput();
    zero.sides.b.portions[0].amount = "0";
    expect(() => validateTradeRoomInput(zero, A1)).toThrow(/> 0/);
  });

  it("rejects mainnet credentials and outsiders", async () => {
    const { env, auth } = makeEnv();
    await expect(createTradeRoom(env, auth(A1, "starknet-mainnet"), roomInput()))
      .rejects.toThrow(/Sepolia only/);
    const room = await createTradeRoom(env, auth(A1), roomInput());
    await expect(getTradeRoom(env, auth(OUTSIDER), room.trade_room_id))
      .rejects.toThrow(/not found/);
    expect(room.network).toBe("starknet-sepolia");
    expect(room.settled).toBe(false);
  });
});

describe("trade room state machine", () => {
  it("accept locks each signer, both sides locked, then confirm releases pending only", async () => {
    const { env, auth } = makeEnv();
    const room = await createTradeRoom(env, auth(A1), roomInput());
    await expect(confirmTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash })).rejects.toThrow(/Both sides must lock/);
    await expect(acceptTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: "stale" })).rejects.toThrow(/does not match/);

    let view = await acceptTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    expect(view.status).toBe("open");
    expect(view.sides.a.locked).toBe(1);
    expect(view.escrow_intents).toHaveLength(1);
    expect(view.escrow_intents[0].status).toBe("awaiting_onchain_lock");
    expect(view.escrow_intents[0].mode).toBe("private");
    // Idempotent re-accept: no duplicate intent.
    view = await acceptTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    expect(view.escrow_intents).toHaveLength(1);

    view = await acceptTradeRoom(env, auth(A2), room.trade_room_id,
      { terms_hash: room.terms_hash });
    expect(view.status).toBe("open");
    view = await acceptTradeRoom(env, auth(B1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    expect(view.status).toBe("locked");
    expect(view.sides).toEqual({
      a: { signers: 2, locked: 2, confirmed: 0, cancel_requested: 0 },
      b: { signers: 1, locked: 1, confirmed: 0, cancel_requested: 0 },
    });
    expect(view.escrow_intents).toHaveLength(4);
    expect(view.settlement_status).toBe("awaiting_confirmation");

    // Locked terms are immutable.
    await expect(updateTradePortion(env, auth(A1), room.trade_room_id,
      view.portions[0].portion_id, { amount: "3" }))
      .rejects.toThrow(/immutable/);

    view = await confirmTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    expect(view.status).toBe("locked");
    view = await confirmTradeRoom(env, auth(A2), room.trade_room_id,
      { terms_hash: room.terms_hash });
    view = await confirmTradeRoom(env, auth(B1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    expect(view.status).toBe("confirmed");
    expect(view.settlement_status).toBe("release_pending_operator");
    expect(view.settled).toBe(false);
    expect(view.escrow_intents.every(
      (i) => i.status === "release_pending_operator"
        && i.settled_at === null && i.release_tx_hash === null)).toBe(true);
    await expect(cancelTradeRoom(env, auth(A1), room.trade_room_id))
      .rejects.toThrow(/cannot be cancelled/);
  });

  it("editing a portion resets acceptances, voids lock intents and rehashes terms", async () => {
    const { env, auth } = makeEnv();
    const room = await createTradeRoom(env, auth(A1), roomInput());
    await acceptTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    const own = room.portions.find((p) => p.signer_address === A2)!;
    await expect(updateTradePortion(env, auth(A1), room.trade_room_id,
      own.portion_id, { amount: "11" })).rejects.toThrow(/Only the portion/);
    const view = await updateTradePortion(env, auth(A2), room.trade_room_id,
      own.portion_id, { amount: "11.5", mode: "private" });
    expect(view.terms_version).toBe(2);
    expect(view.terms_hash).not.toBe(room.terms_hash);
    expect(view.sides.a.locked).toBe(0);
    expect(view.escrow_intents).toHaveLength(0);
    await expect(acceptTradeRoom(env, auth(B1), room.trade_room_id,
      { terms_hash: room.terms_hash })).rejects.toThrow(/does not match/);

    const added = await addTradePortion(env, auth(B1), room.trade_room_id,
      { token: "STRK", amount: "0.5", mode: "public" });
    expect(added.portions).toHaveLength(5);
    expect(added.terms_version).toBe(3);
    const extra = added.portions.find(
      (p) => p.signer_address === B1 && p.amount === "0.5")!;
    const removed = await removeTradePortion(
      env, auth(B1), room.trade_room_id, extra.portion_id);
    expect(removed.portions).toHaveLength(4);
    const lastOfA2 = removed.portions.find((p) => p.signer_address === A2)!;
    await expect(removeTradePortion(env, auth(A2), room.trade_room_id,
      lastOfA2.portion_id)).rejects.toThrow(/at least one portion/);
  });

  it("cancel while open voids intents; locked cancel needs every signer and refunds pending", async () => {
    const { env, auth } = makeEnv();
    const open = await createTradeRoom(env, auth(A1), roomInput());
    await acceptTradeRoom(env, auth(A1), open.trade_room_id,
      { terms_hash: open.terms_hash });
    let view = await cancelTradeRoom(env, auth(B1), open.trade_room_id);
    expect(view.status).toBe("cancelled");
    expect(view.escrow_intents).toHaveLength(0);
    expect(view.settlement_status).toBe("nothing_locked");

    const locked = await createTradeRoom(env, auth(A1), roomInput());
    for (const wallet of [A1, A2, B1]) {
      view = await acceptTradeRoom(env, auth(wallet), locked.trade_room_id,
        { terms_hash: locked.terms_hash });
    }
    expect(view.status).toBe("locked");
    view = await cancelTradeRoom(env, auth(A1), locked.trade_room_id);
    expect(view.status).toBe("locked");
    expect(view.sides.a.cancel_requested).toBe(1);
    view = await cancelTradeRoom(env, auth(A2), locked.trade_room_id);
    expect(view.status).toBe("locked");
    view = await cancelTradeRoom(env, auth(B1), locked.trade_room_id);
    expect(view.status).toBe("cancelled");
    expect(view.settlement_status).toBe("refund_pending_operator");
    expect(view.escrow_intents.every(
      (i) => i.status === "refund_pending_operator"
        && i.refund_tx_hash === null)).toBe(true);
  });

  it("expiry refunds pending, purges chat and blocks confirm", async () => {
    const { env, db, auth } = makeEnv();
    const room = await createTradeRoom(env, auth(A1), roomInput());
    await acceptTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash });
    await postTradeChatMessage(env, auth(A1), room.trade_room_id, {
      ciphertext: "Y2lwaGVydGV4dA==", iv: "aXY=",
    });
    db.prepare("UPDATE trade_rooms SET expires_at = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) - 1, room.trade_room_id);
    expect(await expireTradeRooms(env)).toEqual({ expired: 1, scanned: 1 });
    const view = await getTradeRoom(env, auth(A1), room.trade_room_id);
    expect(view.status).toBe("expired");
    expect(view.settlement_status).toBe("refund_pending_operator");
    await expect(confirmTradeRoom(env, auth(A1), room.trade_room_id,
      { terms_hash: room.terms_hash })).rejects.toThrow(/expired/);
    const chat = await listTradeChatMessages(env, auth(A1), room.trade_room_id);
    expect(chat.messages).toHaveLength(0);
  });
});

describe("trade chat ciphertext + PQC badge", () => {
  it("alg ids match the channel envelope and badge names the layer", () => {
    expect(TRADE_CHAT_ALGS.pqc).toBe(CHANNEL_PQC_ALG);
    expect(TRADE_CHAT_ALGS.hybrid).toBe(CHANNEL_HYBRID_ALG);
    expect(TRADE_CHAT_ALGS.classical).toBe(CHANNEL_CLASSICAL_ALG);
    expect(tradeChatBadge("pqc")).toBe("PQC · ML-KEM-768");
    expect(tradeChatBadge("classical")).toContain("explicit");
  });

  it("stores ciphertext only, rejects plaintext and alg/layer mismatch", async () => {
    const { env, auth } = makeEnv();
    const room = await createTradeRoom(env, auth(A1), roomInput());
    const posted = await postTradeChatMessage(env, auth(B1), room.trade_room_id, {
      ciphertext: "Y2lwaGVydGV4dA==", iv: "aXY=",
    });
    expect(posted.layer).toBe("pqc");
    expect(posted.badge).toBe("PQC · ML-KEM-768");
    await expect(postTradeChatMessage(env, auth(A1), room.trade_room_id, {
      ciphertext: "Y2lwaGVy", iv: "aXY=", text: "hello",
    })).rejects.toThrow(/ciphertext only/);
    await expect(postTradeChatMessage(env, auth(A1), room.trade_room_id, {
      ciphertext: "Y2lwaGVy", iv: "aXY=",
      alg: TRADE_CHAT_ALGS.classical, layer: "pqc",
    })).rejects.toThrow(/no silent downgrade/);
    await expect(postTradeChatMessage(env, auth(A1), room.trade_room_id, {
      ciphertext: "not base64!!", iv: "aXY=",
    })).rejects.toThrow(/base64/);
    const chat = await listTradeChatMessages(env, auth(A2), room.trade_room_id);
    expect(chat.ciphertext_only).toBe(true);
    expect(chat.messages).toHaveLength(1);
    expect(chat.messages[0].side).toBe("b");
    expect(chat.messages[0].badge).toBe("PQC · ML-KEM-768");
    await expect(listTradeChatMessages(env, auth(OUTSIDER), room.trade_room_id))
      .rejects.toThrow(/not found/);
  });
});

describe("trade sign intents", () => {
  it("trade_lock/trade_confirm target the room page", () => {
    const lock = validateSignIntentInput(
      { action: "trade_lock", target_id: "trade_abc123" });
    expect(lock.targetPath).toBe("/trade/trade_abc123");
    expect(lock.amountLabel).toContain("Sepolia");
    const confirm = validateSignIntentInput(
      { action: "trade_confirm", target_id: "trade_abc123" });
    expect(confirm.targetPath).toBe("/trade/trade_abc123");
    expect(() => validateSignIntentInput({ action: "trade_lock" }))
      .toThrow(/target_id/);
  });
});

describe("trade room page + wiring (canonical client)", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

  it("page client speaks sides/signers/portions, session wallet, terms_hash", async () => {
    const { tradeRoomPage, TRADE_ROOM_CHAT_ALG } = await import("../src/trade-room-page");
    const page = tradeRoomPage("https://ownerz.naiamstudio.com") + TRADE_CLIENT_JS;
    expect(TRADE_ROOM_CHAT_ALG).toBe(CHANNEL_PQC_ALG);
    // Session wallet identifies the side A signer.
    expect(page).toContain('api("/api/session")');
    expect(page).toContain("wallet_address");
    // Create requires counterparty signer + portions on both sides.
    expect(page).toContain("sides: {");
    expect(page).toContain("a: { signers: [own], portions:");
    expect(page).toContain("b: { signers: [counterparty], portions:");
    expect(page).toContain("counterparty signer wallet for side B");
    // Accept = lock terms_hash; confirm after locked, same hash.
    expect(page).toContain('"/accept"');
    expect(page).toContain('"/confirm"');
    expect(page).toContain("terms_hash: room.terms_hash");
    expect(page).toContain("confirmBtn.disabled = busy || !locked");
    // Signing links via sign-intents, both actions.
    expect(page).toContain('api("/api/sign-intents"');
    expect(page).toContain('requestSignUrl("trade_lock")');
    expect(page).toContain('requestSignUrl("trade_confirm")');
    // Portion CRUD on the canonical routes.
    expect(page).toContain('"/portions"');
    expect(page).toContain('{ method: "PUT"');
    expect(page).toContain('{ method: "DELETE"');
    // No legacy offer/join/lock contract remains.
    expect(page).not.toContain("/join");
    expect(page).not.toContain("/offer");
    expect(page).not.toContain('"/lock"');
    expect(page).not.toContain("you_offer");
    expect(page).not.toContain("ownerz.trade-room.v1");
  });

  it("chat uses secret-vault.js OwnerzChannelPqc ML-KEM envelope + fragment", async () => {
    const { tradeRoomPage } = await import("../src/trade-room-page");
    const page = tradeRoomPage("https://ownerz.naiamstudio.com", "trade_abcdefghijklmnop") + TRADE_CLIENT_JS;
    expect(page).toContain('script.src = "/assets/secret-vault.js"');
    expect(page).toContain("window.OwnerzChannelPqc");
    expect(page).toContain("encryptChannelJson(");
    expect(page).toContain("decryptChannelJson(m.ciphertext, secret, roomId)");
    expect(page).toContain('secret, roomId, "pqc")');
    expect(page).toContain("PQC · ML-KEM-768");
    expect(page).toContain("#k=");
    expect(page).toContain("after_id=");
    expect(page).toContain("message_id");
    // No hand-rolled symmetric chat key as the send path.
    expect(page).not.toContain("ownerz-trade-room-aes256gcm");
  });

  it("index wires page + API routes; sidebar and catalog link Trade room", () => {
    const index = read("src/index.ts");
    for (const route of [
      'app.get("/trade"', 'app.get("/trade/:id"',
      'app.post("/api/trade-rooms"', 'app.get("/api/trade-rooms/:id"',
      'app.post("/api/trade-rooms/:id/portions"',
      'app.put("/api/trade-rooms/:id/portions/:portionId"',
      'app.delete("/api/trade-rooms/:id/portions/:portionId"',
      'app.post("/api/trade-rooms/:id/accept"',
      'app.post("/api/trade-rooms/:id/confirm"',
      'app.post("/api/trade-rooms/:id/cancel"',
      'app.get("/api/trade-rooms/:id/messages"',
      'app.post("/api/trade-rooms/:id/messages"',
    ]) expect(index, route).toContain(route);
    expect(read("src/navbar.ts")).toContain('["/trade", "Trade room"]');
    expect(read("src/app-catalog.ts")).toContain('id: "trade_room"');
    expect(read("src/app-page.ts") + read("src/app-client.js")).toContain('id === "trade_room"');
    expect(read("docs/trade-room.md")).toContain("accept = lock");
  });

  it("catalog entry is free and Sepolia-only classified", async () => {
    const { webCatalog } = await import("../src/app-catalog");
    const { TOOL_COST_CLASSIFICATION } = await import("../src/tool-cost");
    const entry = webCatalog().find((tool: any) => tool.id === "trade_room") as any;
    expect(entry).toBeTruthy();
    expect(entry.baseCredits).toBe(0);
    expect(entry.networks).toEqual(["starknet-sepolia"]);
    expect(TOOL_COST_CLASSIFICATION.trade_room.networks)
      .toEqual(["starknet-sepolia"]);
  });
});
