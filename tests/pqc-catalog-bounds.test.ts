import { describe, expect, it } from "vitest";
import {
  CATALOG_MANIFEST_MAX_SCHEMA_ENTRIES,
  erc8257Manifest,
  findTool,
  type ToolManifest,
} from "../src/catalog";
import { agentPromptHtml, agentPromptJs } from "../src/agent-prompt";
import {
  assertNfcJson,
  buildErc8257Manifest,
  buildX402Challenge,
  canonicalizeJson,
  createStrk20TopupIntent,
  DISTRIBUTION_JSON_MAX_DEPTH,
  DISTRIBUTION_JSON_MAX_NODES,
  DISTRIBUTION_JSON_MAX_STRING_CHARS,
  DISTRIBUTION_KECCAK_MAX_BYTES,
  DISTRIBUTION_MAX_STRK20_INTENTS,
  keccak256Hex,
  normalizeEvmAddress,
  reconcileStrk20Note,
  transitionStrk20Topup,
  verifyErc8257ManifestPreviewHash,
  verifyX402Payload,
  type JsonValue,
} from "../src/distribution";
import {
  MEDIA_DURATION_MAX_BYTES,
  mediaDurationSeconds,
} from "../src/media-duration";
import { evaluateFraming, validatePreviewUrl } from "../src/responsive";
import {
  pageTitle,
  SITE_HEAD_MAX_DESCRIPTION_CHARS,
  SITE_HEAD_MAX_PAGE_CHARS,
  siteHeadHtml,
  webManifest,
} from "../src/site-meta";

// PQC best-practices slice: catalog / tools / agent-prompt bounds.
// Every surface that can grow is capped and fails closed; valid inputs
// keep their existing shape and values.

const tool = (): ToolManifest => ({ ...findTool("redact_pii")! });
const payTo = "0x1111111111111111111111111111111111111111";
const creator = "0xabcdef0123456789abcdef0123456789abcdef01";

const nested = (depth: number): JsonValue => {
  let value: JsonValue = 0;
  for (let i = 0; i < depth; i += 1) value = [value];
  return value;
};

describe("catalog ERC-8257 manifest bounds", () => {
  it("builds the unchanged manifest for a valid tool and origin", () => {
    const manifest = erc8257Manifest(tool(), "https://ownerz.example.com");
    expect(manifest.endpoint).toBe("https://ownerz.example.com/api/tools/redact_pii");
    expect(manifest["io.ownerz.mcpEndpoint"]).toBe("https://ownerz.example.com/mcp");
    expect(manifest.name).toContain("Ownerz ");
  });

  it("rejects oversized or malformed origins, ids, and fields", () => {
    expect(() => erc8257Manifest(tool(), `https://example.com/${"a".repeat(2_048)}`)).toThrow(/origin/);
    expect(() => erc8257Manifest(tool(), "javascript:alert(1)")).toThrow(/origin/);
    expect(() => erc8257Manifest(tool(), "https://user:pass@example.com")).toThrow(/origin/);
    expect(() => erc8257Manifest({ ...tool(), id: "Bad Id!" }, "https://example.com")).toThrow(/id/);
    expect(() => erc8257Manifest({ ...tool(), title: "x".repeat(257) }, "https://example.com")).toThrow(/title/);
    expect(() => erc8257Manifest({ ...tool(), description: "x".repeat(2_049) }, "https://example.com")).toThrow(/description/);
    expect(() => erc8257Manifest({ ...tool(), baseCredits: Number.NaN }, "https://example.com")).toThrow(/baseCredits/);
    expect(() => erc8257Manifest({ ...tool(), variableCredits: -1 }, "https://example.com")).toThrow(/variableCredits/);
  });

  it("caps schema entry count, field names, and field descriptions", () => {
    const many = Object.fromEntries(
      Array.from({ length: CATALOG_MANIFEST_MAX_SCHEMA_ENTRIES + 1 }, (_, i) => [`field_${i}`, "x"]),
    );
    expect(() => erc8257Manifest({ ...tool(), input: many }, "https://example.com")).toThrow(/entries/);
    expect(() => erc8257Manifest({ ...tool(), input: { "bad key": "x" } }, "https://example.com")).toThrow(/field name/);
    expect(() => erc8257Manifest({ ...tool(), output: { text: "x".repeat(2_049) } }, "https://example.com")).toThrow(/output\.text/);
  });
});

