import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateManifest, assertManifest } from "../src/manifest.mjs";

const valid = {
  manifestVersion: 1,
  id: "bastion-by-treazury",
  name: "BASTION by Treazury",
  description: "Confidential security audits with private document exchange.",
  version: "0.1.0",
  entryUrl: "https://example.com/bastion/",
  iconUrl: "https://example.com/bastion/icon.png",
  developer: { name: "Treazury" },
  category: "security",
  networks: ["starknet-sepolia"],
  capabilities: ["wallet.connect", "wallet.sign", "payments.pay", "channels.open"],
  pricing: { model: "payment-link" },
  privacy: { plaintextAccess: "none" },
};

test("accepts a complete manifest", () => {
  const result = validateManifest(valid);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(assertManifest(valid), valid);
});

test("the shipped BASTION example manifest validates", () => {
  const example = JSON.parse(
    readFileSync(new URL("../../../examples/bastion-miniapp/manifest.json", import.meta.url), "utf8"),
  );
  const result = validateManifest(example);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
});

test("collects multiple errors instead of failing on the first", () => {
  const result = validateManifest({ manifestVersion: 2, id: "Bad Id!" });
  assert.equal(result.ok, false);
  assert.ok(result.errors.length >= 5);
  assert.throws(() => assertManifest({}), /Invalid Ownerz mini-app manifest/);
});

test("rejects insecure, credentialed, and fragment URLs", () => {
  for (const entryUrl of [
    "http://example.com/app",
    "https://user:pass@example.com/app",
    "https://example.com/app#k=secret",
  ]) {
    const result = validateManifest({ ...valid, entryUrl });
    assert.equal(result.ok, false, entryUrl);
  }
  // Loopback http stays available for local development.
  assert.equal(validateManifest({ ...valid, entryUrl: "http://localhost:5173/" }).ok, true);
});

test("enforces capability dependencies", () => {
  const signAlone = validateManifest({ ...valid, capabilities: ["wallet.sign"] });
  assert.ok(signAlone.errors.some((e) => e.code === "capability_dependency"));
  const creditsAlone = validateManifest({
    ...valid,
    capabilities: ["payments.pay"],
    pricing: { model: "credits" },
  });
  assert.ok(creditsAlone.errors.some((e) => e.code === "capability_dependency"));
});

test("rejects unknown capabilities, networks, and duplicates", () => {
  const result = validateManifest({
    ...valid,
    capabilities: ["wallet.connect", "wallet.drain"],
    networks: ["starknet-sepolia", "starknet-sepolia", "bitcoin"],
  });
  assert.ok(result.errors.some((e) => e.code === "unknown_value"));
  assert.ok(result.errors.some((e) => e.code === "duplicate_value"));
});

test("warns, but does not fail, on unknown keys and missing icon", () => {
  const { iconUrl, ...noIcon } = valid;
  const result = validateManifest({ ...noIcon, futureField: true });
  assert.equal(result.ok, true);
  assert.ok(result.warnings.some((w) => w.code === "unknown_key"));
  assert.ok(result.warnings.some((w) => w.code === "missing_icon"));
});

test("hosted plaintext without retention warns", () => {
  const result = validateManifest({ ...valid, privacy: { plaintextAccess: "hosted" } });
  assert.equal(result.ok, true);
  assert.ok(result.warnings.some((w) => w.code === "missing_retention"));
});
