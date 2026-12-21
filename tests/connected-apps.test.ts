import { describe, expect, it, vi } from "vitest";
import { connectedApps, connectedAppsStatus, CONNECTED_APPS_DISCLOSURE } from "../src/connected-apps";
import { findTool } from "../src/tools/registry";

const auth = { accountId: "acc_beta", apiKeyId: "key_1", walletAddress: "0xabc", scopes: ["tools:run"], spendingCapCredits: 100 } as any;
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fakeDb() {
  const rows: any[] = []; const ledger: any[] = []; let balance = 10;
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes("COUNT(*)")) return { n: rows.filter((r) => r.account_id === args[0]).length };
      return rows.find((r) => r.account_id === args[0] && r.agent_id === args[1] && r.app === args[2]) ?? null;
    },
    all: async () => ({ results: rows.filter((r) => r.account_id === args[0] && r.agent_id === args[1]) }),
    run: async () => {
      if (sql.startsWith("INSERT INTO connected_app_connections")) {
        rows.push({ id: args[0], account_id: args[1], agent_id: args[2], app: args[3], subject: args[4], connected_account_id: null, status: "pending", created_at: args[5] });
      } else if (sql.includes("SET connected_account_id")) {
        const r = rows.find((x) => x.id === args[2]); if (r) { r.connected_account_id = args[0]; r.status = "pending"; }
      } else if (sql.includes("SET status")) {
        const r = rows.find((x) => x.id === args[2]); if (r) r.status = args[0];
      } else if (sql.startsWith("DELETE FROM connected_app_connections")) {
        const i = rows.findIndex((x) => x.id === args[0]); if (i >= 0) rows.splice(i, 1);
      } else if (sql.includes("balance_credits = balance_credits -")) {
        if (balance < args[0]) return { meta: { changes: 0 } }; balance -= args[0];
      } else if (sql.includes("balance_credits = balance_credits +")) { balance += args[0]; }
      else if (sql.startsWith("INSERT INTO ledger_entries")) ledger.push(args);
      return { meta: { changes: 1 } };
    },
  });
  return { rows, ledger, balance: () => balance,
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => { for (const s of stmts) await s.run(); } };
}
const env = (db: any, extra: any = {}) => ({ DB: db, COMPOSIO_CONNECTED_APPS_ENABLED: "true",
  COMPOSIO_API_KEY: "test-project-key", COMPOSIO_BETA_ACCOUNT_IDS: "acc_beta", ...extra }) as any;

describe("connected apps closed read-only beta", () => {
  it("is gated fail-closed without flag, key, or beta allowlist; disclosure makes no PQC claim", async () => {
    const db = fakeDb();
    expect(connectedAppsStatus({} as any).enabled).toBe(false);
    expect(CONNECTED_APPS_DISCLOSURE).toContain("not anonymous, not PQC");
    await expect(connectedApps(env(db, { COMPOSIO_BETA_ACCOUNT_IDS: "someone_else" }), auth,
      { action: "list" }, "https://ownerz.example")).rejects.toMatchObject({ code: "provider_not_enabled" });
    await expect(connectedApps(env(db, { COMPOSIO_API_KEY: undefined }), auth,
      { action: "list" }, "https://ownerz.example")).rejects.toMatchObject({ code: "provider_not_enabled" });
    const tool = findTool("connected_apps");
    expect(tool?.availability).toBe("gated");
    expect(tool?.privacyLevel).toBe("processor");
    expect(tool?.description).toContain("not anonymous, not PQC");
  });

  it("rejects caller-supplied subjects and write tools", async () => {
    const db = fakeDb();
    await expect(connectedApps(env(db), auth,
      { action: "execute", app: "github", tool: "GITHUB_CREATE_AN_ISSUE", arguments: {} },
      "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(connectedApps(env(db), auth,
      { action: "list", subject: "own_forged" } as any,
      "https://ownerz.example")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("connects with an opaque subject, executes read-only for 1 credit, disconnects revoke-then-delete", async () => {
    const db = fakeDb(); const calls: { url: string; body: any }[] = [];
    const fetchImpl = vi.fn(async (url: string, init: any = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ url: String(url), body });
      if (String(url).includes("/auth_configs")) return jsonRes({ items: [{ id: "ac_test123" }] });
      if (String(url).endsWith("/connected_accounts/link")) return jsonRes({ redirect_url: "https://connect.composio.dev/link/x", connected_account_id: "ca_test1" });
      if (String(url).includes("/tools/execute/")) return jsonRes({ successful: true, data: [{ name: "repo" }] });
      if (init.method === "DELETE") return jsonRes({ deleted: true });
      if (String(url).endsWith("/revoke")) return jsonRes({ revoked_tokens: ["access_token"] });
      return jsonRes({ id: "ca_test1", status: "ACTIVE" });
    }) as any;
    const connect = await connectedApps(env(db), auth, { action: "connect", app: "github", agent_id: "agent-a" }, "https://ownerz.example", fetchImpl);
    expect(connect.connect_url).toContain("connect.composio.dev");
    const linkCall = calls.find((c) => c.url.endsWith("/connected_accounts/link"))!;
    expect(linkCall.body.user_id).toMatch(/^own_[0-9a-f]{32}$/);
    expect(JSON.stringify(linkCall.body)).not.toContain("acc_beta");
    expect(JSON.stringify(linkCall.body)).not.toContain("0xabc");
    const exec = await connectedApps(env(db), auth,
      { action: "execute", app: "github", agent_id: "agent-a", tool: "GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER", arguments: {} },
      "https://ownerz.example", fetchImpl);
    expect(exec.credits).toBe(1); expect(db.balance()).toBe(9);
    const list = await connectedApps(env(db), auth, { action: "list", agent_id: "agent-a" }, "https://ownerz.example", fetchImpl);
    expect(list.connections).toEqual([expect.objectContaining({ app: "github", status: "active" })]);
    expect(JSON.stringify(list)).not.toContain("own_");
    const disc = await connectedApps(env(db), auth, { action: "disconnect", app: "github", agent_id: "agent-a" }, "https://ownerz.example", fetchImpl);
    expect(disc).toMatchObject({ status: "disconnected", upstream_revoked: true, vendor_deleted: true });
    expect(db.rows).toHaveLength(0);
  });

  it("refunds the credit when the provider call fails", async () => {
    const db = fakeDb();
    db.rows.push({ id: "cac_1", account_id: "acc_beta", agent_id: "default", app: "github",
      subject: "own_x", connected_account_id: "ca_1", status: "active", created_at: 1 });
    const fetchImpl = vi.fn(async (url: string) =>
      String(url).includes("/tools/execute/") ? jsonRes({ successful: false, error: "nope" })
        : jsonRes({ id: "ca_1", status: "ACTIVE" })) as any;
    await expect(connectedApps(env(db), auth,
      { action: "execute", app: "github", tool: "GITHUB_GET_A_REPOSITORY", arguments: { owner: "a", repo: "b" } },
      "https://ownerz.example", fetchImpl)).rejects.toMatchObject({ code: "provider_failed" });
    expect(db.balance()).toBe(10);
  });
});
