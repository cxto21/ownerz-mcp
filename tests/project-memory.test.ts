import { describe, expect, it } from "vitest";
import {
  answerProjectQuestion, createProject, createProjectItem, deleteProject,
  exportProjectMemory, getProject, getProjectBoard, listProjectInbox, listProjectItems,
  deleteProjectItem, listProjects, moveProjectTask,
  projectMemoryStorageCredits, projectMemoryWriteCredits, quoteProjectMemory,
  searchProjectMemory, updateProject, updateProjectItem,
} from "../src/project-memory";
import { projectMemoryPage } from "../src/project-memory-page";
import { webCatalog } from "../src/app-catalog";
import { navbarHtml } from "../src/navbar";
import { toolCostClassification, trialEligibleForTool } from "../src/tool-cost";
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
  async batch(statements: FakeStatement[]) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
}

const auth: AuthContext = {
  accountId: "acct_1", apiKeyId: "key_1", walletAddress: `0x${"a".repeat(64)}`,
  scopes: ["tools:run", "balance:read"], spendingCapCredits: 10000, authMethod: "api_key",
};
const otherAuth: AuthContext = { ...auth, accountId: "acct_2", apiKeyId: "key_2" };
const mainnetAuth: AuthContext = { ...auth, network: "starknet-mainnet" };

function makeEnv(balance = 200) {
  const db = new DatabaseSync(":memory:");
  const root = process.cwd();
  for (const migration of [
    "0001_init.sql", "0032_account_balances_by_network.sql",
    "0033_ledger_jobs_receipts_by_network.sql", "0035_payment_intents_by_network.sql",
    "0005_security_ops.sql", "0049_project_memory.sql", "0054_project_item_display_seq.sql",
    "0059_project_display_seq.sql",
  ]) {
    db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
  }
  const ts = Math.floor(Date.now() / 1000);
  for (const [accountId, keyId, wallet] of [["acct_1", "key_1", auth.walletAddress], ["acct_2", "key_2", `0x${"b".repeat(64)}`]] as const) {
    db.prepare("INSERT INTO accounts (id, wallet_address, balance_credits, reserved_credits, spent_credits, created_at) VALUES (?, ?, ?, 0, 0, ?)")
      .run(accountId, wallet, balance, ts);
    db.prepare(`INSERT INTO api_keys (id, account_id, key_hash, key_prefix, scopes, spending_cap_credits, spent_credits, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`)
      .run(keyId, accountId, `hash_${keyId}`, "ownerz_abcd", JSON.stringify(auth.scopes), 10000, ts + 30 * 86400, ts);
  }
  return { env: { DB: new FakeD1(db) } as unknown as Env, db, ts };
}

describe("project memory pricing", () => {
  it("256 KB free per account/network, then size x time 365-day lots", () => {
    // ceil(max(0,total-262,144)/40,960) * ceil(365/30)
    expect(projectMemoryStorageCredits(0)).toBe(0);
    expect(projectMemoryStorageCredits(262_144)).toBe(0);
    expect(projectMemoryStorageCredits(262_145)).toBe(13);
    expect(projectMemoryStorageCredits(303_104)).toBe(13);
    expect(projectMemoryStorageCredits(303_105)).toBe(26);
    expect(projectMemoryStorageCredits(1_000_000)).toBe(247);
    expect(projectMemoryStorageCredits(5_000_000)).toBe(1_508);
    expect(projectMemoryWriteCredits(262_144)).toBe(0);
    const quote = quoteProjectMemory({ kind: "task", title: "Ship it", body: "small" });
    expect(quote.quote_credits).toBe(0);
    expect(quote.free_allowance_bytes).toBe(262_144);
    expect(quote.lot_days).toBe(365);
    expect(quote.privacy).toContain("not end-to-end encrypted");
    expect(quoteProjectMemory({ byte_size: 30_000 }).quote_credits).toBe(0);
    expect(quoteProjectMemory({
      byte_size: 40_960, current_total_bytes: 262_144,
    }).quote_credits).toBe(13);
    expect(() => quoteProjectMemory({ byte_size: 5_000_001 }))
      .toThrow(/cap reached/);
  });

  it("is storage-class, both networks, trial-ineligible for paid writes", () => {
    const cost = toolCostClassification("project_memory");
    expect(cost.marginal_cost).toBe("storage");
    expect(cost.networks).toEqual(["starknet-sepolia", "starknet-mainnet"]);
    expect(trialEligibleForTool("project_memory")).toBe(false);
    const card = webCatalog().find((tool) => tool.id === "project_memory") as any;
    expect(card.title).toBe("Project Memory");
    expect(card.runLabel).toBe("Open Project Memory");
    expect(card.marginal_cost).toBe("storage");
  });
});

