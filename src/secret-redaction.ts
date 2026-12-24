// Secret redaction for every surface a session key could escape through:
// provider errors, model answers, tool arguments/results, structured logs,
// and error responses. Exact-value removal plus generic bearer/field
// patterns, so a provider or model echoing the key back cannot export it.
//
// Bounded by design: input is capped before any pattern runs (a longer
// text is truncated, never passed through unredacted), the secret list is
// capped, and every pattern is linear-ish over the capped input. This is
// defense in depth, not a guarantee: callers still bound and validate
// their own inputs and outputs, and secrets are never logged or stored.

export const REDACTED = "[redacted]";

/** Hard cap on text processed in one call; longer input is truncated. */
export const MAX_REDACT_CHARS = 65_536;
const MAX_SECRETS = 8;
const MAX_SECRET_CHARS = 1_024;

const FIELD_NAMES =
  "lumo_api_key|api_key|apikey|api-key|x-api-key|x-ownerz-publishable-key|access_token|refresh_token|id_token|authorization|client_secret|private_key|password|secret_key|webhook_secret|publishable_key|code_verifier|secret|token";

interface RedactionPattern {
  pattern: RegExp;
  replace: (match: string, ...groups: string[]) => string;
}

const GENERIC_PATTERNS: RedactionPattern[] = [
  // PEM private-key blocks, whole block out.
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z ]*PRIVATE KEY-----/g,
    replace: () => REDACTED,
  },
  // Authorization: Bearer <token> / Basic <base64>, quoted or bare.
  {
    pattern: /\b(Bearer|Basic)\s+["']?[A-Za-z0-9._~+/=-]{8,}["']?/gi,
    replace: (_match, scheme) => `${scheme} ${REDACTED}`,
  },
  // JSON fields carrying a credential under a known name.
  {
    pattern: new RegExp(`("(?:${FIELD_NAMES})"\\s*:\\s*")[^"]*(")`, "gi"),
    replace: (_match, prefix, suffix) => `${prefix}${REDACTED}${suffix}`,
  },
  // Header-style lines: authorization: <value>, x-api-key = <value>.
  // Bearer/Basic values are already gone by the time this runs.
  {
    pattern: /\b(authorization|x-api-key|api-key)(\s*[:=]\s*)["']?[^\s"',}]{4,}["']?/gi,
    replace: (_match, name, separator) => `${name}${separator}${REDACTED}`,
  },
  // Form / query fields carrying a credential under a known name.
  {
    pattern: new RegExp(`\\b(${FIELD_NAMES})=([^\\s&"']+)`, "gi"),
    replace: (_match, name) => `${name}=${REDACTED}`,
  },
  // Well-known credential shapes, even without a field name around them.
  {
    pattern:
      /\b(?:sk-(?:live|test|proj)-|sk_live_|rk_live_|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}/g,
    replace: () => REDACTED,
  },
  // Ownerz Platform credential shapes (secret, session, auth code,
  // webhook secret, and publishable key identifiers).
  {
    pattern: /\bow_(?:sk_test|pk_test|sess|code|whsec)_[A-Za-z0-9_-]{8,}/g,
    replace: () => REDACTED,
  },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replace: () => REDACTED },
  // JWTs (three base64url segments, header segment starts with eyJ).
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replace: () => REDACTED,
  },
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Encoded echoes of the same value: URL, JSON-string, and base64 forms. */
function secretVariants(secret: string): string[] {
  const variants = new Set<string>([secret]);
  const encoded = encodeURIComponent(secret);
  if (encoded !== secret) variants.add(encoded);
  const jsonEscaped = JSON.stringify(secret).slice(1, -1);
  if (jsonEscaped !== secret) variants.add(jsonEscaped);
  try {
    // btoa exists in Workers and Node; it throws on non-Latin-1 input.
    const base64 = btoa(secret);
    if (base64.length >= 8) {
      variants.add(base64);
      variants.add(base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    }
  } catch {
    // Non-Latin-1 secret: no base64 echo form to chase.
  }
  return [...variants];
}

function usableSecrets(secrets: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const secret of secrets.slice(0, MAX_SECRETS)) {
    if (typeof secret !== "string" || !secret || secret.length > MAX_SECRET_CHARS) continue;
    seen.add(secret);
  }
  return [...seen];
}

export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = String(text ?? "").slice(0, MAX_REDACT_CHARS);
  for (const secret of usableSecrets(secrets)) {
    for (const variant of secretVariants(secret)) {
      if (variant.length >= 4) {
        out = out.split(variant).join(REDACTED);
      } else if (variant === secret) {
        // A very short secret is redacted as a standalone token only, so
        // an echoed key is removed without mangling every word that
        // happens to contain those characters.
        const boundary = new RegExp(
          `(^|[^A-Za-z0-9_-])${escapeRegExp(variant)}(?=$|[^A-Za-z0-9_-])`,
          "g",
        );
        out = out.replace(boundary, `$1${REDACTED}`);
      }
    }
  }
  for (const { pattern, replace } of GENERIC_PATTERNS) {
    out = out.replace(pattern, replace as (substring: string, ...args: unknown[]) => string);
  }
  return out;
}

export function containsSecret(text: string, secrets: readonly string[]): boolean {
  const haystack = String(text ?? "").slice(0, MAX_REDACT_CHARS);
  return usableSecrets(secrets).some((secret) => {
    if (secret.length >= 4) return haystack.includes(secret);
    return new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegExp(secret)}(?=$|[^A-Za-z0-9_-])`).test(haystack);
  });
}
