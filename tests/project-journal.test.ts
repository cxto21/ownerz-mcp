import { describe, expect, it } from "vitest";
import {
  PROJECT_JOURNAL, appendProjectJournalEntry, canonicalJournalJson,
  computeJournalEntryHash, getProjectJournalSnapshot, journalGenesisHash,
  journalSnapshotHash, listProjectJournalEntries, verifyJournalChain,
  verifyProjectJournal, type JournalEntry,
} from "../src/project-journal";
import type { AuthContext, Env } from "../src/types";

interface DatabaseSyncInstance {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}
type DatabaseSyncConstructor = new (path: string) => DatabaseSyncInstance;
declare const process: { cwd(): string };
const { DatabaseSync } = await import("node:sqlite" as string) as { DatabaseSync: DatabaseSyncConstructor };
const { readFileSync } = await import("node:fs" as string) as { readFileSync(path: string, encoding: string): string };
const { join } = await import("node:path" as string) as { join(...parts: string[]): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: DatabaseSyncInstance, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() { return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.params).changes) } }; }
}
class FakeD1 {
  constructor(private db: DatabaseSyncInstance) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
}

const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"a".repeat(64)}`,
  scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "api_key",
};
const otherAuth: AuthContext = { ...auth, accountId: "acct_2", apiKeyId: "key_2" };
const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };
const readOnlyAuth: AuthContext = { ...auth, scopes: ["balance:read"] };

function makeEnv() {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of ["0049_project_memory.sql", "0050_project_journal.sql", "0054_project_item_display_seq.sql"]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  const addProject = (id: string, accountId: string, network = "starknet-sepolia") => {
    db.prepare(
      `INSERT INTO project_memory_projects
         (id, account_id, network, name, description, status, byte_size, credits_paid, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', 'active', 0, 0, 1, ?, ?)`,
    ).run(id, accountId, network, id, ts, ts);
  };
  addProject("proj_1", "acct_1");
  addProject("proj_2", "acct_1");
  addProject("proj_main", "acct_1", "starknet-mainnet");
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}

async function sha512HexOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("project journal hash format", () => {
  it("matches known-answer preimages for genesis, entry, and snapshot", async () => {
    const scope = { account_id: "acct_1", network: "starknet-sepolia" as const, project_id: "proj_1" };
    const genesis = await journalGenesisHash(scope);
    expect(genesis).toBe(await sha512HexOf(
      'ownerz:project-journal:genesis:v1\n{"account_id":"acct_1","network":"starknet-sepolia","project_id":"proj_1"}',
    ));
    const entryHash = await computeJournalEntryHash({
      ...scope, seq: 1, entry_id: "jrn_test", kind: "note", title: "Hello",
      body: "World", metadata: { b: 2, a: "x" }, actor_id: "key_1",
      created_at: 1_700_000_000, prev_hash: genesis,
    });
    expect(entryHash).toBe(await sha512HexOf(
      `ownerz:project-journal:entry:v1\n{"account_id":"acct_1","actor_id":"key_1","alg":"sha512","body":"World","created_at":1700000000,"entry_id":"jrn_test","kind":"note","metadata":{"a":"x","b":2},"network":"starknet-sepolia","prev_hash":"${genesis}","project_id":"proj_1","seq":1,"title":"Hello","v":1}`,
    ));
    expect(await journalSnapshotHash({ ...scope, entry_count: 1, head_seq: 1, head_hash: entryHash }))
      .toBe(await sha512HexOf(
        `ownerz:project-journal:snapshot:v1\n{"account_id":"acct_1","entry_count":1,"head_hash":"${entryHash}","head_seq":1,"network":"starknet-sepolia","project_id":"proj_1"}`,
      ));
    // A different project never shares a genesis, even for one account.
    expect(await journalGenesisHash({ ...scope, project_id: "proj_2" })).not.toBe(genesis);
    expect(await journalGenesisHash({ ...scope, network: "starknet-mainnet" })).not.toBe(genesis);
  });

  it("canonicalizes metadata independent of key order and rejects non-JSON", () => {
    expect(canonicalJournalJson({ b: [1, { d: 4, c: 3 }], a: null }))
      .toBe('{"a":null,"b":[1,{"c":3,"d":4}]}');
    expect(() => canonicalJournalJson({ bad: Number.NaN })).toThrow(/finite/);
    expect(() => canonicalJournalJson({ bad: undefined })).toThrow(/plain JSON/);
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(() => canonicalJournalJson(cycle)).toThrow(/cycles/);
  });

  it("snapshot refuses a gapped or malformed head", async () => {
    const scope = { account_id: "acct_1", network: "starknet-sepolia" as const, project_id: "proj_1" };
    await expect(journalSnapshotHash({ ...scope, entry_count: 2, head_seq: 3, head_hash: "a".repeat(128) }))
      .rejects.toThrow(/entry_count = head_seq/);
    await expect(journalSnapshotHash({ ...scope, entry_count: 1, head_seq: 1, head_hash: "zz" }))
      .rejects.toThrow(/SHA-512 head_hash/);
  });
});