describe("project memory board", () => {
  it("creates a project, moves tasks across columns, answers questions", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Launch", description: "Ship v1" }) as any;
    expect(project.credits_charged).toBe(0);
    const task = await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Write docs", labels: ["docs"], acceptance_criteria: ["README updated"],
    }) as any;
    expect(task.display_id).toBe("TASK-1");
    expect(task.display_seq).toBe(1);
    expect(task.status).toBe("backlog");
    expect(task.credits_charged).toBe(0);
    const moved = await moveProjectTask(env, auth, task.item_id, { status: "in_progress" }) as any;
    expect(moved.status).toBe("in_progress");
    expect(moved.credits_charged).toBe(0);

    const milestone = await createProjectItem(env, auth, project.project_id, {
      kind: "milestone", title: "v1", due_date: "2027-01-15",
    }) as any;
    await createProjectItem(env, auth, project.project_id, {
      kind: "decision", title: "Use D1", status: "accepted", body: "Bounded and cheap.",
    });
    await createProjectItem(env, auth, project.project_id, {
      kind: "doc", title: "Runbook", status: "published", body: "# Runbook",
    });
    const question = await createProjectItem(env, auth, project.project_id, {
      kind: "question", title: "Which region?", milestone_id: milestone.item_id,
    }) as any;

    const board = await getProjectBoard(env, auth, project.project_id) as any;
    expect(board.columns.in_progress.map((t: any) => t.title)).toEqual(["Write docs"]);
    expect(board.columns.in_progress[0].display_id).toBe("TASK-1");
    expect(board.milestones[0].display_id).toBe("MILESTONE-1");
    expect(board.decisions[0].display_id).toBe("DECISION-1");
    expect(board.docs[0].display_id).toBe("DOC-1");
    expect(board.questions[0].display_id).toBe("QUESTION-1");
    expect(board.column_counts.backlog).toBe(0);
    expect(board.decisions).toHaveLength(1);
    expect(board.docs).toHaveLength(1);
    expect(board.milestones).toHaveLength(1);
    expect(board.questions).toHaveLength(1);

    const inbox = await listProjectInbox(env, auth) as any;
    expect(inbox.total).toBe(1);
    expect(inbox.questions[0].project_name).toBe("Launch");
    const answered = await answerProjectQuestion(env, auth, question.item_id, { answer: "eu-west" }) as any;
    expect(answered.status).toBe("answered");
    expect(answered.answer).toBe("eu-west");
    expect((await listProjectInbox(env, auth) as any).total).toBe(0);

    const listed = await listProjects(env, auth) as any;
    expect(listed.projects[0].item_count).toBe(5);
    expect(listed.projects[0].open_questions).toBe(0);
  });

  it("searches bounded and exports backlog-compatible markdown", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Launch" }) as any;
    await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Ship the board", status: "todo", priority: "high",
      labels: ["ui"], acceptance_criteria: ["Columns render", "Move works"],
      body: "Kanban for agents.",
    });
    await createProjectItem(env, auth, project.project_id, {
      kind: "decision", title: "Markdown export", status: "accepted",
    });
    const found = await searchProjectMemory(env, auth, { query: "kanban" }) as any;
    expect(found.total).toBe(1);
    expect(found.items[0].title).toBe("Ship the board");
    expect(found.items[0].display_id).toBe("TASK-1");
    const byId = await searchProjectMemory(env, auth, { query: "TASK-1" }) as any;
    expect(byId.items.map((i: any) => i.display_id)).toContain("TASK-1");
    await expect(searchProjectMemory(env, auth, { query: "x".repeat(201) }))
      .rejects.toThrow(/exceeds 200/);

    const out = await exportProjectMemory(env, auth, project.project_id) as any;
    expect(out.format).toBe("backlog-markdown");
    expect(out.count).toBe(2);
    const taskFile = out.files.find((f: any) => f.path.startsWith("backlog/tasks/"));
    expect(taskFile.path).toBe("backlog/tasks/task-1 - ship-the-board.md");
    expect(taskFile.content).toContain("id: task-1");
    expect(taskFile.content).toContain('display_id: "TASK-1"');
    expect(taskFile.content).toContain("ownerz_id:");
    expect(taskFile.content).toContain('status: "To Do"');
    expect(taskFile.content).toContain("- [ ] Columns render");
    expect(out.files.some((f: any) => f.path.startsWith("backlog/decisions/decision-1"))).toBe(true);
    expect(out.markdown).toContain("<!-- file: backlog/README.md -->");
  });

  it("isolates by account and by network", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Private" }) as any;
    await createProjectItem(env, auth, project.project_id, { kind: "task", title: "Secret plan" });
    expect((await listProjects(env, otherAuth) as any).total).toBe(0);
    expect((await listProjects(env, mainnetAuth) as any).total).toBe(0);
    expect((await searchProjectMemory(env, otherAuth, { query: "Secret" }) as any).total).toBe(0);
    expect((await searchProjectMemory(env, mainnetAuth, { query: "Secret" }) as any).total).toBe(0);
    await expect(getProjectBoard(env, otherAuth, project.project_id)).rejects.toThrow(/not found/);
    await expect(getProjectBoard(env, mainnetAuth, project.project_id)).rejects.toThrow(/not found/);
  });

  it("writes under the free allowance are free, replay idempotently, guard versions", async () => {
    const { env, db } = makeEnv(200);
    const project = await createProject(env, auth, { name: "Docs" }) as any;
    const big = "x".repeat(30_000);
    const doc = await createProjectItem(env, auth, project.project_id, {
      kind: "doc", title: "Big doc", body: big, idempotency_key: "doc-1",
    }) as any;
    expect(doc.credits_charged).toBe(0);
    expect(doc.balance_credits).toBe(200);
    expect(doc.free_allowance_bytes).toBe(262_144);
    const replay = await createProjectItem(env, auth, project.project_id, {
      kind: "doc", title: "Big doc", body: big, idempotency_key: "doc-1",
    }) as any;
    expect(replay.already_stored).toBe(true);
    expect(replay.credits_charged).toBe(0);
    expect(replay.item_id).toBe(doc.item_id);
    await expect(createProjectItem(env, auth, project.project_id, {
      kind: "doc", title: "Changed", body: big, idempotency_key: "doc-1",
    })).rejects.toThrow(/different input/);
    const ledger = db.prepare(
      "SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'project_memory'",
    ).get() as { n: number };
    expect(Number(ledger.n)).toBe(0);

    await expect(updateProjectItem(env, auth, doc.item_id, {
      title: "Renamed", expected_version: 99,
    })).rejects.toThrow(/changed since it was read/);
    const updated = await updateProjectItem(env, auth, doc.item_id, {
      title: "Renamed", body: "small now", expected_version: doc.version,
    }) as any;
    expect(updated.title).toBe("Renamed");
    expect(updated.credits_charged).toBe(0);
    expect(updated.version).toBe(doc.version + 1);
  });

  it("rejects invalid kind/status/milestone and paginates", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Guarded" }) as any;
    await expect(createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Bad", status: "accepted",
    })).rejects.toThrow(/status for task/);
    await expect(createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Bad", milestone_id: "mile_nope",
    })).rejects.toThrow(/not a milestone/);
    for (let i = 0; i < 5; i++) {
      await createProjectItem(env, auth, project.project_id, { kind: "task", title: `T${i}` });
    }
    const page = await listProjectItems(env, auth, project.project_id, { kind: "task", limit: 2, offset: 2 }) as any;
    expect(page.total).toBe(5);
    expect(page.items).toHaveLength(2);
    expect(page.items[0].body).toBeUndefined();
  });

  it("deleting a project hard-deletes its items and plaintext", async () => {
    const { env, db } = makeEnv();
    const project = await createProject(env, auth, { name: "Temp" }) as any;
    await createProjectItem(env, auth, project.project_id, {
      kind: "question", title: "Why?", body: "PLAINTEXT_MARKER",
    });
    await deleteProject(env, auth, project.project_id);
    expect((await listProjects(env, auth) as any).total).toBe(0);
    expect((await listProjectInbox(env, auth) as any).total).toBe(0);
    const rows = db.prepare(
      "SELECT (SELECT COUNT(*) FROM project_memory_projects) AS p,"
      + " (SELECT COUNT(*) FROM project_memory_items) AS i",
    ).get() as { p: number; i: number };
    expect(Number(rows.p)).toBe(0);
    expect(Number(rows.i)).toBe(0);
  });

  it("charges only uncovered lot blocks; regrowth inside a lot is free; expiry renews", async () => {
    const { env, db } = makeEnv(500);
    const project = await createProject(env, auth, { name: "Lots" }) as any;
    const body = "x".repeat(50_000);
    let charged = 0;
    const docs: any[] = [];
    for (let i = 0; i < 6; i++) {
      const doc = await createProjectItem(env, auth, project.project_id, {
        kind: "doc", title: `Doc ${i}`, body,
      }) as any;
      docs.push(doc);
      charged += doc.credits_charged;
    }
    // ~300 KB stored: 1 excess block x 13 credits for the 365-day lot.
    expect(charged).toBe(13);
    expect(docs[5].lot_expires_at).toBeGreaterThan(Math.floor(Date.now() / 1000));
    // Delete and regrow inside the lot: covered, no second charge.
    await deleteProjectItem(env, auth, docs[5].item_id);
    const regrown = await createProjectItem(env, auth, project.project_id, {
      kind: "doc", title: "Doc again", body,
    }) as any;
    expect(regrown.credits_charged).toBe(0);
    // Expire the lot in the ledger: the next write renews it.
    const lot = db.prepare(
      "SELECT reference_id FROM ledger_entries WHERE kind = 'project_memory'",
    ).get() as { reference_id: string };
    const expiredRef = lot.reference_id.replace(/lot:v1:(\d+):\d+:/, "lot:v1:$1:1:");
    db.prepare("UPDATE ledger_entries SET reference_id = ? WHERE kind = 'project_memory'")
      .run(expiredRef);
    const renewed = await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Renewal trigger",
    }) as any;
    expect(renewed.credits_charged).toBe(13);
    expect(renewed.balance_credits).toBe(500 - 26);
  });

  it("update and answer cannot bypass the 5 MB account cap", async () => {
    const { env, db } = makeEnv(500);
    const project = await createProject(env, auth, { name: "Capped" }) as any;
    const task = await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Filler",
    }) as any;
    const question = await createProjectItem(env, auth, project.project_id, {
      kind: "question", title: "Why?",
    }) as any;
    const target = await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Target",
    }) as any;
    // Simulate a nearly full account without writing 5 MB of fixtures.
    db.prepare("UPDATE project_memory_items SET byte_size = 4999000 WHERE id = ?")
      .run(task.item_id);
    await expect(updateProjectItem(env, auth, target.item_id, {
      body: "x".repeat(50_000),
    })).rejects.toThrow(/cap reached/);
    await expect(answerProjectQuestion(env, auth, question.item_id, {
      answer: "x".repeat(20_000),
    })).rejects.toThrow(/cap reached/);
    await expect(updateProject(env, auth, project.project_id, {
      description: "x".repeat(2_000),
    })).rejects.toThrow(/cap reached/);
    const ledger = db.prepare(
      "SELECT COUNT(*) AS n FROM ledger_entries WHERE kind = 'project_memory'",
    ).get() as { n: number };
    expect(Number(ledger.n)).toBe(0);
  });

  it("answer bytes count toward storage; legacy soft-deleted plaintext is cleaned", async () => {
    const { env, db, ts } = makeEnv();
    const project = await createProject(env, auth, { name: "Answers" }) as any;
    const question = await createProjectItem(env, auth, project.project_id, {
      kind: "question", title: "Why?",
    }) as any;
    const answered = await answerProjectQuestion(env, auth, question.item_id, {
      answer: "a".repeat(5_000),
    }) as any;
    expect(answered.byte_size).toBeGreaterThan(question.byte_size + 4_900);
    // A pre-upgrade soft-deleted row is hard-deleted on the next write.
    db.prepare(
      `INSERT INTO project_memory_items
         (id, account_id, network, project_id, kind, title, body, status,
          byte_size, created_at, updated_at, deleted_at)
       VALUES ('task_legacy', 'acct_1', 'starknet-sepolia', ?, 'task',
               'Old', 'LEGACY_PLAINTEXT', 'backlog', 100, ?, ?, ?)`,
    ).run(project.project_id, ts, ts, ts);
    await createProjectItem(env, auth, project.project_id, { kind: "task", title: "Trigger" });
    const legacy = db.prepare(
      "SELECT COUNT(*) AS n FROM project_memory_items WHERE id = 'task_legacy'",
    ).get() as { n: number };
    expect(Number(legacy.n)).toBe(0);
    // Idempotency keys are reusable after a hard delete (no churn rows).
    const keyed = await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Keyed", idempotency_key: "reuse-me",
    }) as any;
    await deleteProjectItem(env, auth, keyed.item_id);
    const reused = await createProjectItem(env, auth, project.project_id, {
      kind: "task", title: "Keyed", idempotency_key: "reuse-me",
    }) as any;
    expect(reused.item_id).not.toBe(keyed.item_id);
    expect(reused.credits_charged).toBe(0);
  });
});

