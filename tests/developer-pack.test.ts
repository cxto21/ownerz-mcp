import { describe, expect, it } from "vitest";
import { TOOLS, erc8257Manifest, findTool, quoteCredits, searchTools } from "../src/catalog";
import { webCatalog } from "../src/app-catalog";
import { seoTools } from "../src/seo-landings";
import { runDeterministicTool } from "../src/tools/registry";
import {
  developerPackTools,
  executeCronExplain,
  executeCsvJsonConvert,
  executeJwtDecode,
  executeRegexTest,
  executeTextDiff,
  executeUrlSafetyCheck,
  regexSafetyError,
} from "../src/tools/developer-pack";

const IDS = ["jwt_decode", "regex_test", "text_diff", "cron_explain", "csv_json_convert", "url_safety_check"];
type Result = Record<string, any>;

describe("developer pack wiring", () => {
  it("registers six free hosted tools in catalog, web popup, SEO, and discovery", () => {
    expect(developerPackTools.map((tool) => tool.manifest.id)).toEqual(IDS);
    for (const id of IDS) {
      const tool = findTool(id)!;
      expect(tool, id).toBeTruthy();
      expect(tool.baseCredits).toBe(0);
      expect(tool.variableCredits).toBe(0);
      expect(tool.marginal_cost).toBe("none");
      expect(tool.networks).toEqual(["starknet-sepolia", "starknet-mainnet"]);
      expect(tool.privacyLevel).toBe("sandbox");
      const web = webCatalog().find((entry) => entry.id === id)!;
      expect(web.params.length, id).toBeGreaterThan(0);
      // The popup generic mapper sends every param only when none is
      // named "text"; the developer pack relies on that.
      expect(web.params.some((param: any) => param.name === "text"), id).toBe(false);
      expect(seoTools().some((entry) => entry.id === id), id).toBe(true);
      const manifest = erc8257Manifest(tool, "https://ownerz.naiamstudio.com") as any;
      expect(manifest.inputs.required.length, id).toBeGreaterThan(0);
      expect(manifest.inputs.required).not.toContain("text");
    }
    expect(searchTools("jwt").map((tool) => tool.id)).toContain("jwt_decode");
    expect(searchTools("cron schedule").map((tool) => tool.id)).toContain("cron_explain");
    expect(TOOLS.filter((tool) => IDS.includes(tool.id))).toHaveLength(6);
  });

  it("quotes zero credits and rejects oversize input at quote time", () => {
    expect(quoteCredits(findTool("regex_test")!, { pattern: "a+", sample: "aaa" })).toBe(0);
    expect(() => quoteCredits(findTool("regex_test")!, { pattern: "a".repeat(513), sample: "x" }))
      .toThrow(/exceeds 512/);
    expect(() => quoteCredits(findTool("url_safety_check")!, { url: `https://e.example/${"a".repeat(2_048)}` }))
      .toThrow(/exceeds/);
    expect(() => quoteCredits(findTool("cron_explain")!, { expression: "* * * * *", count: 21 }))
      .toThrow(/count/);
  });

  it("executes through the deterministic registry and rejects unknown fields", async () => {
    const result = await runDeterministicTool("regex_test", { pattern: "\\d+", sample: "a12 b3" }) as Result;
    expect(result.match_count).toBe(2);
    // jwt_decode has no secret field by design; sending one is rejected
    // by the structural allowlist before execution.
    await expect(runDeterministicTool("jwt_decode", { token: "a.b.c", secret: "hunter2" }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(runDeterministicTool("url_safety_check", { url: "https://example.com", fetch: true }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

function b64url(value: unknown): string {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return Buffer.from(raw, "utf8").toString("base64url");
}
function makeJwt(header: unknown, payload: unknown, signature = "c2ln"): string {
  return `${b64url(header)}.${b64url(payload)}.${signature}`;
}

describe("jwt_decode", () => {
  it("decodes claims, reports expiry, and never claims verification or echoes the signature", async () => {
    const token = makeJwt(
      { alg: "HS256", typ: "JWT", kid: "key-1" },
      { iss: "https://issuer.example", sub: "user-1", aud: ["api"], iat: 1_700_000_000, exp: 1_700_003_600 },
      "c2lnbmF0dXJlLXZhbHVl",
    );
    const result = await executeJwtDecode({ token: `Bearer ${token}`, now_seconds: 1_700_007_200 }) as Result;
    expect(result.valid_structure).toBe(true);
    expect(result.signature_verified).toBe(false);
    expect(result.payload.sub).toBe("user-1");
    expect(result.claims_summary.expired).toBe(true);
    expect(result.claims_summary.exp).toBe(new Date(1_700_003_600_000).toISOString());
    expect(result.signature).toEqual({ present: true, bytes: 15 });
    expect(JSON.stringify(result)).not.toContain("c2lnbmF0dXJlLXZhbHVl");
  });

  it("flags alg none, key-URL headers, duplicate keys, and missing exp", async () => {
    const none = await executeJwtDecode({ token: makeJwt({ alg: "none" }, { sub: "x" }, "") }) as Result;
    expect(none.valid_structure).toBe(false);
    expect(none.issues.map((issue: any) => issue.code)).toContain("alg_none");
    expect(none.issues.map((issue: any) => issue.code)).toContain("exp_missing");

    const jku = await executeJwtDecode({
      token: makeJwt({ alg: "RS256", jku: "https://evil.example/keys.json" }, { exp: 4_000_000_000 }),
    }) as Result;
    expect(jku.issues.map((issue: any) => issue.code)).toContain("header_jku_url");

    const dup = await executeJwtDecode({
      token: `${b64url('{"alg":"HS256","alg":"none"}')}.${b64url({ exp: 4_000_000_000 })}.c2ln`,
    }) as Result;
    expect(dup.issues.map((issue: any) => issue.code)).toContain("duplicate_key");
  });

  it("rejects garbage structure without throwing, and bounds hostile input", async () => {
    for (const token of ["not-a-jwt", "a.b", "!!!.@@@.###", `${b64url([1, 2])}.${b64url({})}.x`]) {
      const result = await executeJwtDecode({ token }) as Result;
      expect(result.valid_structure).toBe(false);
      expect(result.signature_verified).toBe(false);
    }
    await expect(executeJwtDecode({ token: "a".repeat(8_193) }))
      .rejects.toMatchObject({ code: "input_too_large" });
    await expect(executeJwtDecode({ token: 12345 })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(executeJwtDecode({})).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("regex_test", () => {
  it("matches with groups, named groups, flags, and zero-length safety", async () => {
    const result = await executeRegexTest({
      pattern: "(?<user>\\w+)@(\\w+)\\.com", sample: "mail ada@example.com or bob@test.com", flags: "i",
    }) as Result;
    expect(result.valid).toBe(true);
    expect(result.match_count).toBe(2);
    expect(result.matches[0].named_groups.user).toBe("ada");
    expect(result.matches[0].groups).toEqual(["ada", "example"]);
    const empty = await executeRegexTest({ pattern: "a*", sample: "bbb" }) as Result;
    expect(empty.match_count).toBe(4);
    const capped = await executeRegexTest({ pattern: "a", sample: "a".repeat(5_000) }) as Result;
    expect(capped.match_count).toBe(100);
    expect(capped.truncated).toBe(true);
  });

  it("rejects catastrophic-backtracking shapes before execution", async () => {
    const evil = [
      "(a+)+$", "(a|aa)+$", "(a|a?)+$", ".*.*b", "\\d+\\d+", "([a-zA-Z]+)*$",
      "(a)\\1", "(?<=a)b", "a{100000}", "(|a)+", "(a?)*", "x+x+y", "(foo|foobar)+$",
    ];
    for (const pattern of evil) {
      expect(regexSafetyError(pattern), pattern).toBeTruthy();
      const result = await executeRegexTest({ pattern, sample: `${"a".repeat(40)}!` }) as Result;
      expect(result.valid, pattern).toBe(false);
      expect(result.safe, pattern).toBe(false);
    }
  });

  it("allows ordinary patterns and bounds pattern, sample, and flags", async () => {
    for (const pattern of ["^\\d{4}-\\d{2}-\\d{2}$", "(foo|bar)+", "[a-z]+@[a-z]+\\.[a-z]{2,}", "colou?r", "\\b\\w+\\b"]) {
      expect(regexSafetyError(pattern), pattern).toBeNull();
    }
    const invalid = await executeRegexTest({ pattern: "(", sample: "x" }) as Result;
    expect(invalid.valid).toBe(false);
    await expect(executeRegexTest({ pattern: "a".repeat(513), sample: "x" }))
      .rejects.toMatchObject({ code: "input_too_large" });
    await expect(executeRegexTest({ pattern: "a", sample: "x".repeat(5_001) }))
      .rejects.toMatchObject({ code: "input_too_large" });
    await expect(executeRegexTest({ pattern: "a", sample: "x", flags: "gy" }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("text_diff", () => {
  it("produces counts and a unified diff", async () => {
    const result = await executeTextDiff({
      before: "one\ntwo\nthree\nfour", after: "one\nTWO\nthree\nfour\nfive",
    }) as Result;
    expect(result.identical).toBe(false);
    expect(result.added_lines).toBe(2);
    expect(result.removed_lines).toBe(1);
    expect(result.unchanged_lines).toBe(3);
    expect(result.unified_diff).toContain("-two");
    expect(result.unified_diff).toContain("+TWO");
    expect(result.unified_diff).toContain("@@ -1,4 +1,5 @@");
    const same = await executeTextDiff({ before: "a\nb", after: "a\nb" }) as Result;
    expect(same.identical).toBe(true);
    expect(same.unified_diff).toBe("");
    const created = await executeTextDiff({ before: "", after: "new" }) as Result;
    expect(created.added_lines).toBe(1);
  });

  it("falls back coarsely on huge changed middles and bounds input", async () => {
    const before = Array.from({ length: 600 }, (_, i) => `before ${i} ${"x".repeat(20)}`).join("\n");
    const after = Array.from({ length: 600 }, (_, i) => `after ${i} ${"y".repeat(20)}`).join("\n");
    const result = await executeTextDiff({ before, after }) as Result;
    expect(result.algorithm).toBe("coarse_fallback");
    expect(result.added_lines).toBe(600);
    expect(result.truncated).toBe(true);
    await expect(executeTextDiff({ before: "x".repeat(20_001), after: "" }))
      .rejects.toMatchObject({ code: "input_too_large" });
    await expect(executeTextDiff({ before: Array(1_001).fill("x").join("\n"), after: "" }))
      .rejects.toMatchObject({ code: "input_too_large" });
  });
});

describe("cron_explain", () => {
  it("explains and computes next runs in UTC and a named timezone", async () => {
    const utc = await executeCronExplain({
      expression: "30 9 * * MON-FRI", from: "2026-12-23T00:00:00Z", count: 3,
    }) as Result;
    expect(utc.valid).toBe(true);
    expect(utc.summary).toContain("09:30");
    expect(utc.next_runs).toEqual([
      "2026-12-23T09:30:00.000Z", "2026-12-24T09:30:00.000Z", "2026-12-25T09:30:00.000Z",
    ]);
    const ba = await executeCronExplain({
      expression: "0 9 * * *", from: "2026-12-23T00:00:00Z", timezone: "America/Argentina/Buenos_Aires", count: 1,
    }) as Result;
    expect(ba.next_runs).toEqual(["2026-12-23T12:00:00.000Z"]);
    const alias = await executeCronExplain({ expression: "@daily", from: "2026-12-23T00:00:00Z", count: 1 }) as Result;
    expect(alias.next_runs).toEqual(["2026-12-24T00:00:00.000Z"]);
  });

  it("applies dom/dow OR semantics, leap years, and DST gaps", async () => {
    const either = await executeCronExplain({
      expression: "0 0 1 * MON", from: "2026-12-23T00:00:00Z", count: 2,
    }) as Result;
    expect(either.next_runs).toEqual(["2026-12-28T00:00:00.000Z", "2027-01-01T00:00:00.000Z"]);
    const leap = await executeCronExplain({
      expression: "0 0 29 2 *", from: "2025-01-01T00:00:00Z", count: 1,
    }) as Result;
    expect(leap.next_runs).toEqual(["2028-02-29T00:00:00.000Z"]);
    const impossible = await executeCronExplain({
      expression: "0 0 30 2 *", from: "2026-01-01T00:00:00Z", count: 5,
    }) as Result;
    expect(impossible.valid).toBe(true);
    expect(impossible.next_runs).toEqual([]);
    // 2026-03-08 02:30 does not exist in New York (spring forward).
    const dst = await executeCronExplain({
      expression: "30 2 * * *", from: "2026-03-07T00:00:00Z", timezone: "America/New_York", count: 2,
    }) as Result;
    expect(dst.next_runs).toEqual(["2026-03-07T07:30:00.000Z", "2026-03-09T06:30:00.000Z"]);
  });

  it("rejects malformed and unsupported expressions with clear errors", async () => {
    for (const expression of ["61 * * * *", "* * * *", "*/0 * * * *", "0 0 L * *", "0 0 * * 5#3", "@reboot", "0 0 5-1 * *"]) {
      const result = await executeCronExplain({ expression }) as Result;
      expect(result.valid, expression).toBe(false);
      expect(result.error, expression).toBeTruthy();
    }
    await expect(executeCronExplain({ expression: "* * * * *", timezone: "Mars/Olympus" }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(executeCronExplain({ expression: "* * * * *", count: 0 }))
      .rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("csv_json_convert", () => {
  it("converts CSV with quoting, duplicate headers, and optional inference", async () => {
    const result = await executeCsvJsonConvert({
      data: 'name,note,age,age\nAda,"hi, there",36,007\nBob,"line1\nline2",41,008',
      infer_types: true,
    }) as Result;
    const rows = JSON.parse(result.result);
    expect(result.rows).toBe(2);
    expect(rows[0]).toEqual({ name: "Ada", note: "hi, there", age: 36, age_2: "007" });
    expect(rows[1].note).toBe("line1\nline2");
    expect(result.warnings.join(" ")).toMatch(/Duplicate header/);
    const arrays = await executeCsvJsonConvert({ data: "1;2\n3;4", delimiter: "semicolon", header: false }) as Result;
    expect(JSON.parse(arrays.result)).toEqual([["1", "2"], ["3", "4"]]);
  });

  it("converts JSON to CSV with key union, nesting, and formula warnings", async () => {
    const result = await executeCsvJsonConvert({
      direction: "json_to_csv",
      data: JSON.stringify([{ name: "Ada", tags: ["a", "b"] }, { name: "=2+2", extra: true }]),
    }) as Result;
    expect(result.columns).toEqual(["name", "tags", "extra"]);
    expect(result.result).toContain('Ada,"[""a"",""b""]",');
    expect(result.warnings.join(" ")).toMatch(/spreadsheet formulas/);
  });

  it("bounds hostile CSV/JSON and does not pollute prototypes", async () => {
    const proto = await executeCsvJsonConvert({ data: "__proto__,x\npolluted,1" }) as Result;
    expect(proto.result).toContain("__proto__");
    expect(({} as any).polluted).toBeUndefined();
    await expect(executeCsvJsonConvert({ data: 'a,b\n"unterminated,2' }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(executeCsvJsonConvert({ data: "a,b\n1" }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(executeCsvJsonConvert({ direction: "json_to_csv", data: "[1,2,3]" }))
      .rejects.toMatchObject({ code: "invalid_input" });
    await expect(executeCsvJsonConvert({ data: `a\n${"x\n".repeat(5_001)}` }))
      .rejects.toMatchObject({ code: "input_too_large" });
    await expect(executeCsvJsonConvert({ data: "x".repeat(50_001) }))
      .rejects.toMatchObject({ code: "input_too_large" });
  });
});

describe("url_safety_check", () => {
  it("passes an ordinary https URL and never fetches", async () => {
    const result = await executeUrlSafetyCheck({ url: "https://example.com/docs?page=2" }) as Result;
    expect(result.valid).toBe(true);
    expect(result.verdict).toBe("likely_safe");
    expect(result.fetched).toBe(false);
    expect(result.host).toBe("example.com");
  });

  it("flags phishing and SSRF shapes, redacting secrets", async () => {
    const cases: Array<[string, string]> = [
      ["javascript:alert(1)", "dangerous_scheme"],
      ["data:text/html;base64,PHNjcmlwdD4=", "dangerous_scheme"],
      ["https://paypal.com@evil.example/login", "embedded_credentials"],
      ["http://127.0.0.1:2375/v1.24/containers", "non_public_ip_host"],
      ["http://0x7f000001/admin", "ip_obfuscation"],
      ["http://2130706433/admin", "ip_obfuscation"],
      ["https://[::1]/", "non_public_ip_host"],
      ["https://[::ffff:127.0.0.1]/", "non_public_ip_host"],
      ["https://paypal.secure-login.example.com/", "brand_in_subdomain"],
      ["https://xn--paypl-7na.example/", "punycode_host"],
      ["https://bit.ly/3abc", "url_shortener"],
      ["http://169.254.169.254/latest/meta-data/", "non_public_ip_host"],
      ["https://service.internal/admin", "internal_hostname"],
    ];
    for (const [url, code] of cases) {
      const result = await executeUrlSafetyCheck({ url }) as Result;
      expect(result.findings.map((finding: any) => finding.code), url).toContain(code);
      expect(result.verdict, url).not.toBe("likely_safe");
      expect(result.fetched).toBe(false);
    }
    const secret = await executeUrlSafetyCheck({
      url: "https://user:hunter2@example.com/cb?token=supersecretvalue&page=1",
    }) as Result;
    expect(secret.normalized_url).not.toContain("hunter2");
    expect(secret.normalized_url).not.toContain("supersecretvalue");
    expect(JSON.stringify(secret)).not.toContain("supersecretvalue");
  });

  it("bounds input and reports unparseable URLs", async () => {
    const bad = await executeUrlSafetyCheck({ url: "https://exa mple.com" }) as Result;
    expect(bad.verdict).not.toBe("likely_safe");
    await expect(executeUrlSafetyCheck({ url: `https://example.com/${"a".repeat(2_048)}` }))
      .rejects.toMatchObject({ code: "input_too_large" });
    await expect(executeUrlSafetyCheck({ url: "" })).rejects.toMatchObject({ code: "invalid_input" });
  });
});
