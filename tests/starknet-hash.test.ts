import { hash, typedData } from "starknet";
import { describe, expect, it } from "vitest";
import {
  computePoseidonHashOnElements,
  getMessageHash,
  getSelectorFromName,
} from "../src/starknet-hash";

// The Worker bundle must not import starknet.js for three hash helpers
// (~257 KiB minified; it pushed the deploy payload over the gateway
// limit). These vectors pin byte-for-byte equivalence with starknet.js
// so the slim implementation can never silently drift.
describe("starknet-hash equivalence with starknet.js", () => {
  it("selectors match", () => {
    for (const name of [
      "helper", "get_fee_amount", "get_data_median", "PaymentReceived",
      "PrivatePaymentReceived", "BadgeClaimed", "isValidSignature",
      "get_payment", "transfer", "approve",
    ]) {
      expect(getSelectorFromName(name)).toBe(hash.getSelectorFromName(name));
    }
  });

  it("poseidon hash-on-elements matches, including badge/intent shapes", () => {
    const cases: (string | number)[][] = [
      [],
      ["0x1"],
      ["0x1", "0x2", 3],
      ["0x4f574e45525a5f494e54454e545f5633", "0x123", "0x456", "0x789", "0xf4240"],
      ["0x0", "0x0", 0, 0, "0x0"],
      // Full 256-bit hashes above the field prime reduce mod prime,
      // exactly as starknet.js Poseidon does (badge terms).
      ["0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff", "0x1"],
    ];
    for (const elements of cases) {
      expect(computePoseidonHashOnElements(elements)).toBe(
        hash.computePoseidonHashOnElements(elements as never),
      );
    }
  });

  it("SNIP-12 revision-1 challenge message hash matches", () => {
    const challenge = {
      types: {
        StarknetDomain: [
          { name: "name", type: "shortstring" },
          { name: "version", type: "shortstring" },
          { name: "chainId", type: "shortstring" },
          { name: "revision", type: "shortstring" },
        ],
        OwnerzChallenge: [
          { name: "purpose", type: "shortstring" },
          { name: "network", type: "shortstring" },
          { name: "nonce", type: "felt" },
          { name: "expires", type: "felt" },
        ],
      },
      primaryType: "OwnerzChallenge",
      domain: { name: "Ownerz", version: "1", chainId: "SN_MAIN", revision: "1" },
      message: {
        purpose: "mcp_key",
        network: "starknet-mainnet",
        nonce: "0x1234567890abcdef",
        expires: 1797978000,
      },
    };
    const account = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd";
    expect(getMessageHash(challenge, account)).toBe(
      typedData.getMessageHash(challenge as never, account),
    );
  });

  it("fails closed on out-of-bounds input", () => {
    expect(() => getSelectorFromName("")).toThrow();
    expect(() => computePoseidonHashOnElements(["this string is far too long to be a felt"])).toThrow();
    expect(() => computePoseidonHashOnElements(Array(65).fill("0x1"))).toThrow();
  });
});
