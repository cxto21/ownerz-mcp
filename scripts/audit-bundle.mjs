#!/usr/bin/env node
// Audit modularity gate + per-unit audit bundle generator.
//
// Ownerz is one Worker bundle, but an auditor should not have to read the
// whole repository to review one tool. audit/units.json declares the
// reviewed slices (core, money, ui-shell, tool-runtime, router, and one
// entry per auditable unit). This script derives the rest mechanically:
// static import closure, layer classification, external dependencies,
// file hashes and boundary violations. Declarations are reviewed by
// humans; closures and hashes are never hand-maintained.
//
// Usage:
//   node scripts/audit-bundle.mjs --check
//   node scripts/audit-bundle.mjs --list
//   node scripts/audit-bundle.mjs --tool chinchon_scorekeeper
//   node scripts/audit-bundle.mjs --tool transcribe_video --format json
//   node scripts/audit-bundle.mjs --tool private_channels --out /tmp/bundle.md
//   node scripts/audit-bundle.mjs --metrics [--format json]
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const ROOT = process.cwd();
const MANIFEST_PATH = "audit/units.json";
const MAX_FILE_BYTES = 4_000_000;

function readText(path) {
  const text = readFileSync(join(ROOT, path), "utf8");
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error(`${path} exceeds audit read bound`);
  return text;
}
function readJson(path) { return JSON.parse(readText(path)); }
function sha256(path) { return createHash("sha256").update(readFileSync(join(ROOT, path))).digest("hex"); }
function loc(path) { return readText(path).split("\n").length; }

const manifest = readJson(MANIFEST_PATH);
const pkg = readJson("package.json");
const lock = readJson("package-lock.json");

function importsOf(path) {
  const text = readText(path);
  const specs = [];
  for (const match of text.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"'\s]+)["']/g)) {
    if (!match[1].includes("${")) specs.push(match[1]);
  }
  return specs;
}
function resolveInternal(fromPath, spec) {
  if (!spec.startsWith(".")) return null;
  const base = normalize(join(dirname(fromPath), spec));
  for (const candidate of [base + ".ts", base + ".js", base + ".mjs", join(base, "index.ts"), join(base, "index.js"), base]) {
    if (existsSync(join(ROOT, candidate))) return candidate;
  }
  return null;
}
function closure(entryFiles) {
  const seen = new Set();
  const queue = [...entryFiles];
  const edges = [];
  const external = new Set();
  const unresolved = [];
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    if (!/\.(ts|js|mjs)$/.test(path)) continue;
    for (const spec of importsOf(path)) {
      if (spec.startsWith(".")) {
        const target = resolveInternal(path, spec);
        if (!target) { unresolved.push(`${path} -> ${spec}`); continue; }
        edges.push([path, target]);
        if (!seen.has(target)) queue.push(target);
      } else {
        external.add(spec);
      }
    }
  }
  return { files: [...seen].sort(), edges, external: [...external].sort(), unresolved };
}

function layerOf(path) {
  for (const [layer, def] of Object.entries(manifest.layers)) {
    if (def.paths.includes(path)) return layer;
  }
  if (path.startsWith("src/tools/")) return "tool";
  if (path.startsWith("src/platform/")) return "platform";
  if (path.startsWith("src/browser/")) return "browser";
  return "unclassified";
}

function externalDependency(spec) {
  const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
  const locked = lock.packages?.[`node_modules/${name}`];
  return {
    name,
    import: spec,
    declared: pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? null,
    lockedVersion: locked?.version ?? null,
    license: locked?.license ?? null,
    integrity: locked?.integrity ?? null,
  };
}

function bundleFor(unit) {
  const graph = closure(unit.entryFiles);
  const byLayer = {};
  for (const file of graph.files) (byLayer[layerOf(file)] ??= []).push(file);
  const declared = [...unit.entryFiles, ...(unit.declaredFiles ?? [])];
  return {
    schema: "ownerz.audit-bundle/1",
    unit: unit.id,
    title: unit.title,
    kind: unit.kind,
    risk: unit.risk,
    coreContractVersion: manifest.coreContractVersion,
    packageVersion: pkg.version,
    capabilities: unit.capabilities,
    dataFlow: unit.dataFlow,
    trustBoundary: unit.trustBoundary,
    dependsOn: unit.dependsOn ?? [],
    targetDeploymentDomain: unit.targetDeploymentDomain,
    targetIsolationTier: unit.targetIsolationTier,
    budget: unit.budget,
    pqc: unit.pqc,
    knownDebt: unit.knownDebt ?? [],
    auditSlice: {
      entryFiles: unit.entryFiles,
      declaredFiles: unit.declaredFiles ?? [],
      transitiveFilesByLayer: byLayer,
      transitiveFileCount: graph.files.length,
      transitiveLoc: graph.files.reduce((sum, file) => sum + loc(file), 0),
      tests: unit.tests,
      docs: unit.docs,
      migrations: unit.migrations,
    },
    files: [...new Set([...declared, ...graph.files, ...unit.tests, ...unit.docs, ...unit.migrations])].sort()
      .map((path) => ({ path, layer: layerOf(path), loc: loc(path), sha256: sha256(path) })),
    externalDependencies: graph.external.map(externalDependency),
    importEdges: graph.edges.map(([from, to]) => ({ from, to })),
    unresolvedImports: graph.unresolved,
    reproduce: [
      "npm ci",
      "npm run check:audit-boundaries",
      `node scripts/audit-bundle.mjs --tool ${unit.id} --format json`,
      "npm run typecheck",
      `npx vitest run ${unit.tests.join(" ")}`,
    ],
  };
}

