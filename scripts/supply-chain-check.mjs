#!/usr/bin/env node
// Supply-chain gate (Starknet L1 PQC best practices: pinned, auditable
// supply chain). Fails CI when:
//   1. any direct dependency is not pinned to an exact version
//      (no ^, ~, latest, ranges, tags, git or URL specifiers);
//   2. package-lock.json root name/version/specifiers drift from
//      package.json (the lockfile is the reviewed artifact);
//   3. any locked package carries a license outside the allowlist
//      below, unless it matches a written exception;
//   4. a package gains an install script that is not excepted.
// Run: node scripts/supply-chain-check.mjs
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const problems = [];

// --- 1. Exact pins ---------------------------------------------------
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const sections = ["dependencies", "devDependencies", "optionalDependencies"];
for (const section of sections) {
  for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
    if (!EXACT.test(spec)) {
      problems.push(`${section}.${name} is not exact-pinned: "${spec}"`);
    }
  }
}

// --- 2. Lockfile root sync ------------------------------------------
const root = lock.packages?.[""] ?? {};
if (lock.name !== pkg.name || root.name !== pkg.name) {
  problems.push(`lockfile name drift: ${lock.name}/${root.name} != ${pkg.name}`);
}
if (lock.version !== pkg.version || root.version !== pkg.version) {
  problems.push(
    `lockfile version drift: ${lock.version}/${root.version} != ${pkg.version} (bump both in the same change)`,
  );
}
for (const section of sections) {
  const want = pkg[section] ?? {};
  const have = root[section] ?? {};
  for (const name of new Set([...Object.keys(want), ...Object.keys(have)])) {
    if (want[name] !== have[name]) {
      problems.push(
        `lockfile root ${section}.${name}: "${have[name]}" != package.json "${want[name]}"`,
      );
    }
  }
}

// --- 3. License allowlist + written exceptions -----------------------
// Permissive licenses allowed anywhere in the tree.
const ALLOWED = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "CC0-1.0",
  "BlueOak-1.0.0",
  "Zlib",
]);
// Exceptions are scoped: name pattern + dev-only flag + reason.
// Adding one requires the same review as a new dependency.
const LICENSE_EXCEPTIONS = [
  {
    pattern: /^@img\/sharp(-|$)/,
    devOnly: true,
    reason:
      "LGPL-3.0 libvips binaries, dev-only image tooling via wrangler/miniflare; never bundled into the Worker",
  },
  {
    pattern: /^lightningcss(-|$)/,
    devOnly: false,
    reason:
      "MPL-2.0 file-level copyleft, unmodified upstream binary used at build time only; no Ownerz source is derived from it",
  },
  {
    pattern: /^caniuse-lite$/,
    devOnly: false,
    reason:
      "CC-BY-4.0 browser-support data table, unmodified, attribution in THIRD_PARTY_NOTICES.md",
  },
  {
    pattern: /^@(walletconnect|reown)\//,
    devOnly: false,
    reason:
      "WalletConnect Community License (Reown): royalty-free below 2.5M RPC/month and MAU thresholds, commercial license required above; browser bundle only for Ready mobile linking, unmodified upstream",
  },
  {
    pattern: /^@cartridge\/controller$/,
    devOnly: false,
    reason:
      "Proprietary license, transitive dependency of starknetkit only; never imported by Ownerz and verified absent from the ready-mobile bundle (tree-shaken)",
  },
  {
    pattern: /^@speed-highlight\/core$/,
    devOnly: true,
    reason: "CC0-1.0 dev-only syntax highlighter",
  },
];

function licenseAllowed(expr) {
  // SPDX expression: allow if every AND term is allowed, or any OR
  // branch is fully allowed. Parentheses are stripped per branch.
  return expr.split(/\s+OR\s+/).some((branch) =>
    branch
      .replace(/[()]/g, "")
      .split(/\s+AND\s+/)
      .every((term) => ALLOWED.has(term.trim())),
  );
}

// --- 4. Install scripts ----------------------------------------------
const INSTALL_SCRIPT_EXCEPTIONS = new Map([
  ["core-js-pure", "funding message only, no code execution on install"],
  ["esbuild", "links the platform binary shipped in the package"],
  ["fsevents", "optional macOS native watcher, dev-only"],
  ["workerd", "links the platform binary shipped in the package"],
  ["@reown/appkit", "postinstall version-check notice only, transitive via starknetkit WalletConnect"],
  ["cbor-extract", "node-gyp-build-optional-packages links prebuilt native binary, transitive via WalletConnect"],
]);

for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!path) continue;
  const name = path.split("node_modules/").pop();
  const license = entry.license ?? "NONE";
  if (!licenseAllowed(license)) {
    const ex = LICENSE_EXCEPTIONS.find(
      (e) => e.pattern.test(name) && (!e.devOnly || entry.dev === true),
    );
    if (!ex) {
      problems.push(
        `license not allowlisted: ${name}@${entry.version} "${license}"${entry.dev ? " (dev)" : ""}`,
      );
    }
  }
  if (entry.hasInstallScript && !INSTALL_SCRIPT_EXCEPTIONS.has(name)) {
    problems.push(`unreviewed install script: ${name}@${entry.version}`);
  }
}

if (problems.length > 0) {
  console.error("supply-chain check FAILED:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `supply-chain check ok: exact pins, lockfile in sync at ${pkg.version}, licenses allowlisted`,
);