describe("project memory display ids", () => {
  it("assigns stable TASK-n ids that survive deletes and export", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Ids" }) as any;
    const first = await createProjectItem(env, auth, project.project_id, { kind: "task", title: "First" }) as any;
    const second = await createProjectItem(env, auth, project.project_id, { kind: "task", title: "Second" }) as any;
    expect([first.display_id, second.display_id]).toEqual(["TASK-1", "TASK-2"]);
    await deleteProjectItem(env, auth, first.item_id);
    const third = await createProjectItem(env, auth, project.project_id, { kind: "task", title: "Third" }) as any;
    expect(third.display_id).toBe("TASK-3");
    const board = await getProjectBoard(env, auth, project.project_id) as any;
    expect(board.columns.backlog.map((t: any) => t.display_id)).toEqual(["TASK-2", "TASK-3"]);
    const out = await exportProjectMemory(env, auth, project.project_id) as any;
    expect(out.files.some((f: any) => f.path.startsWith("backlog/tasks/task-2 - second"))).toBe(true);
    expect(out.files.some((f: any) => f.path.startsWith("backlog/tasks/task-1"))).toBe(false);
    expect(out.markdown).toContain('display_id: "TASK-2"');
  });
});

describe("project memory surfaces", () => {
  it("page and sidebar expose /projects with minimal honest copy", () => {
    const page = projectMemoryPage("https://ownerz.naiamstudio.com")
      + readFileSync(join(process.cwd(), "src", "project-client.js"), "utf8");
    expect(page).toContain("Project Memory");
    expect(page).toContain("/api/project-memory/projects");
    // Cookie-session mutations require the CSRF header (session.ts);
    // without it a signed-in wallet got 401 on Create (2026-12-23).
    expect(page).toContain('"x-ownerz-csrf":"1"');
    expect(page).toContain('for="projectName">Project name</label>');
    expect(page).toContain('for="projectDesc">Description (optional)</label>');
    expect(page).toContain("not for secrets");
    expect(page).toContain("display-id");
    expect(page).toContain("Copy ID");
    expect(page).toContain("data-copy-id");
    expect(page).toContain("Details · ");
    expect(page).toContain("/api/project-memory/items/");
    // Network purity: the shared navbar filter ships with the page and
    // the page copy itself names neither network.
    expect(page).toContain("data-network-view");
    expect(page).not.toContain("Sepolia project");
    expect(page).not.toContain("mainnet project");
    expect(navbarHtml("/projects")).toContain('href="/projects"');
  });
});

