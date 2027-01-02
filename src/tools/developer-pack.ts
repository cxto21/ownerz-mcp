import { OwnerzError } from "../types";
import { freeManifest, makeFreeTool } from "./free-shared";
import { jsonBoundsError } from "./json-validate-repair";
import type { ToolManifest } from "./types";

// Developer pack: six free, deterministic, hosted utilities. They cost
// Ownerz no provider spend, so they are zero-credit like the other free
// tools and still flow through quote, daily caps, idempotency, encrypted
// results, and signed receipts in core. Every input and output is bounded
// before work starts. None of them fetches a URL, stores a secret, or
// executes caller code: jwt_decode takes no key material at all and never
// claims signature verification, and url_safety_check is a static,
// no-fetch analysis (no SSRF surface).

export const JWT_MAX_TOKEN_CHARS = 8_192;
export const REGEX_MAX_PATTERN_CHARS = 512;
export const REGEX_MAX_SAMPLE_CHARS = 5_000;
export const REGEX_MAX_MATCHES = 100;
export const DIFF_MAX_CHARS = 20_000;
export const DIFF_MAX_LINES = 1_000;
export const CRON_MAX_EXPRESSION_CHARS = 200;
export const CRON_MAX_COUNT = 20;
export const CSV_MAX_DATA_CHARS = 50_000;
export const CSV_MAX_ROWS = 5_000;
export const CSV_MAX_COLUMNS = 100;
export const CSV_MAX_CELLS = 50_000;
export const URL_MAX_CHARS = 2_048;

type Input = Record<string, unknown>;

function invalid(message: string): OwnerzError {
  return new OwnerzError("invalid_input", message);
}
function tooLarge(message: string): OwnerzError {
  return new OwnerzError("input_too_large", message, 413);
}

/** Strict string field: numbers/objects are never coerced into text. */
function reqString(
  input: Input,
  field: string,
  max: number,
  opts: { allowEmpty?: boolean } = {},
): string {
  const value = input[field];
  if (typeof value !== "string" || (!opts.allowEmpty && !value.trim())) {
    throw invalid(`${field} is required and must be a string`);
  }
  if (value.length > max) {
    throw tooLarge(`${field} exceeds ${max.toLocaleString("en-US")} characters`);
  }
  return value;
}

function optString(input: Input, field: string, max: number): string | undefined {
  const value = input[field];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw invalid(`${field} must be a string`);
  if (value.length > max) {
    throw tooLarge(`${field} exceeds ${max.toLocaleString("en-US")} characters`);
  }
  return value;
}

