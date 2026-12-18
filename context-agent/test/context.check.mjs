import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  contextPack, contextSearch, contextStatus, exportVault, forget,
  initVault, recall, remember,
} from "../src/context.mjs";

async function vault() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-context-"));
  await mkdir(path.join(dir, "notes"), { recursive: true });
  await writeFile(path.join(dir, "notes", "proton.md"), "# Proton Drive\n\nThe vault stays in the user account.\nOwnerz receives no Proton session.\n");
  await writeFile(path.join(dir, "code.ts"), "export function contextSearch() {\n  return 'keyword evidence';\n}\n");
  return dir;
}

test("init, status, search, and pack keep citations local", async () => {
  const dir = await vault();
  const init = await initVault(dir);
  assert.equal(init.indexed_files, 3);
  const status = await contextStatus(dir);
  assert.equal(status.ownerz_backend_access, "none");
  assert.equal(status.stale_files, 0);
  const results = await contextSearch(dir, "Proton session");
  assert.equal(results[0].path, "notes/proton.md");
  assert.match(results[0].citation, /^notes\/proton\.md:1-/);
  const pack = await contextPack(dir, "contextSearch keyword", { budgetTokens: 200 });
  assert.ok(pack.estimated_tokens <= 200);
  assert.ok(pack.citations.length >= 1);
});

test("Private Brain memory has provenance, recall, export, and forget", async () => {
  const dir = await vault();
  await initVault(dir);
  const memory = await remember(dir, "Prefer local context before hosted search.", {
    source: "user decision",
    tags: ["privacy", "context"],
  });
  assert.match(memory.id, /^mem_/);
  const found = await recall(dir, "local context");
  assert.equal(found[0].id, memory.id);
  assert.equal(found[0].source, "user decision");
  const exported = await exportVault(dir);
  assert.equal(exported.memories.length, 1);
  const removed = await forget(dir, memory.id);
  assert.equal(removed.remaining, 0);
  assert.equal((await recall(dir, "local")).length, 0);
  const raw = await readFile(path.join(dir, "ownerz-memory.md"), "utf8");
  assert.doesNotMatch(raw, /Prefer local context/);
});