function check() {
  const problems = [];
  const warnings = [];
  if (manifest.schemaVersion !== 2) problems.push("audit/units.json schemaVersion must be 2");
  if (!manifest.coreContractVersion) problems.push("coreContractVersion is required");
  const vocab = new Set(manifest.capabilityVocabulary ?? []);
  const ids = new Set();
  const entryOwner = new Map();
  for (const unit of manifest.units ?? []) {
    if (ids.has(unit.id)) problems.push(`duplicate unit id ${unit.id}`);
    ids.add(unit.id);
    for (const entry of unit.entryFiles ?? []) entryOwner.set(entry, unit.id);
  }
  for (const unit of manifest.units ?? []) {
    for (const field of ["entryFiles", "tests", "docs", "capabilities", "dataFlow", "trustBoundary", "risk", "kind", "targetDeploymentDomain", "targetIsolationTier", "budget", "pqc"]) {
      if (!unit[field] || (Array.isArray(unit[field]) && !unit[field].length)) problems.push(`${unit.id}: missing ${field}`);
    }
    if (!(manifest.strategy?.deploymentDomains ?? []).includes(unit.targetDeploymentDomain)) problems.push(`${unit.id}: unknown targetDeploymentDomain ${unit.targetDeploymentDomain}`);
    if (!(manifest.strategy?.isolationTiers ?? []).includes(unit.targetIsolationTier)) problems.push(`${unit.id}: unknown targetIsolationTier ${unit.targetIsolationTier}`);
    if ((unit.capabilities ?? []).includes("money-move") && unit.targetDeploymentDomain !== "money-worker") problems.push(`${unit.id}: money-move must target money-worker isolation`);
    if (unit.kind === "local-tool" && unit.targetDeploymentDomain !== "browser-local") problems.push(`${unit.id}: local-tool must target browser-local isolation`);
    const pqcModes = new Set(manifest.pqcVocabulary?.modes ?? []);
    const pqcLayers = new Set(manifest.pqcVocabulary?.layers ?? []);
    if (!unit.pqc?.profile || !unit.pqc?.cryptoUnit || !unit.pqc?.downgradePolicy || !unit.pqc?.keyCustody || !unit.pqc?.layers?.length) problems.push(`${unit.id}: pqc profile/cryptoUnit/downgradePolicy/keyCustody/layers required`);
    for (const layer of unit.pqc?.layers ?? []) {
      if (!pqcLayers.has(layer.layer)) problems.push(`${unit.id}: unknown pqc layer ${layer.layer}`);
      if (!pqcModes.has(layer.mode)) problems.push(`${unit.id}: unknown pqc mode ${layer.mode}`);
      if (!Array.isArray(layer.algorithms) || !layer.fallback) problems.push(`${unit.id}: pqc layer ${layer.layer} needs algorithms[] and fallback`);
      if ((layer.mode === "pqc" || layer.mode === "hybrid") && !layer.algorithms.length) problems.push(`${unit.id}: pqc/hybrid layer ${layer.layer} must name algorithms`);
    }
    for (const cap of unit.capabilities ?? []) if (!vocab.has(cap)) problems.push(`${unit.id}: unknown capability ${cap}`);
    for (const path of [...(unit.entryFiles ?? []), ...(unit.declaredFiles ?? []), ...(unit.tests ?? []), ...(unit.docs ?? []), ...(unit.migrations ?? [])]) {
      if (!existsSync(join(ROOT, path))) problems.push(`${unit.id}: declared file does not exist: ${path}`);
    }
    for (const dep of unit.dependsOn ?? []) if (!ids.has(dep)) problems.push(`${unit.id}: dependsOn unknown unit ${dep}`);
    if ((unit.risk === "critical" || unit.risk === "high") && !(unit.migrations?.length || unit.kind === "hosted-tool")) {
      warnings.push(`${unit.id}: high-risk stateful unit should declare migrations or explain why none`);
    }
    const graph = closure(unit.entryFiles ?? []);
    for (const item of graph.unresolved) problems.push(`${unit.id}: unresolved import ${item}`);
    const transitiveLoc = graph.files.reduce((sum, file) => sum + loc(file), 0);
    const budget = unit.budget ?? {};
    if (graph.files.length > budget.maxTransitiveFiles) problems.push(`${unit.id}: slice budget exceeded: ${graph.files.length} files > ${budget.maxTransitiveFiles}`);
    if (transitiveLoc > budget.maxTransitiveLoc) problems.push(`${unit.id}: slice budget exceeded: ${transitiveLoc} LOC > ${budget.maxTransitiveLoc}`);
    if ((unit.capabilities ?? []).length > budget.maxCapabilities) problems.push(`${unit.id}: capability budget exceeded`);
    if ((unit.dependsOn ?? []).length > budget.maxCrossUnitDependencies) problems.push(`${unit.id}: cross-unit dependency budget exceeded`);
    const debtRules = new Set((unit.knownDebt ?? []).map((d) => d.rule));
    const reachedLayers = new Set(graph.files.map(layerOf));
    // A local tool must stay local: reaching core/money means the audit
    // slice silently includes billing/payment code.
    if (unit.kind === "local-tool" && (reachedLayers.has("core") || reachedLayers.has("money"))) {
      const rule = "local-tool-reaches-money-or-core";
      if (!debtRules.has(rule)) problems.push(`${unit.id}: ${rule} (${graph.files.filter((f) => ["core", "money"].includes(layerOf(f))).join(", ")})`);
      else warnings.push(`${unit.id}: known debt ${rule}`);
    }
    // No unit may import another unit's entry unless declared dependsOn.
    // Only direct edges from the unit's own files count: transitive edges
    // inside core/router are core wiring, audited once as core.
    const ownFiles = new Set([...(unit.entryFiles ?? []), ...(unit.declaredFiles ?? [])]);
    for (const [from, to] of graph.edges.filter(([from]) => ownFiles.has(from))) {
      const owner = entryOwner.get(to);
      if (owner && owner !== unit.id && !(unit.dependsOn ?? []).includes(owner)) {
        const declaredDebt = (unit.knownDebt ?? []).some((d) => d.via?.includes(`${from} -> ${to}`));
        if (declaredDebt) warnings.push(`${unit.id}: known debt cross-unit import ${from} -> ${to}`);
        else problems.push(`${unit.id}: undeclared cross-unit import ${from} -> ${to} (owned by ${owner})`);
      }
      if (to === "src/index.ts") problems.push(`${unit.id}: imports router src/index.ts from ${from}`);
    }
    for (const debt of unit.knownDebt ?? []) {
      if (!debt.rule || !debt.via || !debt.reason || !debt.phase) problems.push(`${unit.id}: knownDebt entries need rule, via, reason, phase`);
    }
  }
  // Core must not import a specific tool except through the registry,
  // unless that unit declares the debt explicitly.
  const declaredCoreDebt = (manifest.units ?? []).some((u) => (u.knownDebt ?? []).some((d) => d.rule === "core-imports-tool-directly"));
  for (const coreFile of manifest.layers.core.paths) {
    if (!existsSync(join(ROOT, coreFile))) { problems.push(`core layer file missing: ${coreFile}`); continue; }
    for (const spec of importsOf(coreFile)) {
      const target = resolveInternal(coreFile, spec);
      if (target?.startsWith("src/tools/") && target !== "src/tools/types.ts") {
        if (!declaredCoreDebt) problems.push(`core imports tool directly: ${coreFile} -> ${target}`);
        else warnings.push(`known debt core-imports-tool-directly: ${coreFile} -> ${target}`);
      }
    }
  }
  // UI shell must stay presentation-only.
  for (const uiFile of manifest.layers["ui-shell"].paths) {
    if (!existsSync(join(ROOT, uiFile))) continue;
    for (const spec of importsOf(uiFile)) {
      const target = resolveInternal(uiFile, spec);
      if (target && ["core", "money", "tool", "platform"].includes(layerOf(target))) {
        problems.push(`ui-shell imports ${layerOf(target)}: ${uiFile} -> ${target}`);
      }
    }
  }
  return { problems, warnings };
}