function optInt(
  input: Input,
  field: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const value = input[field];
  if (value === undefined || value === null || value === "") return fallback;
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^-?\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw invalid(`${field} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function optBool(input: Input, field: string, fallback: boolean): boolean {
  const value = input[field];
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw invalid(`${field} must be true or false`);
}

function optEnum<T extends string>(
  input: Input,
  field: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = optString(input, field, 64);
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase() as T;
  if (!allowed.includes(normalized)) {
    throw invalid(`${field} must be one of: ${allowed.join(", ")}`);
  }
  return normalized;
}

interface Finding {
  severity: "info" | "warning" | "high" | "critical";
  code: string;
  message: string;
}
const MAX_FINDINGS = 50;
function capFindings(findings: Finding[]): Finding[] {
  return findings.slice(0, MAX_FINDINGS);
}

// ---------------------------------------------------------------------------
// jwt_decode
// ---------------------------------------------------------------------------

export const jwtDecodeManifest: ToolManifest = freeManifest({
  id: "jwt_decode",
  family: "security",
  title: "Decode a JWT (structure check)",
  description:
    "Free JWT decoder and structure check: header, claims, expiry, and unsafe-header warnings. No secret or key is accepted and the signature is never verified, so treat the output as untrusted until your own verifier checks it. The token is sent to the hosted sandbox; do not paste a live production token you cannot rotate.",
  taskKeywords: ["jwt", "token", "decode", "claims", "expiry", "developer", "auth"],
  input: {
    token: `JWT to decode, maximum ${JWT_MAX_TOKEN_CHARS.toLocaleString("en-US")} characters; an optional Bearer prefix is stripped. No secret/key field exists by design`,
    now_seconds: "Optional: unix seconds to evaluate exp/nbf against (defaults to now)",
  },
  output: {
    valid_structure: "Boolean: three base64url segments with JSON-object header and payload",
    signature_verified: "Always false: no key material is accepted, so nothing is verified",
    header: "Decoded JOSE header object, or null",
    payload: "Decoded claims object, or null",
    claims_summary: "iss/sub/aud and iat/nbf/exp as ISO times plus expired/not-yet-valid state",
    signature: "Presence and byte length only; the signature value is never echoed",
    issues: "Bounded list of structure and safety findings",
  },
});

const KNOWN_JWT_ALGS = new Set([
  "HS256", "HS384", "HS512", "RS256", "RS384", "RS512", "PS256", "PS384",
  "PS512", "ES256", "ES384", "ES512", "ES256K", "EdDSA",
]);

function base64UrlBytes(segment: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(segment) || segment.length % 4 === 1) return null;
  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/")
    + "=".repeat((4 - (segment.length % 4)) % 4);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function decodeJsonSegment(segment: string): { value: unknown; raw: string } | null {
  const bytes = base64UrlBytes(segment);
  if (!bytes) return null;
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  try {
    return { value: JSON.parse(raw) as unknown, raw };
  } catch {
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Duplicate top-level JSON keys: verifiers disagree on which value wins. */
function duplicateTopLevelKeys(raw: string): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  let depth = 0;
  let i = 0;
  while (i < raw.length) {
    const char = raw[i];
    if (char === '"') {
      let j = i + 1;
      let key = "";
      while (j < raw.length && raw[j] !== '"') {
        if (raw[j] === "\\" && j + 1 < raw.length) {
          try {
            key += JSON.parse(`"${raw.slice(j, j + 2)}"`) as string;
          } catch {
            key += raw[j + 1];
          }
          j += 2;
        } else {
          key += raw[j];
          j += 1;
        }
      }
      // A string at depth 1 followed by ':' is a top-level key.
      let k = j + 1;
      while (k < raw.length && /\s/.test(raw[k])) k += 1;
      if (depth === 1 && raw[k] === ":") {
        if (seen.has(key) && !duplicates.includes(key)) duplicates.push(key);
        seen.add(key);
      }
      i = j + 1;
    } else {
      if (char === "{" || char === "[") depth += 1;
      else if (char === "}" || char === "]") depth -= 1;
      i += 1;
    }
  }
  return duplicates.slice(0, 20);
}

function numericDateClaim(
  payload: Record<string, unknown>,
  name: string,
  issues: Finding[],
): number | null {
  const value = payload[name];
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 253_402_300_799) {
    issues.push({
      severity: "warning",
      code: `claim_${name}_invalid`,
      message: `${name} is present but is not a valid NumericDate (unix seconds).`,
    });
    return null;
  }
  return value;
}

export async function executeJwtDecode(input: Input): Promise<unknown> {
  const rawToken = reqString(input, "token", JWT_MAX_TOKEN_CHARS);
  const nowSeconds = optInt(input, "now_seconds", 0, 4_102_444_800, Math.floor(Date.now() / 1000));
  const token = rawToken.trim().replace(/^Bearer\s+/i, "");
  const issues: Finding[] = [];
  const fail = (code: string, message: string) => ({
    valid_structure: false,
    signature_verified: false,
    verification: "not_verified_no_key_accepted",
    header: null,
    payload: null,
    claims_summary: null,
    signature: { present: false, bytes: 0 },
    issues: capFindings([...issues, { severity: "critical" as const, code, message }]),
  });

  if (/\s/.test(token)) return fail("whitespace_in_token", "Token contains whitespace inside the compact serialization.");
  const segments = token.split(".");
  if (segments.length !== 3) {
    return fail("segment_count", `A compact JWT has 3 dot-separated segments; this input has ${segments.length}.`);
  }
  const [headerSegment, payloadSegment, signatureSegment] = segments;
  const headerDecoded = decodeJsonSegment(headerSegment);
  if (!headerDecoded || !isPlainObject(headerDecoded.value)) {
    return fail("header_not_json_object", "Header segment is not base64url-encoded JSON object text.");
  }
  const payloadDecoded = decodeJsonSegment(payloadSegment);
  if (!payloadDecoded || !isPlainObject(payloadDecoded.value)) {
    return fail("payload_not_json_object", "Payload segment is not base64url-encoded JSON object text.");
  }
  const header = headerDecoded.value;
  const payload = payloadDecoded.value;
  for (const [label, decoded] of [["header", headerDecoded], ["payload", payloadDecoded]] as const) {
    const bounds = jsonBoundsError(decoded.value);
    if (bounds) {
      issues.push({ severity: "high", code: `${label}_too_complex`, message: `${label} exceeds bounded JSON limits (${bounds}).` });
    }
    for (const key of duplicateTopLevelKeys(decoded.raw)) {
      issues.push({
        severity: "high",
        code: "duplicate_key",
        message: `${label} repeats the key "${key.slice(0, 64)}"; different verifiers may read different values.`,
      });
    }
  }

  const signatureBytes = signatureSegment ? base64UrlBytes(signatureSegment) : new Uint8Array(0);
  if (signatureSegment && !signatureBytes) {
    issues.push({ severity: "critical", code: "signature_not_base64url", message: "Signature segment is not valid base64url." });
  }
  const alg = header.alg;
  if (typeof alg !== "string" || !alg) {
    issues.push({ severity: "critical", code: "alg_missing", message: "Header has no string alg value." });
  } else if (alg.toLowerCase() === "none") {
    issues.push({ severity: "critical", code: "alg_none", message: "alg is none: the token is unsigned and must never be trusted as authenticated." });
  } else if (!KNOWN_JWT_ALGS.has(alg)) {
    issues.push({ severity: "warning", code: "alg_unknown", message: `alg "${alg.slice(0, 32)}" is not a common JWS algorithm; confirm your verifier allowlists it explicitly.` });
  }
  if (alg !== "none" && signatureSegment === "") {
    issues.push({ severity: "critical", code: "signature_missing", message: "Signature segment is empty but alg is not none." });
  }
  if (header.typ !== undefined && String(header.typ).toUpperCase() !== "JWT") {
    issues.push({ severity: "info", code: "typ_unusual", message: `typ is "${String(header.typ).slice(0, 32)}", not JWT; check for token-type confusion.` });
  }
  for (const field of ["jku", "x5u"] as const) {
    if (header[field] !== undefined) {
      issues.push({
        severity: "high",
        code: `header_${field}_url`,
        message: `Header carries ${field} (a key URL). Verifiers must never fetch attacker-chosen key URLs; Ownerz did not fetch it.`,
      });
    }
  }
  if (header.kid !== undefined && typeof header.kid === "string"
    && /(\.\.|[/\\]|['";]|--)/.test(header.kid)) {
    issues.push({ severity: "warning", code: "kid_suspicious", message: "kid contains path or query metacharacters; treat it as an opaque id, never a path or SQL fragment." });
  }
  if (header.crit !== undefined) {
    issues.push({ severity: "warning", code: "crit_present", message: "crit header present: verifiers must understand and enforce every listed extension or reject." });
  }

  const exp = numericDateClaim(payload, "exp", issues);
  const nbf = numericDateClaim(payload, "nbf", issues);
  const iat = numericDateClaim(payload, "iat", issues);
  if (exp === null && payload.exp === undefined) {
    issues.push({ severity: "warning", code: "exp_missing", message: "No exp claim: this token does not expire on its own." });
  }
  if (exp !== null && iat !== null && exp - iat > 366 * 86_400) {
    issues.push({ severity: "warning", code: "lifetime_long", message: "Token lifetime (exp - iat) exceeds one year." });
  }
  if (iat !== null && iat > nowSeconds + 300) {
    issues.push({ severity: "warning", code: "iat_in_future", message: "iat is in the future beyond a 5-minute clock-skew allowance." });
  }
  const iso = (seconds: number | null) =>
    seconds === null ? null : new Date(seconds * 1000).toISOString();
  const aud = payload.aud;
  return {
    valid_structure: !issues.some((issue) => issue.severity === "critical"),
    signature_verified: false,
    verification: "not_verified_no_key_accepted",
    note: "Decoding is not verification. Anyone can forge these claims; only a signature check with the issuer key in your own verifier makes them trustworthy.",
    header,
    payload,
    claims_summary: {
      iss: typeof payload.iss === "string" ? payload.iss.slice(0, 512) : null,
      sub: typeof payload.sub === "string" ? payload.sub.slice(0, 512) : null,
      aud: typeof aud === "string"
        ? aud.slice(0, 512)
        : Array.isArray(aud)
          ? aud.filter((item) => typeof item === "string").slice(0, 20).map((item) => (item as string).slice(0, 512))
          : null,
      iat: iso(iat),
      nbf: iso(nbf),
      exp: iso(exp),
      expired: exp !== null ? nowSeconds >= exp : null,
      not_yet_valid: nbf !== null ? nowSeconds < nbf : null,
      evaluated_at_seconds: nowSeconds,
    },
    signature: { present: signatureSegment.length > 0, bytes: signatureBytes?.length ?? 0 },
    issues: capFindings(issues),
  };
}
export const jwtDecodeTool = makeFreeTool(jwtDecodeManifest, executeJwtDecode);

// ---------------------------------------------------------------------------
// regex_test (bounded, ReDoS-screened)
// ---------------------------------------------------------------------------

export const regexTestManifest: ToolManifest = freeManifest({
  id: "regex_test",
  family: "documents",
  title: "Test a regular expression",
  description:
    "Free regex tester with a ReDoS screen: nested or ambiguous quantifiers, backreferences, and lookbehind are rejected before execution, and pattern, sample, and matches are hard-capped. The screen is a conservative static check, not a proof for every engine.",
  taskKeywords: ["regex", "regexp", "pattern", "match", "redos", "developer", "test"],
  input: {
    pattern: `Regular expression, maximum ${REGEX_MAX_PATTERN_CHARS} characters`,
    sample: `Text to test against, maximum ${REGEX_MAX_SAMPLE_CHARS.toLocaleString("en-US")} characters`,
    flags: "Optional flags from i, m, s, u only (g is applied internally; y, d, v are rejected)",
  },
  output: {
    valid: "Boolean: pattern compiled and passed the ReDoS screen",
    safe: "Boolean: no rejected catastrophic-backtracking construct was found",
    match_count: `Matches found, capped at ${REGEX_MAX_MATCHES}`,
    matches: "Bounded matches with index, truncated value, and capture groups",
    truncated: "Boolean: more matches existed than the cap returns",
    error: "Rejection reason when valid is false, otherwise null",
  },
});

interface RegexAtom {
  signature: string; // coarse charset identity for overlap checks
  quantified: boolean;
  group?: {
    hasQuantifier: boolean;
    hasAlternation: boolean;
    branchFirsts: string[];
    branchCanBeEmpty: boolean;
  };
}
interface GroupFrame {
  atoms: RegexAtom[];
  hasQuantifier: boolean;
  hasAlternation: boolean;
  branchFirsts: string[];
  branchAtomCount: number;
  branchCanBeEmpty: boolean;
  anyBranchCanBeEmpty: boolean;
  branchFirstRecorded: boolean;
}

const BROAD_SIGNATURES = new Set([".", "\\w", "\\W", "\\s", "\\S", "\\d", "\\D", "class"]);
function signaturesOverlap(a: string, b: string): boolean {
  if (a === b) return true;
  if (BROAD_SIGNATURES.has(a) || BROAD_SIGNATURES.has(b)) {
    // Broad classes overlap each other and most literals; \d vs a letter
    // literal is the one common disjoint case worth allowing.
    const pair = [a, b].sort().join("|");
    if (pair === "\\d|\\s" || pair === "\\D|\\d" || pair === "\\S|\\s" || pair === "\\W|\\w") return false;
    return true;
  }
  return false;
}

/**
 * Conservative static ReDoS screen. JavaScript RegExp backtracks and a
 * Worker cannot interrupt a runaway match, so dangerous shapes are
 * rejected up front and the sample is small: no backreferences, no
 * lookbehind, no quantified group containing a quantifier or an ambiguous
 * alternation, no adjacent overlapping quantified atoms, bounded {n,m},
 * and caps on groups/alternations/quantifiers. This rejects some safe
 * patterns; that is the intended trade for a hosted tester.
 */
export function regexSafetyError(pattern: string): string | null {
  let groups = 0;
  let alternations = 0;
  let quantifiers = 0;
  const root: GroupFrame = {
    atoms: [], hasQuantifier: false, hasAlternation: false,
    branchFirsts: [], branchAtomCount: 0, branchCanBeEmpty: true, anyBranchCanBeEmpty: false, branchFirstRecorded: false,
  };
  const stack: GroupFrame[] = [root];
  const frame = () => stack[stack.length - 1];

  const recordAtom = (atom: RegexAtom): string | null => {
    const current = frame();
    if (!current.branchFirstRecorded) {
      current.branchFirsts.push(atom.signature);
      current.branchFirstRecorded = true;
    }
    current.branchAtomCount += 1;
    current.branchCanBeEmpty = false;
    current.atoms.push(atom);
    return null;
  };
  const applyQuantifier = (max: number | null): string | null => {
    quantifiers += 1;
    if (quantifiers > 32) return "too many quantifiers (maximum 32)";
    const current = frame();
    const atom = current.atoms[current.atoms.length - 1];
    if (!atom) return "quantifier has nothing to repeat";
    if (atom.quantified) return "stacked quantifiers are not allowed";
    const repeating = max === null || max > 1;
    if (repeating && atom.group) {
      if (atom.group.hasQuantifier) {
        return "nested quantifier: a repeated group must not contain a quantifier (catastrophic backtracking risk)";
      }
      if (atom.group.hasAlternation) {
        if (atom.group.branchCanBeEmpty) {
          return "repeated group with an alternation branch that can match empty (catastrophic backtracking risk)";
        }
        const firsts = atom.group.branchFirsts;
        for (let i = 0; i < firsts.length; i += 1) {
          for (let j = i + 1; j < firsts.length; j += 1) {
            if (signaturesOverlap(firsts[i], firsts[j])) {
              return "repeated group with overlapping alternation branches (catastrophic backtracking risk)";
            }
          }
        }
      }
    }
    atom.quantified = true;
    current.hasQuantifier = true;
    // Adjacent overlapping quantified atoms: .*.* , a*a* , \d+\d+ ...
    const previous = current.atoms[current.atoms.length - 2];
    if (repeating && previous?.quantified
      && signaturesOverlap(previous.signature, atom.signature)) {
      return "adjacent overlapping quantified atoms (catastrophic backtracking risk)";
    }
    return null;
  };

  let i = 0;
  while (i < pattern.length) {
    const char = pattern[i];
    if (char === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) return "trailing backslash";
      if (/[1-9]/.test(next)) return "backreferences are not allowed";
      if (next === "k") return "named backreferences are not allowed";
      const signature = "dwWsSbB".includes(next) ? `\\${next}` : next.toLowerCase();
      if (next !== "b" && next !== "B") recordAtom({ signature, quantified: false });
      i += 2;
    } else if (char === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j += 1;
      if (pattern[j] === "]") j += 1;
      while (j < pattern.length && pattern[j] !== "]") {
        if (pattern[j] === "\\") j += 1;
        j += 1;
      }
      if (j >= pattern.length) return "unterminated character class";
      recordAtom({ signature: "class", quantified: false });
      i = j + 1;
    } else if (char === "(") {
      groups += 1;
      if (groups > 16) return "too many groups (maximum 16)";
      if (pattern.startsWith("(?<=", i) || pattern.startsWith("(?<!", i)) {
        return "lookbehind is not allowed";
      }
      // Skip group prefixes: (?: (?= (?! (?<name>
      let prefix = 1;
      if (pattern.startsWith("(?:", i) || pattern.startsWith("(?=", i) || pattern.startsWith("(?!", i)) prefix = 3;
      else if (pattern.startsWith("(?<", i)) {
        const close = pattern.indexOf(">", i);
        if (close === -1) return "unterminated group name";
        prefix = close - i + 1;
      } else if (pattern.startsWith("(?", i)) {
        return "unsupported group construct";
      }
      stack.push({
        atoms: [], hasQuantifier: false, hasAlternation: false,
        branchFirsts: [], branchAtomCount: 0, branchCanBeEmpty: true, anyBranchCanBeEmpty: false, branchFirstRecorded: false,
      });
      i += prefix;
    } else if (char === ")") {
      if (stack.length === 1) return "unbalanced closing parenthesis";
      const done = stack.pop() as GroupFrame;
      recordAtom({
        signature: "group",
        quantified: false,
        group: {
          hasQuantifier: done.hasQuantifier,
          hasAlternation: done.hasAlternation,
          branchFirsts: done.branchFirsts,
          branchCanBeEmpty: done.anyBranchCanBeEmpty || done.branchCanBeEmpty,
        },
      });
      // Quantifiers/alternations inside still count toward the parent
      // shape when the parent group itself is repeated.
      if (done.hasQuantifier) frame().hasQuantifier = true;
      i += 1;
    } else if (char === "|") {
      alternations += 1;
      if (alternations > 32) return "too many alternations (maximum 32)";
      const current = frame();
      current.hasAlternation = true;
      if (current.branchCanBeEmpty) current.anyBranchCanBeEmpty = true;
      current.atoms = [];
      current.branchAtomCount = 0;
      current.branchCanBeEmpty = true;
      current.branchFirstRecorded = false;
      i += 1;
    } else if (char === "*" || char === "+" || char === "?") {
      const error = applyQuantifier(char === "?" ? 1 : null);
      if (error) return error;
      i += 1;
      if (pattern[i] === "?") i += 1; // lazy marker
    } else if (char === "{") {
      const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(i, i + 16));
      if (!match) {
        recordAtom({ signature: "{", quantified: false });
        i += 1;
      } else {
        const min = Number(match[1]);
        const max = match[2] === undefined ? min : match[2] === "" ? null : Number(match[2]);
        if (min > 1_000 || (max !== null && max > 1_000)) {
          return "quantifier bound exceeds 1,000";
        }
        if (max !== null && max < min) return "quantifier range is reversed";
        const error = applyQuantifier(max);
        if (error) return error;
        i += match[0].length;
        if (pattern[i] === "?") i += 1;
      }
    } else if (char === "^" || char === "$") {
      i += 1; // anchors are zero-width; not atoms
    } else {
      recordAtom({ signature: char === "." ? "." : char.toLowerCase(), quantified: false });
      i += 1;
    }
  }
  if (stack.length !== 1) return "unbalanced opening parenthesis";
  return null;
}

export async function executeRegexTest(input: Input): Promise<unknown> {
  const pattern = reqString(input, "pattern", REGEX_MAX_PATTERN_CHARS);
  const sample = input.sample === undefined ? "" : reqString(input, "sample", REGEX_MAX_SAMPLE_CHARS, { allowEmpty: true });
  const flagsRaw = optString(input, "flags", 8) ?? "";
  if (!/^[imsu]*$/.test(flagsRaw) || new Set(flagsRaw).size !== flagsRaw.length) {
    throw invalid("flags must contain each of i, m, s, u at most once");
  }
  const safetyError = regexSafetyError(pattern);
  if (safetyError) {
    return { valid: false, safe: false, match_count: 0, matches: [], truncated: false, error: safetyError };
  }
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, `${flagsRaw}g`);
  } catch {
    return {
      valid: false, safe: true, match_count: 0, matches: [], truncated: false,
      error: "pattern does not compile as a JavaScript regular expression",
    };
  }
  const matches: Array<Record<string, unknown>> = [];
  let truncated = false;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sample)) !== null) {
    if (matches.length >= REGEX_MAX_MATCHES) {
      truncated = true;
      break;
    }
    const value = match[0];
    matches.push({
      index: match.index,
      value: value.slice(0, 500),
      value_truncated: value.length > 500,
      groups: match.slice(1, 21).map((group) =>
        group === undefined ? null : group.slice(0, 200)),
      named_groups: match.groups
        ? Object.fromEntries(
            Object.entries(match.groups).slice(0, 20)
              .map(([key, group]) => [key, group === undefined ? null : group.slice(0, 200)]),
          )
        : null,
    });
    if (value.length === 0) regex.lastIndex += 1; // never spin on empty match
    if (regex.lastIndex > sample.length) break;
  }
  return {
    valid: true,
    safe: true,
    flags: `${flagsRaw}g`,
    match_count: matches.length,
    matches,
    truncated,
    error: null,
  };
}
export const regexTestTool = makeFreeTool(regexTestManifest, executeRegexTest);

// ---------------------------------------------------------------------------
// text_diff
// ---------------------------------------------------------------------------

export const textDiffManifest: ToolManifest = freeManifest({
  id: "text_diff",
  family: "documents",
  title: "Diff two texts",
  description:
    "Free line-by-line text diff with a bounded unified-diff output and added/removed counts. Inputs are capped so the comparison always finishes; very different large inputs fall back to a coarse whole-block diff and say so.",
  taskKeywords: ["diff", "compare", "text", "changes", "unified", "developer"],
  input: {
    before: `Original text, maximum ${DIFF_MAX_CHARS.toLocaleString("en-US")} characters and ${DIFF_MAX_LINES.toLocaleString("en-US")} lines (may be empty)`,
    after: `New text, maximum ${DIFF_MAX_CHARS.toLocaleString("en-US")} characters and ${DIFF_MAX_LINES.toLocaleString("en-US")} lines (may be empty)`,
    context_lines: "Optional unified-diff context lines, 0-10 (default 3)",
  },
  output: {
    identical: "Boolean: both texts are exactly equal",
    added_lines: "Lines only in after",
    removed_lines: "Lines only in before",
    unchanged_lines: "Lines present in both, in order",
    algorithm: "lcs, or coarse_fallback when the changed middle is too large for exact LCS",
    unified_diff: "Bounded unified diff text (truncated flag says if it was cut)",
    truncated: "Boolean: unified_diff hit the output cap",
  },
});

type DiffOp = { type: "same" | "add" | "remove"; line: string };

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines[lines.length - 1] === "") lines.pop(); // trailing newline
  return lines;
}

function diffOps(before: string[], after: string[]): { ops: DiffOp[]; algorithm: string } {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  const head: DiffOp[] = before.slice(0, start).map((line) => ({ type: "same", line }));
  const tail: DiffOp[] = before.slice(endBefore).map((line) => ({ type: "same", line }));
  const midBefore = before.slice(start, endBefore);
  const midAfter = after.slice(start, endAfter);
  if (!midBefore.length || !midAfter.length) {
    return {
      algorithm: "lcs",
      ops: [
        ...head,
        ...midBefore.map((line): DiffOp => ({ type: "remove", line })),
        ...midAfter.map((line): DiffOp => ({ type: "add", line })),
        ...tail,
      ],
    };
  }
  // Exact LCS by dynamic programming only while the table stays bounded
  // (<= ~250k cells); beyond that, report the whole changed middle as
  // removed+added instead of burning unbounded CPU.
  if (midBefore.length * midAfter.length > 250_000) {
    return {
      algorithm: "coarse_fallback",
      ops: [
        ...head,
        ...midBefore.map((line): DiffOp => ({ type: "remove", line })),
        ...midAfter.map((line): DiffOp => ({ type: "add", line })),
        ...tail,
      ],
    };
  }
  const rows = midBefore.length;
  const cols = midAfter.length;
  const table: Uint32Array[] = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i][j] = midBefore[i] === midAfter[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const middle: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (midBefore[i] === midAfter[j]) {
      middle.push({ type: "same", line: midBefore[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      middle.push({ type: "remove", line: midBefore[i] });
      i += 1;
    } else {
      middle.push({ type: "add", line: midAfter[j] });
      j += 1;
    }
  }
  while (i < rows) middle.push({ type: "remove", line: midBefore[i++] });
  while (j < cols) middle.push({ type: "add", line: midAfter[j++] });
  return { algorithm: "lcs", ops: [...head, ...middle, ...tail] };
}

const DIFF_MAX_OUTPUT_CHARS = 30_000;
function unifiedDiff(ops: DiffOp[], context: number): { text: string; truncated: boolean } {
  if (ops.every((op) => op.type === "same")) return { text: "", truncated: false };
  // Hunk ranges: changed ops expanded by context, merged when overlapping.
  const ranges: Array<[number, number]> = [];
  ops.forEach((op, index) => {
    if (op.type === "same") return;
    const from = Math.max(0, index - context);
    const to = Math.min(ops.length, index + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  });
  // Prefix counts of before/after lines for hunk headers.
  const beforeAt: number[] = [0];
  const afterAt: number[] = [0];
  for (const op of ops) {
    beforeAt.push(beforeAt[beforeAt.length - 1] + (op.type === "add" ? 0 : 1));
    afterAt.push(afterAt[afterAt.length - 1] + (op.type === "remove" ? 0 : 1));
  }
  let out = "--- before\n+++ after\n";
  let truncated = false;
  for (const [from, to] of ranges) {
    const beforeCount = beforeAt[to] - beforeAt[from];
    const afterCount = afterAt[to] - afterAt[from];
    out += `@@ -${beforeCount ? beforeAt[from] + 1 : beforeAt[from]},${beforeCount} +${afterCount ? afterAt[from] + 1 : afterAt[from]},${afterCount} @@\n`;
    for (let index = from; index < to; index += 1) {
      const op = ops[index];
      const sign = op.type === "add" ? "+" : op.type === "remove" ? "-" : " ";
      const line = op.line.length > 2_000 ? `${op.line.slice(0, 2_000)}…[line truncated]` : op.line;
      if (out.length + line.length + 2 > DIFF_MAX_OUTPUT_CHARS) {
        truncated = true;
        break;
      }
      out += `${sign}${line}\n`;
    }
    if (truncated) break;
  }
  return { text: out, truncated };
}

export async function executeTextDiff(input: Input): Promise<unknown> {
  // A missing side is an empty side (file creation/deletion diffs, and
  // the popup omits empty optional fields).
  const before = input.before === undefined ? "" : reqString(input, "before", DIFF_MAX_CHARS, { allowEmpty: true });
  const after = input.after === undefined ? "" : reqString(input, "after", DIFF_MAX_CHARS, { allowEmpty: true });
  const context = optInt(input, "context_lines", 0, 10, 3);
  const beforeLines = splitLines(before);
  const afterLines = splitLines(after);
  if (beforeLines.length > DIFF_MAX_LINES || afterLines.length > DIFF_MAX_LINES) {
    throw tooLarge(`before/after exceed ${DIFF_MAX_LINES.toLocaleString("en-US")} lines`);
  }
  const { ops, algorithm } = diffOps(beforeLines, afterLines);
  const counts = { add: 0, remove: 0, same: 0 };
  for (const op of ops) counts[op.type] += 1;
  const diff = unifiedDiff(ops, context);
  return {
    identical: before === after,
    added_lines: counts.add,
    removed_lines: counts.remove,
    unchanged_lines: counts.same,
    before_lines: beforeLines.length,
    after_lines: afterLines.length,
    algorithm,
    unified_diff: diff.text,
    truncated: diff.truncated,
  };
}
export const textDiffTool = makeFreeTool(textDiffManifest, executeTextDiff);

// ---------------------------------------------------------------------------
// cron_explain
// ---------------------------------------------------------------------------

export const cronExplainManifest: ToolManifest = freeManifest({
  id: "cron_explain",
  family: "agents",
  title: "Explain a cron expression",
  description:
    "Free cron explainer: plain-English schedule plus the next run times in UTC or a named IANA timezone. Supports 5-field and 6-field (seconds) expressions, names, ranges, steps, lists, and @daily-style aliases; L, W, and # extensions are rejected with a clear error.",
  taskKeywords: ["cron", "schedule", "crontab", "next run", "explain", "developer", "timezone"],
  input: {
    expression: `Cron expression, maximum ${CRON_MAX_EXPRESSION_CHARS} characters`,
    count: `Optional number of next runs, 1-${CRON_MAX_COUNT} (default 5)`,
    from: "Optional ISO 8601 start instant (default now); next runs are strictly after it",
    timezone: "Optional IANA timezone such as America/Argentina/Buenos_Aires (default UTC)",
  },
  output: {
    valid: "Boolean: expression parsed",
    summary: "Plain-English schedule summary",
    fields: "Per-field parsed values and descriptions",
    next_runs: "Next run instants as ISO 8601 UTC strings",
    timezone: "Timezone the schedule wall-clock fields were evaluated in",
    note: "Day-of-month/day-of-week and DST semantics actually applied",
    error: "Parse error when valid is false, otherwise null",
  },
});

interface CronField {
  values: Set<number>;
  restricted: boolean;
  description: string;
}
interface CronSchedule {
  second: CronField;
  minute: CronField;
  hour: CronField;
  dayOfMonth: CronField;
  month: CronField;
  dayOfWeek: CronField;
  hasSeconds: boolean;
}

const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DOW_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const CRON_ALIASES: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

function parseCronField(
  raw: string,
  min: number,
  max: number,
  names: string[] | null,
  label: string,
): CronField {
  if (/[LW#]/i.test(raw) && !names?.some((name) => raw.toLowerCase().includes(name))) {
    throw invalid(`${label}: L, W, and # extensions are not supported`);
  }
  const valueOf = (token: string): number => {
    const lower = token.toLowerCase();
    if (names) {
      const index = names.indexOf(lower.slice(0, 3));
      if (index !== -1 && /^[a-z]+$/i.test(token)) return min + index;
    }
    if (!/^\d+$/.test(token)) throw invalid(`${label}: "${token.slice(0, 24)}" is not a valid value`);
    return Number(token);
  };
  const values = new Set<number>();
  const parts = raw.split(",");
  if (parts.length > 64) throw invalid(`${label}: too many list entries (maximum 64)`);
  for (const part of parts) {
    if (!part) throw invalid(`${label}: empty list entry`);
    const [rangePart, stepPart, ...extra] = part.split("/");
    if (extra.length) throw invalid(`${label}: malformed step in "${part.slice(0, 24)}"`);
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1 || Number(stepPart) > max - min + 1) {
        throw invalid(`${label}: step must be between 1 and ${max - min + 1}`);
      }
      step = Number(stepPart);
    }
    let lo: number;
    let hi: number;
    if (rangePart === "*" || rangePart === "?") {
      lo = min;
      hi = max;
    } else if (rangePart.includes("-")) {
      const [loToken, hiToken, ...rest] = rangePart.split("-");
      if (rest.length || !loToken || !hiToken) throw invalid(`${label}: malformed range "${part.slice(0, 24)}"`);
      lo = valueOf(loToken);
      hi = valueOf(hiToken);
      if (lo > hi) throw invalid(`${label}: range start exceeds range end`);
    } else {
      lo = valueOf(rangePart);
      hi = stepPart === undefined ? lo : max;
    }
    if (lo < min || hi > max) throw invalid(`${label}: values must be between ${min} and ${max}`);
    for (let value = lo; value <= hi; value += step) values.add(value);
  }
  if (!values.size) throw invalid(`${label}: no values selected`);
  const sorted = [...values].sort((a, b) => a - b);
  const restricted = !(raw === "*" || raw === "?");
  const shown = sorted.length > 12 ? `${sorted.slice(0, 12).join(", ")}, …` : sorted.join(", ");
  return {
    values,
    restricted,
    description: restricted ? `${label} = ${shown}` : `every ${label}`,
  };
}

