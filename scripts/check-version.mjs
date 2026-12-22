#!/usr/bin/env node
// Version single-source gate. package.json is the source of truth;
// src/index.ts VERSION, package-lock.json and (on tag builds) the git
// tag vX.Y.Z must all agree or CI fails. See docs/devops.md.
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const index = readFileSync("src/index.ts", "utf8");
const match = index.match(/const VERSION = "([^"]+)"/);
const errors = [];
if (!match) errors.push("src/index.ts: VERSION constant not found");
else if (match[1] !== pkg.version)
  errors.push(`src/index.ts VERSION ${match[1]} != package.json ${pkg.version}`);
if (lock.version !== pkg.version)
  errors.push(`package-lock.json ${lock.version} != package.json ${pkg.version}`);
if (lock.packages?.[""]?.version !== pkg.version)
  errors.push("package-lock.json root package version mismatch");
const ref = process.env.GITHUB_REF ?? "";
if (ref.startsWith("refs/tags/")) {
  const tag = ref.slice("refs/tags/".length);
  if (tag !== `v${pkg.version}`)
    errors.push(`git tag ${tag} != v${pkg.version} (tag must equal package version)`);
}
if (errors.length) {
  console.error("Version check failed:\n- " + errors.join("\n- "));
  process.exit(1);
}
console.log(`Version OK: ${pkg.version}`);
