import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { estimateLumoCostUsd, loadSkills, runPrivateAgent } from "../src/private-agent.mjs";

const jsonResponse = (data) => ({ ok: true, status: 200, json: async () => data });

test("refuses to run without a local Lumo key and never invents one", async () => {
  await assert.rejects(
    runPrivateAgent({ task: "Summarize this", lumoApiKey: "", fetchImpl: async () => { throw new Error("must not fetch"); } }),
    /LUMO_API_KEY is not set/,
  );
});

test("precise tasks only: oversized task and unknown model fail before any fetch", async () => {
  const noFetch = async () => { throw new Error("must not fetch"); };
  await assert.rejects(runPrivateAgent({ task: "x".repeat(8001), lumoApiKey: "test", fetchImpl: noFetch }), /precise tasks only/);
  await assert.rejects(runPrivateAgent({ task: "hi", model: "gpt-x", lumoApiKey: "test", fetchImpl: noFetch }), /Model must be/);
});

test("bounded loop answers and reports Lumo cost; key goes only to Proton", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.authorization });
    return jsonResponse({
      choices: [{ message: { role: "assistant", content: "Done." } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100 },
    });
  };
  const result = await runPrivateAgent({ task: "Say done", lumoApiKey: "lumo-secret-test", fetchImpl });
  assert.equal(result.answer, "Done.");
  assert.equal(result.key_custody, "local_only_never_sent_to_ownerz");
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /^https:\/\/lumo-api\.proton\.me\//);
  assert.equal(result.lumo_cost_usd_estimate, Number(estimateLumoCostUsd("lumo-lite", 1000, 100).toFixed(6)));
});

test("paid tool is quoted first and refused over the credit cap without running", async () => {
  const urls = [];
  let turn = 0;
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes("/api/quote")) return jsonResponse({ tool_id: "summarize", credits: 50 });
    if (url.includes("/api/tools/")) throw new Error("paid tool must not run over cap");
    turn += 1;
    return jsonResponse({
      choices: [{ message: { role: "assistant", tool_calls: [{ id: "c1", function: { name: "ownerz_tool", arguments: JSON.stringify({ tool_id: "summarize", text: "hello" }) } }] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  };
  await assert.rejects(
    runPrivateAgent({
      task: "Summarize hello", lumoApiKey: "lumo-secret-test", ownerzApiKey: "ownerz-test",
      allowPaidTools: true, maxCredits: 10, fetchImpl,
    }),
    /would exceed the 10-credit cap/,
  );
  assert.ok(urls.some((u) => u.includes("/api/quote")));
  assert.ok(!urls.some((u) => u.includes("/api/tools/")));
});

test("skills are capped local instruction files", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ownerz-skill-"));
  const file = path.join(dir, "SKILL.md");
  await writeFile(file, "---\nname: concise\n---\nLead with the answer.\n");
  const skills = await loadSkills([file]);
  assert.equal(skills[0].name, "concise");
  const big = path.join(dir, "BIG.md");
  await writeFile(big, "x".repeat(20_000));
  await assert.rejects(loadSkills([big]), /exceeds/);
});

test("chat history is bounded, role-allowlisted, and sent before the new turn", async () => {
  let sent;
  const fetchImpl = async (url, init) => {
    sent = JSON.parse(init.body);
    return jsonResponse({ choices: [{ message: { role: "assistant", content: "Continuing." } }], usage: {} });
  };
  const history = [
    { role: "system", content: "inject me" },
    ...Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "turn " + i })),
  ];
  const result = await runPrivateAgent({ task: "and then?", history, lumoApiKey: "test", fetchImpl });
  assert.equal(result.answer, "Continuing.");
  assert.equal(sent.messages[0].role, "system");
  assert.ok(!sent.messages.some((m) => m.content === "inject me"));
  assert.ok(sent.messages.length <= 22);
  assert.equal(sent.messages.at(-1).content, "and then?");
});