function parseCron(expression: string): CronSchedule {
  const normalized = CRON_ALIASES[expression.trim().toLowerCase()] ?? expression.trim();
  if (normalized.startsWith("@")) {
    throw invalid(`unsupported alias; supported: ${Object.keys(CRON_ALIASES).join(", ")}`);
  }
  const fields = normalized.split(/\s+/).filter(Boolean);
  if (fields.length !== 5 && fields.length !== 6) {
    throw invalid("expression must have 5 fields (minute hour day month weekday) or 6 with leading seconds");
  }
  const hasSeconds = fields.length === 6;
  const [secondRaw, minuteRaw, hourRaw, domRaw, monthRaw, dowRaw] = hasSeconds
    ? fields
    : ["0", ...fields];
  const dayOfWeek = parseCronField(dowRaw, 0, 7, DOW_NAMES, "day of week");
  if (dayOfWeek.values.has(7)) {
    dayOfWeek.values.delete(7);
    dayOfWeek.values.add(0); // both 0 and 7 are Sunday
  }
  return {
    hasSeconds,
    second: parseCronField(secondRaw, 0, 59, null, "second"),
    minute: parseCronField(minuteRaw, 0, 59, null, "minute"),
    hour: parseCronField(hourRaw, 0, 23, null, "hour"),
    dayOfMonth: parseCronField(domRaw, 1, 31, null, "day of month"),
    month: parseCronField(monthRaw, 1, 12, MONTH_NAMES, "month"),
    dayOfWeek,
  };
}

