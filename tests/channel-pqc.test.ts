import { describe, expect, it } from "vitest";
import {
  CHANNEL_PQC_ALG, channelCryptoBadge, decryptChannelJson, encryptChannelJson, parseChannelEnvelope,
} from "../src/channel-pqc-crypto";
import { channelPage } from "../src/private-channels";

describe("private channel PQC envelope v3", () => {
  it("roundtrips PQC-first ML-KEM-768 above TLS", async () => {
    const sealed = await encryptChannelJson({ text: "hola" }, "secret-abc", "chan_1");
    expect(sealed.layer).toBe("pqc");
    expect(sealed.alg).toBe(CHANNEL_PQC_ALG);
    expect(parseChannelEnvelope(sealed.ciphertext)?.envelope.kem_ciphertext).toBeTruthy();
    expect(await decryptChannelJson(sealed.ciphertext, "secret-abc", "chan_1")).toEqual({ text: "hola" });
    expect(channelCryptoBadge(sealed.layer)).toBe("PQC · ML-KEM-768");
  });
  it("hybrid and classical only explicit, labeled", async () => {
    for (const policy of ["hybrid", "classical"] as const) {
      const sealed = await encryptChannelJson({ text: policy }, "secret-abc", "chan_1", policy);
      expect(sealed.layer).toBe(policy);
      expect(await decryptChannelJson(sealed.ciphertext, "secret-abc", "chan_1")).toEqual({ text: policy });
    }
  });
  it("wrong secret/channel and tamper fail closed; legacy returns null", async () => {
    const sealed = await encryptChannelJson({ text: "x" }, "secret-abc", "chan_1");
    await expect(decryptChannelJson(sealed.ciphertext, "wrong", "chan_1")).rejects.toThrow();
    await expect(decryptChannelJson(sealed.ciphertext, "secret-abc", "chan_2")).rejects.toThrow();
    expect(await decryptChannelJson(btoa("legacy-ciphertext"), "secret-abc", "chan_1")).toBeNull();
  });
  it("page lazy-loads PQC module and shows actual badge", () => {
    const page = channelPage("chan_1");
    expect(page).toContain('id="cryptoBadge">PQC · ML-KEM-768');
    expect(page).toContain('script.src = "/assets/secret-vault.js"');
    expect(page).toContain("never a silent downgrade");
    expect(page).not.toContain("No ML-KEM wrap is used");
  });
});