describe("distribution JSON bounds", () => {
  it("canonicalizes ordinary values exactly as before", () => {
    expect(canonicalizeJson({ b: -0, a: "Cafe\u0301" })).toBe('{"a":"Café","b":0}');
    expect(canonicalizeJson(nested(DISTRIBUTION_JSON_MAX_DEPTH))).toContain("0");
  });

  it("rejects deep, wide, string-heavy, and cyclic JSON without crashing", () => {
    expect(() => canonicalizeJson(nested(DISTRIBUTION_JSON_MAX_DEPTH + 5))).toThrow(/depth/);
    expect(() => assertNfcJson(nested(10_000))).toThrow(/depth/);
    const wide = Array.from({ length: DISTRIBUTION_JSON_MAX_NODES + 1 }, () => 0);
    expect(() => canonicalizeJson(wide)).toThrow(/node count/);
    expect(() => canonicalizeJson("a".repeat(DISTRIBUTION_JSON_MAX_STRING_CHARS + 1))).toThrow(/string length/);
    expect(() => canonicalizeJson({ ["k".repeat(DISTRIBUTION_JSON_MAX_STRING_CHARS)]: "v" })).toThrow(/string length/);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => canonicalizeJson(cyclic as JsonValue)).toThrow(/depth/);
  });

  it("rejects non-JSON runtime values instead of serializing them as objects", () => {
    expect(() => canonicalizeJson(undefined as never)).toThrow(/JSON value/);
    expect(() => canonicalizeJson((() => 1) as never)).toThrow(/JSON value/);
    expect(() => assertNfcJson(Number.NaN as never)).toThrow(/finite/);
  });

  it("caps Keccak input before hashing and keeps known vectors", () => {
    expect(keccak256Hex("")).toBe(
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
    expect(() => keccak256Hex("a".repeat(DISTRIBUTION_KECCAK_MAX_BYTES + 1))).toThrow(/cap/);
    expect(() => keccak256Hex(new Uint8Array(DISTRIBUTION_KECCAK_MAX_BYTES + 1))).toThrow(/cap/);
  });

  it("verify manifest hash fails closed on an oversized served manifest", () => {
    const build = buildErc8257Manifest(tool(), { origin: "https://ownerz.example.com" });
    expect(verifyErc8257ManifestPreviewHash(build.manifest)).toBe(true);
    const bloated = { ...build.manifest, extra: nested(100) } as JsonValue;
    expect(verifyErc8257ManifestPreviewHash(bloated)).toBe(false);
  });

  it("bounds addresses and manifest config before parsing", () => {
    expect(normalizeEvmAddress(creator)).toBe(creator);
    expect(() => normalizeEvmAddress(`0x${"a".repeat(1_000)}`)).toThrow(/EVM address/);
    expect(() => buildErc8257Manifest(tool(), {
      origin: `https://example.com/${"a".repeat(3_000)}`,
    })).toThrow(/origin/);
    expect(() => buildErc8257Manifest(tool(), {
      origin: "https://ownerz.example.com",
      version: "x".repeat(65),
    })).toThrow(/version/);
    expect(() => buildErc8257Manifest(
      { ...tool(), description: "x".repeat(2_049) },
      { origin: "https://ownerz.example.com" },
    )).toThrow(/description/);
    expect(() => buildErc8257Manifest(tool(), {
      origin: "https://ownerz.example.com",
      imageUrl: `https://example.com/${"a".repeat(5_000)}`,
    })).toThrow(/imageUrl/);
  });
});

