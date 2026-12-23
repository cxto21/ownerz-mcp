#!/usr/bin/env node
// Ownerz Private Agent CLI (gated local MVP, bring your own Lumo key).
// The Lumo key stays on this device: set LUMO_API_KEY in your environment
// or inject it with Proton Pass CLI. Ownerz never receives or stores it.
import { loadSkills, runPrivateAgent, runWithLibfx } from "../src/private-agent.mjs";
import { createInterface } from "node:readline/promises";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(name);
const skillPaths = args.flatMap((a, i) => (a === "--skill" ? [args[i + 1]] : [])).filter(Boolean);
const task = args.filter((a, i) => !a.startsWith("--") && !["--vault", "--model", "--max-credits", "--max-steps", "--skill"].includes(args[i - 1])).join(" ");

const usage = `Ownerz Private Agent (local, bring your own Lumo API key)

Usage:
  LUMO_API_KEY=... ownerz-agent "<precise task>" [--vault <folder>]
      [--model lumo-lite|lumo-max] [--skill <SKILL.md>]...
      [--allow-paid-tools --max-credits <n>] [--max-steps <1-6>] [--libfx]

Your Lumo key is read from the local environment only (inject it with
Proton Pass CLI if you use Pass) and sent only to Proton's Lumo API.
Ownerz never receives, stores, or logs it. Paid Ownerz tools are off by
default and require an explicit credit cap; each is quoted before it runs.
No shell, no file writes, no arbitrary network: precise tasks only.\n\nChat session: add --chat (no task) and talk turn by turn; history stays\nin memory on this device, bounded to the last 20 messages. /exit ends it.`;

try {
  if (flag("--help")) { console.log(usage); process.exit(0); }
  const skills = await loadSkills(skillPaths);
  if (flag("--chat")) {
    const model = option("--model", "lumo-lite");
    const history = [];
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log("Ownerz Private Agent chat — Lumo " + model + ", key local only. /exit to end.");
    let pending = task || "";
    for (;;) {
      const line = pending ? pending.trim() : (await rl.question("you> ")).trim();
      pending = "";
      if (!line) continue;
      if (line === "/exit" || line === "/quit") break;
      try {
        const result = await runPrivateAgent({
          task: line, history, skills, model,
          vault: option("--vault", process.env.OWNERZ_CONTEXT_VAULT || process.cwd()),
          allowPaidTools: flag("--allow-paid-tools"),
          maxCredits: Number(option("--max-credits", 0)),
          maxSteps: Number(option("--max-steps", 6)),
        });
        for (const step of result.trace || []) console.log("  [tool] " + step.tool + (step.ok ? " ok" : ""));
        console.log("agent> " + result.answer);
        history.push({ role: "user", content: line }, { role: "assistant", content: result.answer });
        while (history.length > 20) history.shift();
      } catch (error) {
        console.error("agent> " + (error instanceof Error ? error.message : String(error)));
      }
    }
    rl.close();
    process.exit(0);
  }
  if (!task) { console.log(usage); process.exit(1); }
  const result = flag("--libfx")
    ? await runWithLibfx({ task, model: option("--model", "lumo-lite"), skills })
    : await runPrivateAgent({
        task,
        vault: option("--vault", process.env.OWNERZ_CONTEXT_VAULT || process.cwd()),
        model: option("--model", "lumo-lite"),
        skills,
        allowPaidTools: flag("--allow-paid-tools"),
        maxCredits: Number(option("--max-credits", 0)),
        maxSteps: Number(option("--max-steps", 6)),
      });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