function markdown(bundle) {
  const lines = [];
  lines.push(`# Audit bundle: ${bundle.title} (${bundle.unit})`, "");
  lines.push(`- Kind: ${bundle.kind}; risk: ${bundle.risk}; package: ${bundle.packageVersion}; core contract: ${bundle.coreContractVersion}`);
  lines.push(`- Capabilities: ${bundle.capabilities.join(", ")}`);
  lines.push(`- Depends on units: ${bundle.dependsOn.join(", ") || "none"}`);
  lines.push(`- Transitive slice: ${bundle.auditSlice.transitiveFileCount} files, ${bundle.auditSlice.transitiveLoc} LOC (budget ${bundle.budget.maxTransitiveFiles} files / ${bundle.budget.maxTransitiveLoc} LOC; target ${bundle.budget.targetTransitiveFiles} files)`);
  lines.push(`- Target isolation: ${bundle.targetDeploymentDomain} / ${bundle.targetIsolationTier}`);
  lines.push(`- PQC profile: ${bundle.pqc.profile}; crypto unit: ${bundle.pqc.cryptoUnit}; downgrade: ${bundle.pqc.downgradePolicy}; key custody: ${bundle.pqc.keyCustody}`);
  for (const layer of bundle.pqc.layers) lines.push(`  - ${layer.layer}: ${layer.mode} ${layer.algorithms.join(", ") || "no Ownerz algorithm"}; fallback: ${layer.fallback}`);
  lines.push("");
  lines.push("## Data flow", bundle.dataFlow, "", "## Trust boundary", bundle.trustBoundary, "");
  if (bundle.knownDebt.length) {
    lines.push("## Known audit debt");
    for (const debt of bundle.knownDebt) lines.push(`- Phase ${debt.phase} \`${debt.rule}\` via ${debt.via}: ${debt.reason}`);
    lines.push("");
  }
  lines.push("## Files by layer");
  for (const [layer, files] of Object.entries(bundle.auditSlice.transitiveFilesByLayer)) {
    lines.push(`### ${layer}`);
    for (const file of files) lines.push(`- \`${file}\``);
  }
  lines.push("", "## Tests", ...bundle.auditSlice.tests.map((t) => `- \`${t}\``));
  lines.push("", "## Docs", ...bundle.auditSlice.docs.map((t) => `- \`${t}\``));
  lines.push("", "## Migrations", ...(bundle.auditSlice.migrations.length ? bundle.auditSlice.migrations.map((t) => `- \`${t}\``) : ["- none"]));
  lines.push("", "## External dependencies");
  if (!bundle.externalDependencies.length) lines.push("- none in transitive slice");
  for (const dep of bundle.externalDependencies) lines.push(`- ${dep.name}@${dep.lockedVersion ?? "unlocked"} (${dep.license ?? "license unknown"}) via \`${dep.import}\``);
  lines.push("", "## File hashes (SHA-256)");
  for (const file of bundle.files) lines.push(`- \`${file.path}\` ${file.sha256}`);
  lines.push("", "## Reproduce", "```bash", ...bundle.reproduce, "```", "");
  return lines.join("\n");
}

