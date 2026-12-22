import { describe, expect, it } from "vitest";
import { TOOLS, findTool } from "../src/catalog";
import {
  assertNfcJson,
  buildErc8257Manifest,
  canonicalizeJson,
  computeErc8257ManifestPreviewHash,
  keccak256Hex,
  verifyErc8257ManifestPreviewHash,
  type JsonValue,
} from "../src/distribution";
import worker from "../src/index";

type ManifestObject = Record<string, JsonValue>;

function registrationOf(manifest: ManifestObject): ManifestObject {
  const registration = manifest["io.ownerz.registration"];
  if (!registration || typeof registration !== "object" || Array.isArray(registration)) {
    throw new Error("served manifest has no io.ownerz.registration object");
  }
  return registration;
}

/**
 * Independent recomputation from an exact served manifest object: remove
 * only the previewHash field itself (a hash cannot contain itself), reject
 * non-NFC input, canonicalize with RFC 8785 JCS, and Keccak-256 the result.
 * Every other served field, including the rest of the registration block,
 * must be inside the hashed payload.
 */
function recomputeFromServedObject(served: ManifestObject): string {
  const { previewHash: _excluded, ...registrationWithoutHash } = registrationOf(served);
  const hashedPayload: ManifestObject = {
    ...served,
    "io.ownerz.registration": registrationWithoutHash,
  };
  assertNfcJson(hashedPayload);
  return keccak256Hex(canonicalizeJson(hashedPayload));
}

describe("ERC-8257 served manifest previewHash", () => {
  it("verifies against the exact response body of the manifest route", async () => {
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/.well-known/ai-tool/redact-pii.json"),
      {} as never,
      {} as never,
    );
    expect(response.status).toBe(200);

    // Parse the exact bytes the route served; do not rebuild the manifest.
    const served = JSON.parse(await response.text()) as ManifestObject;
    const registration = registrationOf(served);

    expect(registration.status).toBe("starknet_cairo_registry");
    expect(registration.registrationReady).toBe(true);
    expect(registration.metadataUri).toBe(
      "https://ownerz.example.com/.well-known/ai-tool/redact-pii.json",
    );
    expect(registration.blockers).toEqual([]);
    expect((registration.starknetRegistries as ManifestObject).sepolia).toBe("0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683");
    expect((registration.starknetRegistries as ManifestObject).mainnet).toBe("0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d");
    expect(registration.previewHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(response.headers.get("x-ownerz-manifest-preview-hash")).toBe(
      registration.previewHash,
    );

    expect(recomputeFromServedObject(served)).toBe(registration.previewHash);
    expect(computeErc8257ManifestPreviewHash(served)).toBe(registration.previewHash);
    expect(verifyErc8257ManifestPreviewHash(served)).toBe(true);
  });

  it("hashes the registration block itself, not a pre-registration draft", async () => {
    const response = await worker.fetch(
      new Request("https://ownerz.example.com/.well-known/ai-tool/summarize.json"),
      {} as never,
      {} as never,
    );
    const served = JSON.parse(await response.text()) as ManifestObject;
    expect(verifyErc8257ManifestPreviewHash(served)).toBe(true);

    const tamperRegistration = (patch: ManifestObject): ManifestObject => ({
      ...served,
      "io.ownerz.registration": { ...registrationOf(served), ...patch },
    });
    // Each of these fields is added in the final registration block; if any
    // were appended after hashing (the original bug), tampering with it
    // would still verify.
    expect(verifyErc8257ManifestPreviewHash(tamperRegistration({ status: "registered" }))).toBe(false);
    expect(verifyErc8257ManifestPreviewHash(tamperRegistration({ registrationReady: false }))).toBe(false);
    expect(verifyErc8257ManifestPreviewHash(tamperRegistration({ blockers: ["tampered"] }))).toBe(false);
    expect(
      verifyErc8257ManifestPreviewHash(
        tamperRegistration({ metadataUri: "https://ownerz.example.com/other.json" }),
      ),
    ).toBe(false);
    expect(
      verifyErc8257ManifestPreviewHash({ ...served, description: "Tampered description" }),
    ).toBe(false);
  });

  it("builds a verifiable final served manifest for every catalog tool", () => {
    for (const tool of TOOLS) {
      const build = buildErc8257Manifest(tool, {
        origin: "https://ownerz.example.com",
        termsUrl: "https://ownerz.example.com/terms",
        supportUrl: "https://ownerz.example.com/support",
        accessDecision: "open",
        pricingMode: "prepaid_credits",
      });
      const registration = registrationOf(build.manifest);
      expect(registration.previewHash).toBe(build.previewHash);
      // Onchain commitment hashes the FULL served manifest; previewHash
      // excludes itself, so the two must differ.
      expect(build.manifestHash).not.toBe(build.previewHash);
      expect(build.manifestHash).toBe(keccak256Hex(canonicalizeJson(build.manifest)));
      expect(recomputeFromServedObject(build.manifest)).toBe(build.previewHash);
      expect(verifyErc8257ManifestPreviewHash(build.manifest)).toBe(true);
      // canonicalJson is exactly the hashed payload: the final served
      // manifest with only previewHash removed.
      const { previewHash: _excluded, ...registrationWithoutHash } = registration;
      expect(build.canonicalJson).toBe(
        canonicalizeJson({
          ...build.manifest,
          "io.ownerz.registration": registrationWithoutHash,
        }),
      );
    }
    // Canonicalizing + Keccak-hashing every catalog manifest several
    // times over is legitimately long-running; the default 5s timeout
    // is not a correctness signal here.
  }, 60_000);

  it("keeps the hash valid when every registration gate is supplied", () => {
    const build = buildErc8257Manifest(findTool("redact_pii")!, {
      origin: "https://ownerz.example.com",
      creatorAddress: "0xabcdef0123456789abcdef0123456789abcdef01",
      imagesApproved: true,
      termsUrl: "https://ownerz.example.com/terms",
      supportUrl: "https://ownerz.example.com/support",
      accessDecision: "open",
      pricingMode: "x402_fixed",
      x402: {
        network: "base-sepolia",
        amountAtomic: "10000",
        payTo: "0x1111111111111111111111111111111111111111",
      },
    });
    expect(build.registrationReady).toBe(true);
    const registration = registrationOf(build.manifest);
    expect(registration.status).toBe("ready_not_registered");
    expect(registration.registrationReady).toBe(true);
    expect(registration.blockers).toEqual([]);
    expect(recomputeFromServedObject(build.manifest)).toBe(registration.previewHash);
    expect(verifyErc8257ManifestPreviewHash(build.manifest)).toBe(true);
  });
});
