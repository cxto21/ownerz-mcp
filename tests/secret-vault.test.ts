import { describe, expect, it } from "vitest";
import {
  VAULT_ALGORITHMS, decryptVaultSecret, encryptVaultSecret, generateVaultRecipient,
  negotiateVaultAlg, rewrapVaultEnvelope,
} from "../src/secret-vault-crypto";
import { quoteSecretVault, secretVaultCredits, validateVaultEnvelope } from "../src/secret-vault";
import { secretVaultPage } from "../src/secret-vault-page";

describe("secret vault crypto (PQC first)", () => {
  it("round-trips PQC-only by default and badges the actual layer", async () => {
    const recipient = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "sk-test" }, recipient);
    expect(envelope.alg).toBe(VAULT_ALGORITHMS.pqc.id);
    expect(envelope.layer).toBe("pqc");
    expect(envelope.kem_ciphertext).toBeTruthy();
    expect(envelope.ephemeral_x25519_public_key).toBeUndefined();
    expect(JSON.stringify(envelope)).not.toContain("sk-test");
    await expect(decryptVaultSecret(envelope, recipient)).resolves.toEqual({ value: "sk-test" });
  });

  it("hybrid is interop, classical needs explicit opt-in", async () => {
    const recipient = await generateVaultRecipient();
    const hybrid = await encryptVaultSecret({ value: "x" }, recipient, "hybrid");
    expect(hybrid.layer).toBe("hybrid");
    await expect(decryptVaultSecret(hybrid, recipient)).resolves.toEqual({ value: "x" });
    await expect(encryptVaultSecret({ value: "x" }, recipient, "classical"))
      .rejects.toThrow(/explicit opt-in/);
    const classical = await encryptVaultSecret({ value: "x" }, recipient, "classical", { allowClassicalExplicit: true });
    expect(classical.layer).toBe("classical");
    await expect(decryptVaultSecret(classical, recipient)).resolves.toEqual({ value: "x" });
  });

  it("negotiation never silently downgrades", async () => {
    const recipient = await generateVaultRecipient();
    expect(negotiateVaultAlg(recipient)).toBe("pqc");
    expect(negotiateVaultAlg(recipient, { allowHybrid: true })).toBe("hybrid");
    expect(negotiateVaultAlg({ x25519_public_key: recipient.x25519_public_key })).toBeNull();
    expect(negotiateVaultAlg({ x25519_public_key: recipient.x25519_public_key }, { allowClassicalExplicit: true })).toBe("classical");
  });

  it("rewrap migrates DEK to an agent recipient without touching ciphertext", async () => {
    const owner = await generateVaultRecipient();
    const agent = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "agent-key" }, owner);
    const rewrapped = await rewrapVaultEnvelope(envelope, owner, agent, "pqc");
    expect(rewrapped.ciphertext).toBe(envelope.ciphertext);
    expect(rewrapped.wrapped_dek).not.toBe(envelope.wrapped_dek);
    await expect(decryptVaultSecret(rewrapped, agent)).resolves.toEqual({ value: "agent-key" });
    await expect(decryptVaultSecret(rewrapped, owner)).rejects.toThrow();
  });

  it("tampered envelope fails closed", async () => {
    const recipient = await generateVaultRecipient();
    const envelope = await encryptVaultSecret({ value: "x" }, recipient);
    const bad = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + "AAAA" };
    await expect(decryptVaultSecret(bad, recipient)).rejects.toThrow();
  });
});

describe("secret vault server gate", () => {
  it("rejects alg/policy mismatch and plaintext fields", async () => {
    const recipient = await generateVaultRecipient();
    const classical = await encryptVaultSecret({ value: "x" }, recipient, "classical", { allowClassicalExplicit: true });
    expect(() => validateVaultEnvelope(classical, "pqc")).toThrow(/silent downgrade/);
    expect(() => validateVaultEnvelope({ ...classical, plaintext: "x" }, "classical")).toThrow(/must not contain/);
    expect(validateVaultEnvelope(classical, "classical").layer).toBe("classical");
  });

  it("quotes PQC by default and prices retention", () => {
    expect(quoteSecretVault({}).layer).toBe("pqc");
    // Size x retention: 6 record + 2 per started 4K chars per 30 days.
    expect(secretVaultCredits(30, 2048)).toBe(8);
    expect(secretVaultCredits(90, 2048)).toBe(12);
    expect(secretVaultCredits(365, 2048)).toBe(32);
    expect(secretVaultCredits(30, 16384)).toBe(14);
    expect(secretVaultCredits(30, 65536)).toBe(38);
    expect(secretVaultCredits(365, 65536)).toBe(422);
    expect(() => quoteSecretVault({ policy: "classical" })).toThrow(/explicit/);
  });

  it("vault page badges the actual layer and defaults to PQC", () => {
    const page = secretVaultPage("https://ownerz.naiamstudio.com");
    expect(page).toContain("PQC · ML-KEM-768 (default)");
    expect(page).toContain("Classical · X25519 (explicit opt-in)");
    expect(page).toContain("/assets/secret-vault.js");
    expect(page).toContain("No seeds, no wallet private keys");
  });
});