describe("project journal append and verify", () => {
  it("chains entries from genesis, verifies, and snapshots the head", async () => {
    const { env } = makeEnv();
    const empty = await verifyProjectJournal(env, auth, "proj_1");
    expect(empty).toMatchObject({ valid: true, entry_count: 0, head_seq: 0, credits_charged: 0 });
    expect(empty.head_hash).toBe(await journalGenesisHash({
      account_id: "acct_1", network: "starknet-sepolia", project_id: "proj_1",
    }));
    expect(empty.snapshot_hash).toMatch(/^[0-9a-f]{128}$/);

    const first = await appendProjectJournalEntry(env, auth, "proj_1", {
      kind: "decision", title: "Use SHA-512 chain", body: "Versioned alg id.",
      metadata: { item_id: "dec_1" },
    }) as any;
    expect(first.seq).toBe(1);
    expect(first.prev_hash).toBe(empty.head_hash);
    expect(first.entry_hash).toMatch(/^[0-9a-f]{128}$/);
    expect(first).toMatchObject({ already_stored: false, credits_charged: 0, hash_alg: "sha512", entry_version: 1 });

    const second = await appendProjectJournalEntry(env, auth, "proj_1", {
      title: "Second entry",
    }) as any;
    expect(second.seq).toBe(2);
    expect(second.kind).toBe("note");
    expect(second.prev_hash).toBe(first.entry_hash);

    const verified = await verifyProjectJournal(env, auth, "proj_1");
    expect(verified).toMatchObject({
      valid: true, entry_count: 2, head_seq: 2, head_hash: second.entry_hash,
      broken_at_seq: null, reason: null,
    });
    const snapshot = await getProjectJournalSnapshot(env, auth, "proj_1");
    expect(snapshot).toMatchObject({
      entry_count: 2, head_seq: 2, head_hash: second.entry_hash, verified: true,
    });
    expect(snapshot.snapshot_hash).toBe(verified.snapshot_hash);
    expect(snapshot.snapshot_hash).not.toBe(empty.snapshot_hash);

    const page = await listProjectJournalEntries(env, auth, "proj_1", {}) as any;
    expect(page.total).toBe(2);
    expect(page.entries.map((e: any) => e.seq)).toEqual([1, 2]);
    expect(page.entries[0].body).toBeUndefined();
    expect(page.entries[0].metadata).toEqual({ item_id: "dec_1" });
    const full = await listProjectJournalEntries(env, auth, "proj_1", { order: "desc", full: true, limit: 1 }) as any;
    expect(full.entries[0]).toMatchObject({ seq: 2, body: "" });
    const decisions = await listProjectJournalEntries(env, auth, "proj_1", { kind: "decision" }) as any;
    expect(decisions.total).toBe(1);
  });

  it("concurrent appends serialize onto one chain without forks", async () => {
    const { env } = makeEnv();
    const appended = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        appendProjectJournalEntry(env, auth, "proj_1", { title: `Entry ${i}` })),
    ) as any[];
    expect(appended.map((e) => e.seq).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(appended.map((e) => e.prev_hash)).size).toBe(5);
    expect((await verifyProjectJournal(env, auth, "proj_1")).valid).toBe(true);
  });

  it("idempotency replays the stored entry and rejects changed input", async () => {
    const { env } = makeEnv();
    const input = { title: "Once", metadata: { b: 2, a: 1 }, idempotency_key: "req-1" };
    const first = await appendProjectJournalEntry(env, auth, "proj_1", input) as any;
    // Same content, different metadata key order: still a replay.
    const replay = await appendProjectJournalEntry(env, auth, "proj_1", {
      title: "Once", metadata: { a: 1, b: 2 }, idempotency_key: "req-1",
    }) as any;
    expect(replay).toMatchObject({ entry_id: first.entry_id, seq: 1, already_stored: true });
    await expect(appendProjectJournalEntry(env, auth, "proj_1", {
      title: "Changed", idempotency_key: "req-1",
    })).rejects.toMatchObject({ code: "idempotency_conflict", status: 409 });
    expect((await listProjectJournalEntries(env, auth, "proj_1", {}) as any).total).toBe(1);
  });
});