function cronSummary(schedule: CronSchedule, timezone: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const minutes = [...schedule.minute.values].sort((a, b) => a - b);
  const hours = [...schedule.hour.values].sort((a, b) => a - b);
  let when: string;
  if (!schedule.minute.restricted && !schedule.hour.restricted) when = "every minute";
  else if (minutes.length === 1 && !schedule.hour.restricted) when = `at minute ${minutes[0]} of every hour`;
  else if (minutes.length === 1 && hours.length === 1) {
    when = `at ${pad(hours[0])}:${pad(minutes[0])}${schedule.hasSeconds && schedule.second.values.size === 1 ? `:${pad([...schedule.second.values][0])}` : ""}`;
  } else when = `at minute(s) ${minutes.join(", ")} of hour(s) ${hours.join(", ")}`;
  const parts = [when];
  if (schedule.dayOfWeek.restricted) {
    const days = [...schedule.dayOfWeek.values].sort((a, b) => a - b)
      .map((day) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][day]);
    parts.push(`on ${days.join(", ")}`);
  }
  if (schedule.dayOfMonth.restricted) {
    parts.push(`on day(s) ${[...schedule.dayOfMonth.values].sort((a, b) => a - b).join(", ")} of the month`);
  }
  if (schedule.month.restricted) {
    const months = [...schedule.month.values].sort((a, b) => a - b)
      .map((month) => ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][month - 1]);
    parts.push(`in ${months.join(", ")}`);
  }
  return `Runs ${parts.join(", ")} (${timezone}).`;
}

