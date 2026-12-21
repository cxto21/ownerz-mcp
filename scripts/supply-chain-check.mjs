#!/usr/bin/env node
// Supply-chain gate (Starknet L1 PQC best practices: pinned, auditable
// supply chain). Fails CI when:
//   1. any direct dependency is not pinned to an exact version
//      (no ^, ~, latest, ranges, tags, git or URL specifiers);
//   2. package-lock.json root name/version/specifiers drift from
//      package.json (the lockfile is the reviewed artifact);
//   3. any locked package carries a license outside the allowlist
//      below, unless it matches a written exception;
//   4. a package gains an install script that is not excepted;
//   5. a locked entry lacks an exact version, an npm-registry resolved
//      URL, or a sha512 integrity hash (a swapped tarball source must
//      fail here, not at install time);
//   6. the local context-agent package, the Cairo Scarb manifests, or a
//      GitHub Actions workflow drifts from exact pins / SHA pins.
// Run: node scripts/supply-chain-check.mjs
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";

function readBoundedJson(path, maxBytes) {
  if (statSync(path).size > maxBytes) throw new Error(`${path} exceeds ${maxBytes} bytes`);
  return JSON.parse(readFileSync(path, "utf8"));
}
function readBoundedText(path, maxBytes) {
  if (statSync(path).size > maxBytes) throw new Error(`${path} exceeds ${maxBytes} bytes`);
  return readFileSync(path, "utf8");
}

const pkg = readBoundedJson("package.json", 1_000_000);
const lock = readBoundedJson("package-lock.json", 32_000_000);
const problems = [];

// --- 1. Exact pins ---------------------------------------------------
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const sections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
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
for (const section of sections.slice(0, 3)) {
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
    devOnly: true,
    reason:
      "MPL-2.0 file-level copyleft, unmodified upstream binary used at build time only; no Ownerz source is derived from it",
  },
  {
    pattern: /^caniuse-lite$/,
    devOnly: false,
    reason:
      "CC-BY-4.0 browser-support data table, unmodified, attribution in THIRD_PARTY_NOTICES.md; pulled in as a peer-chain data dependency of the Babel toolchain, not Ownerz source",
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
]);

if (lock.lockfileVersion !== 3) {
  problems.push(`lockfileVersion is not 3: ${lock.lockfileVersion}`);
}
for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!path) continue;
  const name = path.split("node_modules/").pop();
  if (!EXACT.test(entry.version ?? "")) {
    problems.push(`locked version not exact: ${name} "${entry.version}"`);
  }
  if (!/^https:\/\/registry\.npmjs\.org\//.test(entry.resolved ?? "")) {
    problems.push(`locked resolved URL not npm registry: ${name}@${entry.version}`);
  }
  if (!/^sha512-[A-Za-z0-9+/=]+$/.test(entry.integrity ?? "")) {
    problems.push(`locked integrity missing/not sha512: ${name}@${entry.version}`);
  }
  const license = entry.license ?? "NONE";
  if (!licenseAllowed(license)) {
    const ex = LICENSE_EXCEPTIONS.find(
      (e) => e.pattern.test(name) && (!e.devOnly || entry.dev === true || entry.devOptional === true),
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

// --- 5. Sibling manifests: context-agent + Cairo + Actions -----------
// The gate covers every manifest that can pull third-party code, not
// only the root npm tree.
try {
  const contextPkg = readBoundedJson("context-agent/package.json", 1_000_000);
  for (const section of sections) {
    for (const [name, spec] of Object.entries(contextPkg[section] ?? {})) {
      if (!EXACT.test(spec)) {
        problems.push(`context-agent ${section}.${name} is not exact-pinned: "${spec}"`);
      }
    }
  }
} catch (error) {
  problems.push(`context-agent/package.json unreadable: ${error.message}`);
}
for (const dir of ["contracts/ownerz-checkout", "contracts/ownerz-soulbound"]) {
  try {
    const toml = readBoundedText(`${dir}/Scarb.toml`, 100_000);
    for (const match of toml.matchAll(/^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]+)"\s*$/gm)) {
      const [, name, spec] = match;
      if (["name", "version", "edition", "description", "test"].includes(name)) continue;
      if (!EXACT.test(spec)) problems.push(`${dir} dependency ${name} not exact-pinned: "${spec}"`);
    }
    const scarbLock = readBoundedText(`${dir}/Scarb.lock`, 1_000_000);
    for (const block of scarbLock.split("[[package]]").slice(1)) {
      if (!block.includes('source = "registry+https://scarbs.xyz/"')) continue;
      if (!/checksum = "sha256:[0-9a-f]{64}"/.test(block)) {
        problems.push(`${dir}/Scarb.lock registry package without sha256 checksum`);
      }
    }
  } catch (error) {
    problems.push(`${dir} Scarb manifest unreadable: ${error.message}`);
  }
}
if (existsSync(".github/workflows")) {
  for (const file of readdirSync(".github/workflows").slice(0, 50)) {
    if (!/\.ya?ml$/.test(file)) continue;
    const text = readBoundedText(`.github/workflows/${file}`, 1_000_000);
    for (const match of text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
      if (!/^[^@\s]+@[0-9a-f]{40}$/.test(match[1])) {
        problems.push(`workflow ${file} action not SHA-pinned: ${match[1]}`);
      }
    }
  }
}
// npm overrides, when present, are dependency specifiers too.
(function checkOverrides(overrides, prefix) {
  for (const [name, spec] of Object.entries(overrides ?? {})) {
    if (typeof spec === "string") {
      if (!EXACT.test(spec) && !spec.startsWith("$")) {
        problems.push(`overrides${prefix}.${name} is not exact-pinned: "${spec}"`);
      }
    } else if (spec && typeof spec === "object") {
      checkOverrides(spec, `${prefix}.${name}`);
    }
  }
})(pkg.overrides, "");

if (problems.length > 0) {
  console.error("supply-chain check FAILED:");
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `supply-chain check ok: exact pins, lockfile in sync at ${pkg.version}, licenses allowlisted`,
);
