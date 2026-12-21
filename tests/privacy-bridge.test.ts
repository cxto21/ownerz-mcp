import { describe, expect, it } from "vitest";
import {
  completePrivacyBridgeIntent, createPrivacyBridgeIntent, getPrivacyBridgeIntent,
  planPrivacyBridge, privacyBridgeStatus, recordPrivacyBridgeBurn,
  PRIVACY_BRIDGE_PIN, PRIVACY_BRIDGE_SEPOLIA,
} from "../src/privacy-bridge";
import { webCatalog } from "../src/app-catalog";
import { appPage } from "../src/app-page";
import type { AuthContext, Env } from "../src/types";

const enabled = { PRIVACY_BRIDGE_ENABLED: "true" } as Env;
const auth = { accountId: "acct_1" } as AuthContext;

function fakeEnv() {
  const rows: Record<string, unknown>[] = [];
  const DB = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("COUNT(*)")) return { n: rows.length };
              if (sql.includes("idempotency_key = ?")) {
                return rows.find((r) => r.account_id === args[0] && r.idempotency_key === args[1]) ?? null;
              }
              return rows.find((r) => r.id === args[0] && r.account_id === args[1]) ?? null;
            },
            async all() { return { results: rows }; },
            async run() {
              if (sql.startsWith("INSERT")) {
                rows.push({
                  id: args[0], account_id: args[1], idempotency_key: args[2], direction: args[3],
                  evm_chain: args[4], amount_usd: args[5], amount_micro_usdc: args[6],
                  status: "created", burn_tx_hash: null, claim_tx_hash: null,
                  attestation_status: null, created_at: args[7], updated_at: args[8],
                });
              } else if (sql.includes("burn_tx_hash = ?")) {
                const row = rows.find((r) => r.id === args[2])!;
                row.burn_tx_hash = args[0]; row.status = "attestation_pending";
              } else if (sql.includes("claim_tx_hash = ?")) {
                const row = rows.find((r) => r.id === args[2])!;
                row.claim_tx_hash = args[0]; row.status = "completed";
              } else if (sql.includes("attestation_status = ?")) {
                const row = rows.find((r) => r.id === args[3])!;
                row.attestation_status = args[0]; row.status = args[1];
              }
              return { success: true };
            },
          };
        },
      };
    },
  };
  return { PRIVACY_BRIDGE_ENABLED: "true", DB } as unknown as Env;
}

describe("privacy bridge live testnet", () => {
  it("status is live_testnet with pinned upstream, mainnet off", () => {
    const status = privacyBridgeStatus(enabled);
    expect(status.status).toBe("live_testnet");
    expect(status.execution_enabled).toBe(true);
    expect(status.mainnet_enabled).toBe(false);
    expect(status.upstream.pinned.version).toBe(PRIVACY_BRIDGE_PIN.version);
    expect(status.starknet_sepolia.inboundAnonymizer).toBe(PRIVACY_BRIDGE_SEPOLIA.inboundAnonymizer);
    expect(privacyBridgeStatus({} as Env).status).toBe("gated_not_enabled");
  });

  it("builds an executable Base Sepolia plan with exact micro-USDC and pinned contracts", () => {
    const out = planPrivacyBridge(enabled, { direction: "evm_to_pool", evm_chain: "base_sepolia", amount_usd: "25.50" });
    expect(out.plan.executable).toBe(true);
    expect(out.plan.credits_charged).toBe(0);
    expect(out.plan.amount_micro_usdc).toBe("25500000");
    expect(out.plan.evm_chain_id).toBe(84532);
    expect(out.plan.contracts.anonymizer).toBe(PRIVACY_BRIDGE_SEPOLIA.inboundAnonymizer);
    expect(out.plan.steps.join(" ")).toContain("never re-pay");
  });

  it("rejects mainnet chains even if the approval flag is set", () => {
    const env = { PRIVACY_BRIDGE_ENABLED: "true", PRIVACY_BRIDGE_MAINNET_APPROVED: "true" } as Env;
    expect(() => planPrivacyBridge(env, { evm_chain: "base", amount_usd: 25 }))
      .toThrowError(/Mainnet Privacy Bridge is disabled/);
  });

  it("rejects negative, oversized, and over-precise amounts", () => {
    for (const amount_usd of ["-5", "0.50", "1000.01", "1.1234567", "abc"]) {
      expect(() => planPrivacyBridge(enabled, { amount_usd }), amount_usd).toThrowError();
    }
  });

  it("catalog card is live and never a navbar item", () => {
    const tool = webCatalog().find((item) => item.id === "privacy_bridge");
    expect(tool?.availability).toBe("live");
    expect(tool?.runMode).toBe("panel");
    expect(tool?.description).toContain("mainnet is off");
  });

  it("app panel never joins a possibly-undefined Privacy Bridge field", () => {
    const html = appPage("https://ownerz.naiamstudio.com");
    expect(html).not.toContain("data.honest_limits.join");
    expect(html).not.toContain("data.gates_before_execution.join");
    expect(html).toContain("gates_before_mainnet");
  });

  it("intent lifecycle: idempotent create, burn once, attestation, complete once", async () => {
    const env = fakeEnv();
    const input = { direction: "evm_to_pool", evm_chain: "base_sepolia", amount_usd: "5", idempotency_key: "k1" };
    const created = await createPrivacyBridgeIntent(env, auth, input);
    // The /app panel joins these arrays on every Privacy Bridge button;
    // the intent response must carry them (regression: undefined.join).
    expect(created.honest_limits.join("\n")).toContain("Testnet only");
    expect(created.gates_before_mainnet.join("\n")).toContain("legal review");
    const dup = await createPrivacyBridgeIntent(env, auth, input);
    expect(dup.honest_limits.join("\n")).toContain("Testnet only");
    expect(dup.duplicate).toBe(true);
    expect(dup.intent.intent_id).toBe(created.intent.intent_id);
    await expect(createPrivacyBridgeIntent(env, auth, { ...input, amount_usd: "6" }))
      .rejects.toThrowError(/different input/);

    const burn = "0x" + "ab".repeat(32);
    const intentId = created.intent.intent_id as string;
    await recordPrivacyBridgeBurn(env, auth, intentId, { burn_tx_hash: burn });
    await expect(recordPrivacyBridgeBurn(env, auth, intentId, { burn_tx_hash: "0x" + "cd".repeat(32) }))
      .rejects.toThrowError(/never re-pay/);

    const polled = await getPrivacyBridgeIntent(env, auth, intentId, {
      fetchFn: async (url) => {
        expect(String(url)).toContain("/v2/messages/6?transactionHash=" + burn);
        return Response.json({ messages: [{ status: "complete" }] });
      },
    });
    expect(polled.intent.status).toBe("attestation_ready");

    const claim = "0x" + "ef".repeat(32);
    const done = await completePrivacyBridgeIntent(env, auth, intentId, { claim_tx_hash: claim });
    expect(done.intent.status).toBe("completed");
    const again = await completePrivacyBridgeIntent(env, auth, intentId, { claim_tx_hash: claim });
    expect(again.duplicate).toBe(true);
  });
});