describe("x402 bounds", () => {
  const challengeConfig = {
    enabled: true,
    network: "base-sepolia" as const,
    amountAtomic: "10000",
    payTo,
    resourceUrl: "https://ownerz.example.com/api/tools/redact_pii",
    description: "Redact personal data",
  };

  it("rejects unknown networks, oversized descriptions, and bad media types", () => {
    expect(() => buildX402Challenge({ ...challengeConfig, network: "solana" as never })).toThrow(/network/);
    expect(() => buildX402Challenge({ ...challengeConfig, description: "x".repeat(1_025) })).toThrow(/description/);
    expect(() => buildX402Challenge({ ...challengeConfig, mimeType: "not a mime type" })).toThrow(/mimeType/);
    expect(buildX402Challenge(challengeConfig).accepts[0].amount).toBe("10000");
  });

  it("rejects tampered challenges, oversized payload fields, and bad clocks", async () => {
    const challenge = buildX402Challenge(challengeConfig);
    const payload = {
      x402Version: 2,
      accepted: challenge.accepts[0],
      payload: {
        signature: `0x${"11".repeat(65)}`,
        authorization: {
          from: creator,
          to: payTo,
          value: "10000",
          validAfter: "900",
          validBefore: "1200",
          nonce: `0x${"22".repeat(32)}`,
        },
      },
    };
    await expect(verifyX402Payload(challenge, payload, { nowSeconds: 1000 }))
      .resolves.toMatchObject({ status: "structurally_valid_not_settled" });

    const widened = {
      ...challenge,
      accepts: [{ ...challenge.accepts[0], maxTimeoutSeconds: 999_999 }],
    };
    await expect(verifyX402Payload(widened, payload, { nowSeconds: 1000 }))
      .rejects.toThrow(/out of range/);

    const hugeAccepted = {
      ...payload,
      accepted: { ...challenge.accepts[0], asset: `0x${"a".repeat(5_000)}` },
    };
    await expect(verifyX402Payload(challenge, hugeAccepted, { nowSeconds: 1000 }))
      .rejects.toThrow(/does not match/);

    const hugeSignature = {
      ...payload,
      payload: { ...payload.payload, signature: `0x${"11".repeat(5_000)}` },
    };
    await expect(verifyX402Payload(challenge, hugeSignature, { nowSeconds: 1000 }))
      .rejects.toThrow(/65-byte/);

    await expect(verifyX402Payload(challenge, payload, { nowSeconds: Number.NaN }))
      .rejects.toThrow(/timestamp/);
  });

  it("truncates facilitator rejection reasons", async () => {
    const challenge = buildX402Challenge(challengeConfig);
    const payload = {
      x402Version: 2,
      accepted: challenge.accepts[0],
      payload: {
        signature: `0x${"11".repeat(65)}`,
        authorization: {
          from: creator, to: payTo, value: "10000",
          validAfter: "900", validBefore: "1200", nonce: `0x${"22".repeat(32)}`,
        },
      },
    };
    await expect(verifyX402Payload(challenge, payload, {
      nowSeconds: 1000,
      facilitator: { verify: async () => ({ isValid: false, invalidReason: "x".repeat(5_000) }) },
    })).rejects.toThrow(/^x{512}$/);
  });
});

describe("STRK20 top-up bounds", () => {
  const intentInput = {
    id: "pay_1",
    accountId: "acct_test",
    credits: 1000,
    amountMicroUsdc: "10000001",
    tokenAddress: "0x512",
    checkoutContractAddress: "0xabc",
    orderCommitment: `0x${"aa".repeat(32)}`,
    nowSeconds: 1000,
  };

  it("rejects oversized ids, bad clocks, and malformed commitments", () => {
    expect(createStrk20TopupIntent(intentInput).status).toBe("awaiting_wallet");
    expect(() => createStrk20TopupIntent({ ...intentInput, id: "x".repeat(129) })).toThrow(/identifier/);
    expect(() => createStrk20TopupIntent({ ...intentInput, nowSeconds: Number.NaN })).toThrow(/timestamp/);
    expect(() => createStrk20TopupIntent({ ...intentInput, nowSeconds: -1 })).toThrow(/timestamp/);
    expect(() => createStrk20TopupIntent({ ...intentInput, orderCommitment: `0x${"aa".repeat(500)}` })).toThrow(/hash/);
  });

  it("transition patches cannot overwrite identity, amount, or status", () => {
    const intent = createStrk20TopupIntent(intentInput);
    const moved = transitionStrk20Topup(intent, "submitted", {
      txHash: "0x123abc",
      ...({ id: "pay_evil", amountMicroUsdc: "1", status: "credited" } as object),
    } as never);
    expect(moved.status).toBe("submitted");
    expect(moved.id).toBe("pay_1");
    expect(moved.amountMicroUsdc).toBe("10000001");
    expect(moved.txHash).toBe("0x123abc");
    expect(() => transitionStrk20Topup(intent, "bogus" as never)).toThrow(/status/);
    expect(() => transitionStrk20Topup(intent, "submitted", { txHash: "x".repeat(500) })).toThrow(/hash/);
  });

  it("reconciliation caps candidates and never degrades a bad commitment", () => {
    const intent = createStrk20TopupIntent(intentInput);
    const note = {
      tokenAddress: "0x512",
      checkoutContractAddress: "0xabc",
      amountMicroUsdc: "10000001",
      detectedAt: 1100,
      noteReferenceHash: `0x${"cc".repeat(32)}`,
    };
    expect(reconcileStrk20Note([intent], note).outcome).toBe("matched");
    expect(() => reconcileStrk20Note(
      Array.from({ length: DISTRIBUTION_MAX_STRK20_INTENTS + 1 }, () => intent),
      note,
    )).toThrow(/cap/);
    expect(() => reconcileStrk20Note([intent], { ...note, orderCommitment: "not-a-hash" }))
      .toThrow(/hash/);
    expect(() => reconcileStrk20Note([intent], { ...note, detectedAt: Number.NaN }))
      .toThrow(/timestamp/);
    expect(() => reconcileStrk20Note(
      [{ ...intent, id: "x".repeat(500) }],
      note,
    )).toThrow(/malformed/);
  });
});