const args = process.argv.slice(2);
const argValue = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
if (args.includes("--check")) {
  const { problems, warnings } = check();
  for (const warning of warnings) console.log(`audit warning: ${warning}`);
  if (problems.length) { console.error("Audit boundary check failed:\n- " + problems.join("\n- ")); process.exit(1); }
  console.log(`Audit boundaries OK: ${manifest.units.length} units, core contract ${manifest.coreContractVersion}`);
} else if (args.includes("--list")) {
  for (const unit of manifest.units) console.log(`${unit.id}\t${unit.kind}\t${unit.risk}\t${unit.title}`);
} else if (args.includes("--metrics")) {
  const rows = manifest.units.map((unit) => { const b = bundleFor(unit); return { unit: b.unit, kind: b.kind, risk: b.risk, files: b.auditSlice.transitiveFileCount, loc: b.auditSlice.transitiveLoc, capabilities: b.capabilities.length, crossUnitDependencies: b.dependsOn.length, targetDeploymentDomain: b.targetDeploymentDomain, targetIsolationTier: b.targetIsolationTier, pqcProfile: b.pqc.profile, budget: b.budget }; });
  if (argValue("--format") === "json") process.stdout.write(JSON.stringify(rows, null, 2) + "\n");
  else for (const r of rows) console.log(`${r.unit}\t${r.files} files\t${r.loc} LOC\t${r.capabilities} caps\t${r.crossUnitDependencies} cross-unit\t${r.targetDeploymentDomain}/${r.targetIsolationTier}\t${r.pqcProfile}`);
} else if (argValue("--tool")) {
  const unit = manifest.units.find((u) => u.id === argValue("--tool"));
  if (!unit) { console.error(`Unknown audit unit: ${argValue("--tool")}. Run --list.`); process.exit(1); }
  const bundle = bundleFor(unit);
  const output = argValue("--format") === "json" ? JSON.stringify(bundle, null, 2) + "\n" : markdown(bundle);
  if (argValue("--out")) writeFileSync(argValue("--out"), output);
  else process.stdout.write(output);
} else {
  console.error("Usage: audit-bundle.mjs --check | --list | --metrics [--format json] | --tool <id> [--format json|md] [--out file]");
  process.exit(1);
}