describe("project display ids and direct links", () => {
  it("assigns PROJECT-n per account/network, never reuses, returns direct_url", async () => {
    const { env } = makeEnv();
    const first = await createProject(env, auth, { name: "Happy Hour" }) as any;
    const second = await createProject(env, auth, { name: "Second" }) as any;
    expect([first.display_id, second.display_id]).toEqual(["PROJECT-1", "PROJECT-2"]);
    expect(first.direct_path).toBe(`/projects/${first.project_id}`);
    expect(first.direct_url).toBe(`https://ownerz.naiamstudio.com/projects/${first.project_id}`);
    await deleteProject(env, auth, first.project_id);
    const third = await createProject(env, auth, { name: "Third" }) as any;
    expect(third.display_id).toBe("PROJECT-3");
    // Same display number is independent per account and per network.
    const other = await createProject(env, otherAuth, { name: "Other" }) as any;
    const mainnet = await createProject(env, mainnetAuth, { name: "Main" }) as any;
    expect(other.display_id).toBe("PROJECT-1");
    expect(mainnet.display_id).toBe("PROJECT-1");
    // Resolve by display id inside the owner scope only.
    expect((await getProject(env, auth, "PROJECT-2") as any).project_id).toBe(second.project_id);
    expect((await getProjectBoard(env, auth, "project-3") as any).project.display_id).toBe("PROJECT-3");
    const task = await createProjectItem(env, auth, "PROJECT-2", { kind: "task", title: "Focused" }) as any;
    expect(task.direct_url).toBe(
      `https://ownerz.naiamstudio.com/projects/${second.project_id}?item=TASK-1`);
  });

  it("other account/network cannot enumerate by opaque or display id", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Private" }) as any;
    for (const who of [otherAuth, mainnetAuth]) {
      await expect(getProject(env, who, project.project_id)).rejects.toThrow(/not found/);
      await expect(getProject(env, who, "PROJECT-1")).rejects.toThrow(/not found/);
      await expect(getProjectBoard(env, who, project.project_id)).rejects.toThrow(/not found/);
      expect((await listProjects(env, who, { query: "PROJECT-1" }) as any).total).toBe(0);
      expect((await searchProjectMemory(env, who, { query: "Private" }) as any).projects).toHaveLength(0);
    }
  });

  it("searches projects by PROJECT-n, name, and opaque id; export carries ids", async () => {
    const { env } = makeEnv();
    const project = await createProject(env, auth, { name: "Golden" }) as any;
    await createProject(env, auth, { name: "Silver" });
    for (const q of ["PROJECT-1", "golden", project.project_id]) {
      const listed = await listProjects(env, auth, { query: q }) as any;
      expect(listed.projects.map((p: any) => p.display_id)).toEqual(["PROJECT-1"]);
      expect(listed.projects[0].direct_url).toContain("/projects/proj_");
    }
    const found = await searchProjectMemory(env, auth, { query: "PROJECT-2" }) as any;
    expect(found.projects.map((p: any) => p.name)).toEqual(["Silver"]);
    const out = await exportProjectMemory(env, auth, "PROJECT-1") as any;
    expect(out.project.display_id).toBe("PROJECT-1");
    expect(out.markdown).toContain(`Project: PROJECT-1 (${project.project_id})`);
    expect(out.markdown).toContain("owner sign-in required");
  });

  it("migration backfills existing projects in creation order", () => {
    const db = new DatabaseSync(":memory:");
    const root = process.cwd();
    for (const migration of ["0049_project_memory.sql"]) {
      db.exec(readFileSync(join(root, "migrations", migration), "utf8"));
    }
    const insert = db.prepare(
      `INSERT INTO project_memory_projects
         (id, account_id, network, name, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`);
    insert.run("proj_b", "acct_1", "starknet-mainnet", "B", 200, 200, null);
    insert.run("proj_a", "acct_1", "starknet-mainnet", "A", 100, 100, null);
    insert.run("proj_gone", "acct_1", "starknet-mainnet", "Gone", 150, 150, 160);
    insert.run("proj_other", "acct_2", "starknet-mainnet", "Other", 50, 50, null);
    db.exec(readFileSync(join(root, "migrations", "0059_project_display_seq.sql"), "utf8"));
    const rows = db.prepare(
      "SELECT id, display_seq FROM project_memory_projects ORDER BY account_id, display_seq",
    ).all() as any[];
    expect(rows.map((r) => [r.id, Number(r.display_seq)])).toEqual([
      ["proj_a", 1], ["proj_gone", 2], ["proj_b", 3], ["proj_other", 1],
    ]);
  });

  it("focused page shell has no project data and preserves returnTo", () => {
    const page = projectMemoryPage("https://ownerz.naiamstudio.com", "proj_example")
      + readFileSync(join(process.cwd(), "src", "project-client.js"), "utf8");
    expect(page).toContain("Your project.");
    expect(page).toContain("FOCUSED_ID");
    expect(page).toContain("returnTo=");
    expect(page).toContain("identifier, not a key");
    expect(page).toContain("Copy link");
    expect(page).toContain("data-display-id");
    expect(page).toContain('get("item")');
    expect(page).not.toContain("Happy Hour");
    const list = projectMemoryPage("https://ownerz.naiamstudio.com")
      + readFileSync(join(process.cwd(), "src", "project-client.js"), "utf8");
    expect(list).toContain("Find by name or ID");
    expect(list).toContain("Open project");
    expect(list).toContain("project-card");
  });
});
