#!/usr/bin/env node
import {
  buildIndex, contextPack, contextSearch, contextStatus, exportVault,
  forget, initVault, recall, remember,
} from "../src/context.mjs";

const args = process.argv.slice(2);
const command = args[0];
const json = args.includes("--json");
const clean = args.filter((a) => a !== "--json");
function option(name, fallback) {
  const i = clean.indexOf(name);
  return i >= 0 ? clean[i + 1] : fallback;
}
const vault = option("--vault", process.env.OWNERZ_CONTEXT_VAULT || process.cwd());
const positional = clean.slice(1).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--vault" && all[i - 1] !== "--budget" && all[i - 1] !== "--limit" && all[i - 1] !== "--source" && all[i - 1] !== "--tags");

function print(value) {
  if (json || typeof value !== "string") console.log(JSON.stringify(value, null, 2));
  else console.log(value);
}
const usage = `Ownerz Private Brain local agent

Usage:
  ownerz-context init [--vault <folder>]
  ownerz-context index [--vault <folder>]
  ownerz-context status [--vault <folder>]
  ownerz-context search "<query>" [--vault <folder>] [--limit 8]
  ownerz-context pack "<query>" [--vault <folder>] [--budget 4000]
  ownerz-context remember "<text>" [--source user] [--tags a,b]
  ownerz-context recall ["<query>"]
  ownerz-context forget <memory_id>
  ownerz-context export

The vault is a user-owned local folder. For Proton Drive, download or sync
files with the official Proton Drive CLI under your own account, then point
--vault at that folder. Ownerz never receives your Proton session or keys.`;

try {
  let result;
  switch (command) {
    case "init": result = await initVault(vault); break;
    case "index": {
      const index = await buildIndex(vault);
      result = { indexed_files: index.files.length, chunks: index.chunks.length, generated_at: index.generated_at };
      break;
    }
    case "status": result = await contextStatus(vault); break;
    case "search": result = await contextSearch(vault, positional.join(" "), { limit: Number(option("--limit", 8)) }); break;
    case "pack": result = await contextPack(vault, positional.join(" "), { budgetTokens: Number(option("--budget", 4000)) }); break;
    case "remember": result = await remember(vault, positional.join(" "), {
      source: option("--source", "user"),
      tags: String(option("--tags", "")).split(",").map((t) => t.trim()).filter(Boolean),
    }); break;
    case "recall": result = await recall(vault, positional.join(" "), { limit: Number(option("--limit", 10)) }); break;
    case "forget": result = await forget(vault, positional[0]); break;
    case "export": result = await exportVault(vault); break;
    case undefined:
    case "help":
    case "--help": print(usage); process.exit(0);
    default: throw new Error(`Unknown command: ${command}\n\n${usage}`);
  }
  print(result);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