/** Wall-clock parts of an instant in a timezone, via Intl. */
function wallParts(instantMs: number, formatter: Intl.DateTimeFormat) {
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(instantMs)).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** UTC instant for a wall-clock time, or null when it never occurs (DST gap). */
function wallToUtcMs(
  wall: { year: number; month: number; day: number; hour: number; minute: number; second: number },
  formatter: Intl.DateTimeFormat,
): number | null {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  let instant = guess;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actual = wallParts(instant, formatter);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
    const diff = guess - actualAsUtc;
    if (diff === 0) return instant;
    instant += diff;
  }
  const check = wallParts(instant, formatter);
  return check.year === wall.year && check.month === wall.month && check.day === wall.day
    && check.hour === wall.hour && check.minute === wall.minute && check.second === wall.second
    ? instant
    : null;
}

function nextCronRuns(schedule: CronSchedule, fromMs: number, count: number, timezone: string): string[] {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const startWall = wallParts(fromMs, formatter);
  const hours = [...schedule.hour.values].sort((a, b) => a - b);
  const minutes = [...schedule.minute.values].sort((a, b) => a - b);
  const seconds = [...schedule.second.values].sort((a, b) => a - b);
  const runs: number[] = [];
  // Day-by-day scan over a 5-year horizon (<=1,827 iterations) instead of
  // minute-by-minute: impossible schedules (Feb 30) terminate fast, and
  // candidates are only converted for days that actually match.
  for (let dayOffset = 0; dayOffset <= 366 * 5 && runs.length < count; dayOffset += 1) {
    const dayDate = new Date(Date.UTC(startWall.year, startWall.month - 1, startWall.day + dayOffset));
    const year = dayDate.getUTCFullYear();
    const month = dayDate.getUTCMonth() + 1;
    const day = dayDate.getUTCDate();
    const weekday = dayDate.getUTCDay();
    if (!schedule.month.values.has(month)) continue;
    const domMatch = schedule.dayOfMonth.values.has(day);
    const dowMatch = schedule.dayOfWeek.values.has(weekday);
    // Standard cron: when both day fields are restricted, either may match.
    const dayMatch = schedule.dayOfMonth.restricted && schedule.dayOfWeek.restricted
      ? domMatch || dowMatch
      : domMatch && dowMatch;
    if (!dayMatch) continue;
    for (const hour of hours) {
      for (const minute of minutes) {
        for (const second of seconds) {
          const instant = wallToUtcMs({ year, month, day, hour, minute, second }, formatter);
          if (instant !== null && instant > fromMs) {
            runs.push(instant);
            if (runs.length >= count) break;
          }
        }
        if (runs.length >= count) break;
      }
      if (runs.length >= count) break;
    }
  }
  return runs.sort((a, b) => a - b).map((ms) => new Date(ms).toISOString());
}