describe("project journal scoping and bounds", () => {
  it("scopes appends and reads by account and network", async () => {
    const { env } = makeEnv();
    await appendProjectJournalEntry(env, auth, "proj_1", { title: "Private" });
    // Another account cannot append to, or see, this project's journal.
    await expect(appendProjectJournalEntry(env, otherAuth, "proj_1", { title: "Nope" }))
      .rejects.toMatchObject({ code: "project_not_found", status: 404 });
    expect((await listProjectJournalEntries(env, otherAuth, "proj_1", {}) as any).total).toBe(0);
    expect((await verifyProjectJournal(env, otherAuth, "proj_1")).entry_count).toBe(0);
    // The credential network decides: mainnet cannot write the Sepolia
    // project, and its own project chains independently.
    await expect(appendProjectJournalEntry(env, mainnetAuth, "proj_1", { title: "Nope" }))
      .rejects.toMatchObject({ code: "project_not_found" });
    const main = await appendProjectJournalEntry(env, mainnetAuth, "proj_main", { title: "Mainnet" }) as any;
    expect(main.seq).toBe(1);
    expect((await verifyProjectJournal(env, mainnetAuth, "proj_main")).valid).toBe(true);
    expect((await verifyProjectJournal(env, auth, "proj_main")).entry_count).toBe(0);
    // Writes need the run scope; reads do not.
    await expect(appendProjectJournalEntry(env, readOnlyAuth, "proj_1", { title: "Nope" }))
      .rejects.toMatchObject({ code: "forbidden", status: 403 });
  });

  it("rejects out-of-bounds input before writing", async () => {
    const { env } = makeEnv();
    await expect(appendProjectJournalEntry(env, auth, "proj_1", { title: "  " }))
      .rejects.toThrow(/title is required/);
    await expect(appendProjectJournalEntry(env, auth, "proj_1", {
      title: "x".repeat(PROJECT_JOURNAL.maxTitleChars + 1),
    })).rejects.toMatchObject({ code: "input_too_large", status: 413 });
    await expect(appendProjectJournalEntry(env, auth, "proj_1", {
      title: "ok", body: "x".repeat(PROJECT_JOURNAL.maxBodyChars + 1),
    })).rejects.toMatchObject({ code: "input_too_large" });
    await expect(appendProjectJournalEntry(env, auth, "proj_1", {
      title: "ok", kind: "Bad Kind!",
    })).rejects.toThrow(/kind must start/);
    await expect(appendProjectJournalEntry(env, auth, "proj_1", {
      title: "ok", metadata: ["not", "an", "object"],
    })).rejects.toThrow(/metadata must be a JSON object/);
    await expect(appendProjectJournalEntry(env, auth, "proj_1", {
      title: "ok", metadata: { blob: "x".repeat(5_000) },
    })).rejects.toMatchObject({ code: "input_too_large" });
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 8; i += 1) deep = { next: deep };
    await expect(appendProjectJournalEntry(env, auth, "proj_1", { title: "ok", metadata: deep }))
      .rejects.toThrow(/too deeply nested/);
    expect((await listProjectJournalEntries(env, auth, "proj_1", {}) as any).total).toBe(0);
    // Pagination clamps instead of growing unbounded.
    const page = await listProjectJournalEntries(env, auth, "proj_1", {
      limit: 10_000, offset: 999_999,
    }) as any;
    expect(page.limit).toBe(PROJECT_JOURNAL.maxLimit);
    expect(page.offset).toBe(PROJECT_JOURNAL.maxOffset);
  });

  it("enforces the per-project entry cap atomically", async () => {
    const { env, db, ts } = makeEnv();
    const insert = db.prepare(
      `INSERT INTO project_journal_entries
         (id, account_id, network, project_id, seq, kind, title, body,
          metadata_json, actor_id, entry_version, hash_alg, prev_hash,
          entry_hash, byte_size, created_at)
       VALUES (?, 'acct_1', 'starknet-sepolia', 'proj_1', ?, 'note', 'filler', '',
               '{}', 'key_1', 1, 'sha512', ?, ?, 10, ?)`,
    );
    db.exec("BEGIN");
    for (let seq = 1; seq <= PROJECT_JOURNAL.maxEntriesPerProject; seq += 1) {
      insert.run(`jrn_fill_${seq}`, seq,
        seq.toString(16).padStart(128, "0"), (seq + 1).toString(16).padStart(128, "0"), ts);
    }
    db.exec("COMMIT");
    await expect(appendProjectJournalEntry(env, auth, "proj_1", { title: "One too many" }))
      .rejects.toMatchObject({ code: "project_journal_cap_reached", status: 429 });
  });
});

