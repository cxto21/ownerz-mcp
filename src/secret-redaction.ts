// Secret redaction for every surface a session key could escape through:
// provider errors, model answers, tool arguments/results, structured logs,
// and error responses. Exact-value removal plus generic bearer/field
// patterns, so a provider or model echoing the key back cannot export it.

export const REDACTED = "[redacted]";

const GENERIC_PATTERNS: RegExp[] = [
  // Authorization: Bearer <token> / Bearer <token>
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  // JSON / form fields carrying a key under a known name.
  /("(?:lumo_api_key|api_key|apikey|access_token|refresh_token|authorization)"\s*:\s*")[^"]*(")/gi,
  /\b(lumo_api_key|api_key|access_token|refresh_token)=[^\s&"']+/gi,
];

export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = String(text ?? "");
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    out = out.split(secret).join(REDACTED);
    // URL-encoded and JSON-escaped echoes of the same value.
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) out = out.split(encoded).join(REDACTED);
  }
  for (const pattern of GENERIC_PATTERNS) {
    out = out.replace(pattern, (match, prefix, suffix) =>
      typeof prefix === "string" && typeof suffix === "string"
        ? `${prefix}${REDACTED}${suffix}`
        : match.toLowerCase().startsWith("bearer")
          ? `Bearer ${REDACTED}`
          : `${prefix}=${REDACTED}`);
  }
  return out;
}

export function containsSecret(text: string, secrets: readonly string[]): boolean {
  return secrets.some((secret) => secret.length >= 4 && text.includes(secret));
}