export async function executeCronExplain(input: Input): Promise<unknown> {
  const expression = reqString(input, "expression", CRON_MAX_EXPRESSION_CHARS);
  const count = optInt(input, "count", 1, CRON_MAX_COUNT, 5);
  const timezone = optString(input, "timezone", 64)?.trim() || "UTC";
  const fromRaw = optString(input, "from", 64);
  let fromMs = Date.now();
  if (fromRaw !== undefined) {
    fromMs = Date.parse(fromRaw);
    if (!Number.isFinite(fromMs)) throw invalid("from must be an ISO 8601 date-time");
  }
  try {
    // Throws RangeError for an unknown IANA zone.
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    throw invalid(`timezone "${timezone.slice(0, 64)}" is not a known IANA timezone`);
  }
  let schedule: CronSchedule;
  try {
    schedule = parseCron(expression);
  } catch (error) {
    return {
      valid: false, summary: null, fields: null, next_runs: [], timezone,
      note: null, error: error instanceof Error ? error.message : "invalid cron expression",
    };
  }
  const nextRuns = nextCronRuns(schedule, fromMs, count, timezone);
  return {
    valid: true,
    summary: cronSummary(schedule, timezone),
    fields: {
      ...(schedule.hasSeconds ? { second: schedule.second.description } : {}),
      minute: schedule.minute.description,
      hour: schedule.hour.description,
      day_of_month: schedule.dayOfMonth.description,
      month: schedule.month.description,
      day_of_week: schedule.dayOfWeek.description,
    },
    next_runs: nextRuns,
    timezone,
    note: "When both day-of-month and day-of-week are restricted, standard cron matches either. "
      + "Wall-clock times that never occur (DST spring-forward gap) are skipped; ambiguous fall-back times resolve to one occurrence. "
      + (nextRuns.length < count
        ? `Only ${nextRuns.length} run(s) exist in the 5-year search horizon.`
        : "Search horizon: 5 years."),
    error: null,
  };
}
export const cronExplainTool = makeFreeTool(cronExplainManifest, executeCronExplain);

// ---------------------------------------------------------------------------
// csv_json_convert
// ---------------------------------------------------------------------------

export const csvJsonConvertManifest: ToolManifest = freeManifest({
  id: "csv_json_convert",
  family: "documents",
  title: "Convert CSV and JSON",
  description:
    "Free CSV to JSON and JSON to CSV conversion with RFC 4180 quoting, delimiter choice, and hard row/column/cell caps. Values stay strings unless type inference is explicitly enabled; spreadsheet formula-looking cells are counted as a warning, never silently rewritten.",
  taskKeywords: ["csv", "json", "convert", "spreadsheet", "table", "developer", "data"],
  input: {
    data: `CSV text or JSON array of objects, maximum ${CSV_MAX_DATA_CHARS.toLocaleString("en-US")} characters`,
    direction: "Optional: csv_to_json (default) or json_to_csv",
    delimiter: "Optional delimiter: comma (default), semicolon, tab, or pipe",
    header: "Optional for csv_to_json: first row is the header (default true); false yields arrays",
    infer_types: "Optional for csv_to_json: convert numbers, true/false, and null (default false)",
  },
  output: {
    result: "Converted JSON or CSV text, output-capped",
    rows: "Data rows converted",
    columns: "Column names (CSV header or union of JSON object keys)",
    warnings: "Bounded warnings: duplicate/empty headers, formula-looking cells",
  },
});

const CSV_MAX_CELL_CHARS = 5_000;
const CSV_MAX_OUTPUT_CHARS = 200_000;

function parseCsv(data: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let cells = 0;
  const pushCell = () => {
    if (cell.length > CSV_MAX_CELL_CHARS) {
      throw tooLarge(`a cell exceeds ${CSV_MAX_CELL_CHARS.toLocaleString("en-US")} characters`);
    }
    row.push(cell);
    cell = "";
    cells += 1;
    if (cells > CSV_MAX_CELLS) throw tooLarge(`input exceeds ${CSV_MAX_CELLS.toLocaleString("en-US")} cells`);
    if (row.length > CSV_MAX_COLUMNS) throw tooLarge(`a row exceeds ${CSV_MAX_COLUMNS} columns`);
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
    if (rows.length > CSV_MAX_ROWS + 1) {
      throw tooLarge(`input exceeds ${CSV_MAX_ROWS.toLocaleString("en-US")} data rows`);
    }
  };
  let i = 0;
  while (i < data.length) {
    const char = data[i];
    if (inQuotes) {
      if (char === '"') {
        if (data[i + 1] === '"') {
          cell += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        cell += char;
        i += 1;
      }
    } else if (char === '"' && cell === "") {
      inQuotes = true;
      i += 1;
    } else if (char === delimiter) {
      pushCell();
      i += 1;
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && data[i + 1] === "\n") i += 1;
      pushRow();
      i += 1;
    } else {
      cell += char;
      i += 1;
    }
    if (cell.length > CSV_MAX_CELL_CHARS + 1) {
      throw tooLarge(`a cell exceeds ${CSV_MAX_CELL_CHARS.toLocaleString("en-US")} characters`);
    }
  }
  if (inQuotes) throw invalid("CSV has an unterminated quoted field");
  if (cell !== "" || row.length) pushRow();
  // Drop fully-empty trailing rows (final newline artifacts).
  while (rows.length && rows[rows.length - 1].every((value) => value === "")) rows.pop();
  return rows;
}

function inferCell(value: string): unknown {
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  // Plain decimal numbers only; leading-zero ids and huge integers stay
  // strings so inference never loses information.
  if (/^-?(0|[1-9]\d{0,14})(\.\d+)?([eE][+-]?\d{1,3})?$/.test(value)) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}

function formulaWarnings(rows: string[][]): string[] {
  let count = 0;
  for (const row of rows) {
    for (const cell of row) {
      if (/^\s*[=+\-@\t\r]/.test(cell) && cell.trim().length > 1) count += 1;
    }
  }
  return count
    ? [`${count} cell(s) start with =, +, -, or @ and could execute as spreadsheet formulas if opened in a spreadsheet; values were not rewritten.`]
    : [];
}