describe("project journal tamper evidence", () => {
  it("database triggers abort update and delete", async () => {
    const { env, db } = makeEnv();
    const entry = await appendProjectJournalEntry(env, auth, "proj_1", { title: "Locked" }) as any;
    expect(() => db.prepare("UPDATE project_journal_entries SET title = 'x' WHERE id = ?").run(entry.entry_id))
      .toThrow(/append-only/);
    expect(() => db.prepare("DELETE FROM project_journal_entries WHERE id = ?").run(entry.entry_id))
      .toThrow(/append-only/);
    // Schema checks reject malformed rows even for direct writes.
    expect(() => db.prepare(
      `INSERT INTO project_journal_entries
         (id, account_id, network, project_id, seq, kind, title, actor_id,
          prev_hash, entry_hash, byte_size, created_at)
       VALUES ('jrn_bad', 'acct_1', 'starknet-devnet', 'proj_1', 9, 'note', 'x',
               'key_1', ?, ?, 1, 1)`,
    ).run("a".repeat(128), "b".repeat(128))).toThrow(/CHECK constraint/);
    expect(() => db.prepare(
      `INSERT INTO project_journal_entries
         (id, account_id, network, project_id, seq, kind, title, actor_id,
          prev_hash, entry_hash, byte_size, created_at)
       VALUES ('jrn_bad2', 'acct_1', 'starknet-sepolia', 'proj_1', 9, 'note', 'x',
               'key_1', 'not-a-hash', ?, 1, 1)`,
    ).run("b".repeat(128))).toThrow(/CHECK constraint/);
  });

  it("verification detects edited, dropped, and re-scoped entries", async () => {
    const { env, db } = makeEnv();
    await appendProjectJournalEntry(env, auth, "proj_1", { title: "One", body: "first" });
    await appendProjectJournalEntry(env, auth, "proj_1", { title: "Two", body: "second" });
    await appendProjectJournalEntry(env, auth, "proj_1", { title: "Three", body: "third" });
    const rows = db.prepare(
      "SELECT * FROM project_journal_entries ORDER BY seq ASC",
    ).all() as Record<string, unknown>[];
    const entries: JournalEntry[] = rows.map((row) => ({
      entry_id: String(row.id), account_id: String(row.account_id),
      network: row.network as JournalEntry["network"], project_id: String(row.project_id),
      seq: Number(row.seq), kind: String(row.kind), title: String(row.title),
      body: String(row.body), metadata: JSON.parse(String(row.metadata_json)),
      actor_id: String(row.actor_id), entry_version: Number(row.entry_version),
      hash_alg: String(row.hash_alg), prev_hash: String(row.prev_hash),
      entry_hash: String(row.entry_hash), byte_size: Number(row.byte_size),
      created_at: Number(row.created_at),
    }));
    expect((await verifyJournalChain(entries)).valid).toBe(true);

    const edited = entries.map((e) => ({ ...e }));
    (edited[1] as JournalEntry).body = "rewritten";
    expect(await verifyJournalChain(edited)).toMatchObject({
      valid: false, broken_at_seq: 2, reason: "entry_hash_mismatch", snapshot_hash: null,
    });

    const dropped = [entries[0] as JournalEntry, entries[2] as JournalEntry];
    expect(await verifyJournalChain(dropped)).toMatchObject({
      valid: false, broken_at_seq: 3, reason: "seq_gap",
    });

    const relinked = entries.map((e) => ({ ...e }));
    (relinked[2] as JournalEntry).prev_hash = "f".repeat(128);
    expect(await verifyJournalChain(relinked)).toMatchObject({
      valid: false, broken_at_seq: 3, reason: "prev_hash_mismatch",
    });

    expect(await verifyJournalChain(entries, {
      account_id: "acct_2", network: "starknet-sepolia", project_id: "proj_1",
    })).toMatchObject({ valid: false, broken_at_seq: 1, reason: "scope_mismatch" });

    // Even with the triggers dropped by an operator, a rewritten row
    // fails stored-chain verification and no snapshot is issued.
    db.exec("DROP TRIGGER project_journal_entries_no_update");
    db.prepare("UPDATE project_journal_entries SET body = 'rewritten' WHERE seq = 2").run();
    expect(await verifyProjectJournal(env, auth, "proj_1")).toMatchObject({
      valid: false, entry_count: 1, broken_at_seq: 2, reason: "entry_hash_mismatch",
    });
    await expect(getProjectJournalSnapshot(env, auth, "proj_1"))
      .rejects.toMatchObject({ code: "project_journal_chain_invalid", status: 409 });
  });

  it("journal stays verifiable after the project row is deleted", async () => {
    const { env, db } = makeEnv();
    await appendProjectJournalEntry(env, auth, "proj_2", { title: "Survives" });
    db.prepare("DELETE FROM project_memory_projects WHERE id = 'proj_2'").run();
    expect((await verifyProjectJournal(env, auth, "proj_2")).valid).toBe(true);
    await expect(appendProjectJournalEntry(env, auth, "proj_2", { title: "No project" }))
      .rejects.toMatchObject({ code: "project_not_found" });
  });
});