describe("agent prompt bounds", () => {
  it("accepts the internal suffixes and rejects injection-shaped ones", () => {
    for (const suffix of ["home", "app", "developers", "t"]) {
      expect(agentPromptHtml(suffix)).toContain(`id="agent-access-${suffix}"`);
      expect(agentPromptJs(suffix)).toContain(`data-ownerz-key-panel="${suffix}"`);
    }
    for (const bad of ["", "Home", 'x" onload="alert(1)', "a b", "x".repeat(33), "-home", "home;alert(1)"]) {
      expect(() => agentPromptHtml(bad), bad).toThrow(/suffix/);
      expect(() => agentPromptJs(bad), bad).toThrow(/suffix/);
    }
  });

  it("generated script caps lists, fields, prompt, and response bodies", () => {
    const js = agentPromptJs("home");
    expect(js).toContain("rawKeys.slice(0, 100)");
    expect(js).toContain("result.data.grants.slice(0, 100)");
    expect(js).toContain("grant.scopes.slice(0, 16)");
    expect(js).toContain("prompt.length > 65536");
    expect(js).toContain("raw.length > 262144");
    expect(js).toContain("revealedKey.length > 512");
    // The generated script must stay syntactically valid.
    expect(() => new Function(js)).not.toThrow();
  });

  it("refuses to reveal an oversized key instead of truncating it", async () => {
    class FakeEl {
      hidden = false; textContent = ""; value = ""; disabled = false;
      dataset: Record<string, string> = {}; className = ""; style: Record<string, string> = {};
      children: unknown[] = []; handlers: Record<string, Function> = {};
      addEventListener(name: string, fn: Function) { this.handlers[name] = fn; }
      appendChild(child: unknown) { this.children.push(child); }
      setAttribute() {}
      focus() {}
      select() {}
      querySelector: ((sel: string) => unknown) | undefined;
    }
    const button = new FakeEl();
    const state = new FakeEl();
    const modal = new FakeEl(); modal.hidden = true;
    const value = new FakeEl();
    const scoped: Record<string, FakeEl> = {
      '[data-action="copy-prompt"]': button,
      "#agentKeyState-t": state,
      "[data-key-modal]": modal,
      "#agentKeyValue-t": value,
    };
    const root = new FakeEl();
    root.querySelector = (sel: string) => scoped[sel] ?? null;
    modal.querySelector = (sel: string) => scoped[sel] ?? null;
    const documentFake = {
      querySelector: (sel: string) => (sel.startsWith("[data-ownerz-key-panel") ? root : null),
      createElement: () => new FakeEl(),
      createTextNode: (text: string) => ({ text }),
      addEventListener: () => {},
      body: new FakeEl(),
    };
    const windowFake: Record<string, unknown> = {
      isSecureContext: true,
      addEventListener: () => {},
      dispatchEvent: () => true,
    };
    const fetchFake = async () => ({
      ok: true,
      json: async () => ({ authenticated: false }),
    });
    const run = new Function("document", "window", "navigator", "fetch", "location", "Event", agentPromptJs("t"));
    run(documentFake, windowFake, { clipboard: { writeText: async () => {} } }, fetchFake, { pathname: "/" }, class {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    const show = windowFake.ownerzShowApiKeyOnce as (key: string, message: string) => boolean;
    expect(show("x".repeat(513), "created")).toBe(false);
    expect(value.value).toBe("");
    expect(modal.hidden).toBe(true);
    expect(state.textContent).toContain("oversized");
    expect(show("ownerz_valid_key_value", "created")).toBe(true);
    expect(value.value).toBe("ownerz_valid_key_value");
  });
});

describe("site head bounds", () => {
  it("truncates page labels and descriptions to fixed caps", () => {
    const title = pageTitle("x".repeat(5_000));
    expect(title.length).toBeLessThanOrEqual(SITE_HEAD_MAX_PAGE_CHARS + 40);
    const head = siteHeadHtml({
      page: "Pricing",
      description: "y".repeat(5_000),
      origin: "https://ownerz.example.com",
      path: "/pricing",
    });
    expect(head).toContain(`content="${"y".repeat(SITE_HEAD_MAX_DESCRIPTION_CHARS)}"`);
    expect(head).not.toContain("y".repeat(SITE_HEAD_MAX_DESCRIPTION_CHARS + 1));
    expect(siteHeadHtml({ origin: "https://ownerz.example.com" })).toContain(
      'href="https://ownerz.example.com/"',
    );
  });

  it("falls back to relative URLs for overlong origins and paths", () => {
    const head = siteHeadHtml({
      origin: `https://example.com/${"a".repeat(3_000)}`,
      path: `/${"b".repeat(3_000)}`,
    });
    expect(head).toContain('href="/"');
    expect(head.length).toBeLessThan(4_096);
    const manifest = webManifest(`https://example.com/${"a".repeat(3_000)}`);
    expect(manifest.start_url).toBe("/app");
    expect(webManifest("https://ownerz.example.com").start_url).toBe(
      "https://ownerz.example.com/app",
    );
  });
});

describe("media duration and responsive bounds", () => {
  it("refuses oversized buffers and unknown formats", () => {
    expect(mediaDurationSeconds(new Uint8Array(MEDIA_DURATION_MAX_BYTES + 1), "mp3")).toBeNull();
    expect(mediaDurationSeconds(new Uint8Array(64), "avi" as never)).toBeNull();
    expect(mediaDurationSeconds("not bytes" as never, "mp3")).toBeNull();
  });

  it("rejects non-string and control-character preview URLs", () => {
    expect(validatePreviewUrl("https://example.com/path").ok).toBe(true);
    expect(validatePreviewUrl(42 as never).ok).toBe(false);
    expect(validatePreviewUrl("https://exa\tmple.com/").ok).toBe(false);
    expect(validatePreviewUrl(`https://example.com/${"a".repeat(2_048)}`).ok).toBe(false);
  });

  it("oversized framing policies report unknown with bounded output", () => {
    const hugeCsp = new Headers({
      "content-security-policy": `frame-ancestors ${"https://example.com ".repeat(1_000)}`,
    });
    const verdict = evaluateFraming(hugeCsp, "https://ownerz.example.com");
    expect(verdict.frameable).toBeNull();
    expect(verdict.reason.length).toBeLessThan(512);

    const manySources = new Headers({
      "content-security-policy": `frame-ancestors ${Array.from({ length: 200 }, (_, i) => `https://h${i}.example.com`).join(" ")}`,
    });
    expect(evaluateFraming(manySources, "https://ownerz.example.com").frameable).toBeNull();

    const deny = evaluateFraming(new Headers({ "x-frame-options": "DENY" }), "not a url");
    expect(deny.frameable).toBe(false);
    const allowed = evaluateFraming(
      new Headers({ "content-security-policy": "frame-ancestors https://ownerz.example.com" }),
      "not a url",
    );
    expect(allowed.frameable).toBeNull();
  });
});