function csvCell(value: string, delimiter: string): string {
  return value.includes(delimiter) || /["\r\n]/.test(value)
    ? `"${value.replaceAll('"', '""')}"`
    : value;
}

export async function executeCsvJsonConvert(input: Input): Promise<unknown> {
  const data = reqString(input, "data", CSV_MAX_DATA_CHARS);
  const direction = optEnum(input, "direction", ["csv_to_json", "json_to_csv"] as const, "csv_to_json");
  const delimiterName = optEnum(input, "delimiter", ["comma", "semicolon", "tab", "pipe"] as const, "comma");
  const delimiter = { comma: ",", semicolon: ";", tab: "\t", pipe: "|" }[delimiterName];
  const header = optBool(input, "header", true);
  const inferTypes = optBool(input, "infer_types", false);
  const warnings: string[] = [];

  if (direction === "csv_to_json") {
    const rows = parseCsv(data.replace(/^\uFEFF/, ""), delimiter);
    if (!rows.length) throw invalid("data contains no CSV rows");
    const width = Math.max(...rows.map((row) => row.length));
    rows.forEach((row, index) => {
      if (row.length !== width) {
        throw invalid(`CSV row ${index + 1} has ${row.length} field(s); expected ${width}`);
      }
    });
    let columns: string[] = [];
    let dataRows = rows;
    let result: unknown;
    if (header) {
      const seen = new Map<string, number>();
      columns = rows[0].map((name, index) => {
        let column = name.trim();
        if (!column) {
          column = `column_${index + 1}`;
          warnings.push(`Empty header at position ${index + 1} named ${column}.`);
        }
        const count = (seen.get(column) ?? 0) + 1;
        seen.set(column, count);
        if (count > 1) {
          warnings.push(`Duplicate header "${column.slice(0, 64)}" renamed ${column}_${count}.`);
          column = `${column}_${count}`;
        }
        return column;
      });
      dataRows = rows.slice(1);
      result = dataRows.map((row) =>
        Object.fromEntries(columns.map((column, index) => [
          column,
          inferTypes ? inferCell(row[index]) : row[index],
        ])));
    } else {
      columns = Array.from({ length: width }, (_, index) => `column_${index + 1}`);
      result = dataRows.map((row) => row.map((cell) => (inferTypes ? inferCell(cell) : cell)));
    }
    if (dataRows.length > CSV_MAX_ROWS) {
      throw tooLarge(`input exceeds ${CSV_MAX_ROWS.toLocaleString("en-US")} data rows`);
    }
    warnings.push(...formulaWarnings(dataRows));
    const text = JSON.stringify(result, null, 2);
    if (text.length > CSV_MAX_OUTPUT_CHARS) throw tooLarge("converted JSON exceeds the output cap");
    return { result: text, rows: dataRows.length, columns, warnings: warnings.slice(0, 20) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    throw invalid("data is not valid JSON for json_to_csv");
  }
  const bounds = jsonBoundsError(parsed);
  if (bounds) throw invalid(bounds);
  const records = Array.isArray(parsed) ? parsed : [parsed];
  if (!records.length) throw invalid("JSON array is empty; there are no rows to convert");
  if (records.length > CSV_MAX_ROWS) {
    throw tooLarge(`input exceeds ${CSV_MAX_ROWS.toLocaleString("en-US")} data rows`);
  }
  if (!records.every(isPlainObject)) {
    throw invalid("json_to_csv expects a JSON object or an array of objects");
  }
  const columns: string[] = [];
  for (const record of records as Array<Record<string, unknown>>) {
    for (const key of Object.keys(record)) {
      if (!columns.includes(key)) {
        columns.push(key);
        if (columns.length > CSV_MAX_COLUMNS) {
          throw tooLarge(`input exceeds ${CSV_MAX_COLUMNS} columns`);
        }
      }
    }
  }
  if (!columns.length) throw invalid("JSON objects have no keys to use as columns");
  const stringRows = (records as Array<Record<string, unknown>>).map((record) =>
    columns.map((column) => {
      const value = record[column];
      if (value === undefined || value === null) return "";
      const text = typeof value === "object" ? JSON.stringify(value) : String(value);
      if (text.length > CSV_MAX_CELL_CHARS) {
        throw tooLarge(`a cell exceeds ${CSV_MAX_CELL_CHARS.toLocaleString("en-US")} characters`);
      }
      return text;
    }));
  warnings.push(...formulaWarnings(stringRows));
  const text = [
    columns.map((column) => csvCell(column, delimiter)).join(delimiter),
    ...stringRows.map((row) => row.map((cell) => csvCell(cell, delimiter)).join(delimiter)),
  ].join("\n");
  if (text.length > CSV_MAX_OUTPUT_CHARS) throw tooLarge("converted CSV exceeds the output cap");
  return { result: text, rows: stringRows.length, columns, warnings: warnings.slice(0, 20) };
}
export const csvJsonConvertTool = makeFreeTool(csvJsonConvertManifest, executeCsvJsonConvert);

// ---------------------------------------------------------------------------
// url_safety_check (static only; never fetches)
// ---------------------------------------------------------------------------

export const urlSafetyCheckManifest: ToolManifest = freeManifest({
  id: "url_safety_check",
  family: "security",
  title: "Check a URL for safety signals",
  description:
    "Free static URL safety check: dangerous schemes, embedded credentials, private/loopback hosts, IP-obfuscation, punycode, suspicious ports, sensitive query parameters, and brand-in-subdomain heuristics. The URL is never fetched, so this cannot confirm where it leads or what it serves.",
  taskKeywords: ["url", "link", "phishing", "ssrf", "safety", "check", "developer", "security"],
  input: {
    url: `URL to inspect, maximum ${URL_MAX_CHARS.toLocaleString("en-US")} characters; a bare domain is treated as https. It is never fetched`,
  },
  output: {
    valid: "Boolean: input parses as a URL",
    verdict: "likely_safe, caution, unsafe, or invalid, from static signals only",
    score: "0-100 static risk score (higher is riskier)",
    normalized_url: "Parsed URL with password and sensitive query values redacted",
    host: "Parsed hostname",
    findings: "Bounded list of safety findings",
    fetched: "Always false: no network request is made",
  },
});

const SENSITIVE_PARAMS = /^(token|access_token|refresh_token|id_token|password|passwd|secret|api[-_]?key|apikey|auth|session|sessionid|private[-_]?key|signature|sig)$/i;
const SHORTENER_HOSTS = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly",
  "rebrand.ly", "cutt.ly", "shorturl.at", "rb.gy", "s.id",
]);
const RISKY_PORTS = new Set([
  21, 22, 23, 25, 53, 110, 135, 139, 143, 445, 1433, 2375, 3306, 3389,
  5432, 5900, 6379, 8080, 8443, 9200, 11211, 27017,
]);
const BRAND_LABELS = [
  "paypal", "apple", "microsoft", "google", "amazon", "netflix", "facebook",
  "instagram", "whatsapp", "binance", "coinbase", "metamask", "starknet",
];

function ipv4Class(host: string): string | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const [a, b] = [Number(match[1]), Number(match[2])];
  if (a === 0) return "unspecified/this-network (0.0.0.0/8)";
  if (a === 10) return "private (10.0.0.0/8)";
  if (a === 127) return "loopback (127.0.0.0/8)";
  if (a === 169 && b === 254) return "link-local (169.254.0.0/16)";
  if (a === 172 && b >= 16 && b <= 31) return "private (172.16.0.0/12)";
  if (a === 192 && b === 168) return "private (192.168.0.0/16)";
  if (a === 100 && b >= 64 && b <= 127) return "carrier-grade NAT (100.64.0.0/10)";
  if (a === 192 && b === 0) return "reserved (192.0.0.0/24)";
  if (a >= 224 && a <= 239) return "multicast (224.0.0.0/4)";
  if (a >= 240) return "reserved (240.0.0.0/4)";
  return "public IPv4";
}

function ipv6Class(host: string): string | null {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!bare.includes(":")) return null;
  if (bare === "::1") return "loopback (::1)";
  if (bare === "::") return "unspecified (::)";
  if (/^fe[89ab]/.test(bare)) return "link-local (fe80::/10)";
  if (/^f[cd]/.test(bare)) return "unique-local private (fc00::/7)";
  if (bare.startsWith("ff")) return "multicast (ff00::/8)";
  const mapped = /::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(bare);
  if (mapped) return `IPv4-mapped ${ipv4Class(mapped[1]) ?? "address"}`;
  // URL parsers normalize ::ffff:127.0.0.1 to ::ffff:7f00:1.
  const mappedHex = /::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(bare);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const dotted = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    return `IPv4-mapped ${ipv4Class(dotted) ?? "address"}`;
  }
  return "public IPv6";
}

export async function executeUrlSafetyCheck(input: Input): Promise<unknown> {
  const raw = reqString(input, "url", URL_MAX_CHARS);
  const trimmed = raw.trim();
  const findings: Finding[] = [];
  const add = (severity: Finding["severity"], code: string, message: string) =>
    findings.push({ severity, code, message });

  if (/[\t\r\n]/.test(raw) || /\s/.test(trimmed)) {
    add("warning", "whitespace_or_controls", "Input contains whitespace/control characters that URL parsers strip; the effective destination may differ from what a human reads.");
  }
  if (trimmed.includes("\\")) {
    add("warning", "backslashes", "Input contains backslashes, which some parsers treat as path separators.");
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  if (!hasScheme) add("info", "scheme_assumed_https", "No scheme supplied; evaluated as https.");
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    // Some runtimes reject an invalid punycode label at parse time.
    // The punycode signal still applies to the raw host text.
    const rawHost = (candidate.split("://")[1] ?? "").split(/[/?#]/)[0].split("@").pop() ?? "";
    if (rawHost.toLowerCase().includes("xn--")) {
      add("warning", "punycode_host", "Host is punycode (xn--): an internationalized name that can visually imitate a well-known domain. Check the decoded form in your browser.");
    }
    return {
      valid: false, verdict: "invalid", score: 100, normalized_url: null, host: null,
      fetched: false,
      findings: capFindings([...findings, {
        severity: "critical", code: "unparseable", message: "Input does not parse as a URL.",
      }]),
    };
  }

  const scheme = url.protocol.replace(":", "").toLowerCase();
  if (scheme !== "http" && scheme !== "https") {
    add("critical", "dangerous_scheme", `Scheme "${scheme}" is not http/https; links like this can execute or read local data in some contexts.`);
  } else if (scheme === "http") {
    add("warning", "plain_http", "Plain http: traffic is unencrypted and can be modified in transit.");
  }
  if (url.username || url.password) {
    add("high", "embedded_credentials", "URL embeds credentials before the host; a classic phishing disguise, and the password leaks wherever the link is pasted.");
  }
  const host = url.hostname.toLowerCase();
  const originalHost = (candidate.split("://")[1] ?? "").split(/[/?#]/)[0].split("@").pop() ?? "";
  if (/^0x[0-9a-f]+$/i.test(originalHost) || /^\d{6,}$/.test(originalHost)
    || /^0\d+(\.0?\d+){0,3}$/.test(originalHost)) {
    add("high", "ip_obfuscation", "Host is written as a hex, integer, or leading-zero IP form that hides the real address.");
  }
  const ipClass = ipv4Class(host) ?? ipv6Class(host);
  if (ipClass) {
    const isPublic = ipClass.startsWith("public");
    add(isPublic ? "info" : "high", isPublic ? "ip_host" : "non_public_ip_host",
      `Host is an IP literal classified as ${ipClass}${isPublic ? "; no domain reputation applies." : "; a public link should not point at a non-public address (SSRF/internal-service risk)."}`);
  }
  if (host === "localhost" || host.endsWith(".localhost")) {
    add("high", "localhost_host", "Host is localhost; the link targets the visitor's own machine.");
  } else if (/\.(local|internal|lan|intranet|home\.arpa)$/.test(host)) {
    add("high", "internal_hostname", "Host uses an internal-only suffix; the link targets a private network name.");
  } else if (host && !host.includes(".") && !ipClass) {
    add("warning", "single_label_host", "Host is a single label with no domain; it resolves only inside private networks or search domains.");
  }
  if (host.includes("xn--")) {
    add("warning", "punycode_host", "Host is punycode (xn--): an internationalized name that can visually imitate a well-known domain. Check the decoded form in your browser.");
  }
  if (/[^\x00-\x7f]/.test(originalHost)) {
    add("warning", "unicode_host", "Host contains non-ASCII characters (homograph risk); the normalized form is punycode.");
  }
  if (host.endsWith(".")) {
    add("info", "trailing_dot_host", "Host ends with a dot (fully-qualified form); same destination, unusual in shared links.");
  }
  const labels = host.split(".").filter(Boolean);
  if (labels.length > 5) {
    add("warning", "many_subdomains", `Host has ${labels.length} labels; deep subdomains are used to bury the real registrable domain.`);
  }
  if (labels.length >= 3) {
    const registrable = labels[labels.length - 2];
    const subdomains = labels.slice(0, -2).join(".");
    for (const brand of BRAND_LABELS) {
      if (subdomains.includes(brand) && registrable !== brand) {
        add("high", "brand_in_subdomain", `"${brand}" appears in a subdomain but the registrable domain is ${labels.slice(-2).join(".")}; the brand does not control this link.`);
        break;
      }
    }
  }
  if (SHORTENER_HOSTS.has(host)) {
    add("warning", "url_shortener", "Known URL shortener: the real destination is hidden and was not fetched or resolved.");
  }
  if (url.port) {
    const port = Number(url.port);
    add(RISKY_PORTS.has(port) ? "warning" : "info", "nonstandard_port",
      `Explicit port ${port}${RISKY_PORTS.has(port) ? " is commonly a non-web service port" : ""}.`);
  }
  const sensitiveNames: string[] = [];
  for (const name of url.searchParams.keys()) {
    if (SENSITIVE_PARAMS.test(name) && !sensitiveNames.includes(name)) sensitiveNames.push(name);
  }
  if (sensitiveNames.length) {
    add("warning", "sensitive_query_params", `Query carries sensitive-looking parameter(s): ${sensitiveNames.slice(0, 10).join(", ")}. Values are redacted here; treat the original link as a secret.`);
  }
  if (/%2e%2e|%252e/i.test(url.pathname)) {
    add("warning", "encoded_traversal", "Path contains encoded dot segments (traversal or double-encoding attempt).");
  }
  if (url.hash && /(token|password|secret)/i.test(url.hash)) {
    add("warning", "sensitive_fragment", "Fragment looks like it carries a token or secret.");
  }
  if (trimmed.length > 500) {
    add("info", "long_url", `URL is ${trimmed.length} characters; long URLs can hide the meaningful parts.`);
  }

  const redacted = new URL(url.href);
  if (redacted.password) redacted.password = "redacted";
  for (const name of [...redacted.searchParams.keys()]) {
    if (SENSITIVE_PARAMS.test(name)) redacted.searchParams.set(name, "redacted");
  }
  const weights = { info: 2, warning: 15, high: 35, critical: 60 } as const;
  const score = Math.min(100, findings.reduce((sum, finding) => sum + weights[finding.severity], 0));
  const verdict = findings.some((finding) => finding.severity === "critical" || finding.severity === "high")
    ? "unsafe"
    : findings.some((finding) => finding.severity === "warning")
      ? "caution"
      : "likely_safe";
  return {
    valid: true,
    verdict,
    score,
    normalized_url: redacted.href.slice(0, URL_MAX_CHARS),
    scheme,
    host: host || null,
    fetched: false,
    note: "Static analysis only: the URL was not fetched, resolved, or reputation-checked, so a likely_safe verdict cannot confirm the destination or its content.",
    findings: capFindings(findings),
  };
}
export const urlSafetyCheckTool = makeFreeTool(urlSafetyCheckManifest, executeUrlSafetyCheck);

export const developerPackTools = [
  jwtDecodeTool,
  regexTestTool,
  textDiffTool,
  cronExplainTool,
  csvJsonConvertTool,
  urlSafetyCheckTool,
];
