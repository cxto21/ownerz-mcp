import {
  dedupeSpans,
  FREE_MAX_SPANS,
  freeManifest,
  freeQuote,
  makeFreeTool,
  requireFreeText,
  summarizeFindings,
  type SpanMatch,
} from "./free-shared";
import type { ToolManifest } from "./types";

// Detects common credential shapes in text. Findings carry only the type,
// line, column, and length of each match: secret values are never echoed,
// logged, or included in errors.

export const secretScanManifest: ToolManifest = freeManifest({
  id: "secret_scan",
  family: "documents",
  title: "Secret scan",
  description:
    "Free scan for common leaked credentials (private keys, cloud and provider API keys, tokens, JWTs, bearer/basic auth, and secret-looking assignments). Reports type and location only; values are never returned.",
  taskKeywords: ["secret", "scan", "api key", "token", "credential", "leak", "password"],
  input: { text: "Plain text, maximum 50,000 characters" },
  output: {
    clean: "Boolean: no secrets detected",
    total: "Total findings",
    counts: "Findings by type",
    findings: "Type, line, column, and length per finding (no values)",
    truncated: "Boolean: findings list capped at 200",
  },
});

interface SecretPattern {
  type: string;
  pattern: RegExp;
  priority: number;
  /** Capture group holding the secret span; defaults to the whole match. */
  group?: number;
  /** Reject a match whose secret value looks like a placeholder. */
  rejectPlaceholder?: boolean;
}

const PATTERNS: SecretPattern[] = [
  { type: "private_key_block", pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g, priority: 100 },
  { type: "ownerz_key", pattern: /\bownerz(?:_[a-z]+)*_[A-Za-z0-9_-]{16,}\b/g, priority: 95 },
  { type: "github_token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g, priority: 90 },
  { type: "gitlab_token", pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g, priority: 90 },
  { type: "slack_token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, priority: 90 },
  { type: "stripe_key", pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, priority: 90 },
  { type: "anthropic_key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, priority: 90 },
  { type: "openai_style_key", pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g, priority: 80 },
  { type: "google_api_key", pattern: /\bAIza[A-Za-z0-9_-]{35}\b/g, priority: 90 },
  { type: "aws_access_key_id", pattern: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g, priority: 90 },
  { type: "jwt", pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, priority: 85 },
  { type: "bearer_token", pattern: /\bBearer\s+([A-Za-z0-9._~+/=-]{16,})/gi, priority: 70, group: 1, rejectPlaceholder: true },
  { type: "url_password", pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:([^\s/@]{3,})@/gi, priority: 70, group: 1, rejectPlaceholder: true },
  {
    type: "secret_assignment",
    pattern:
      /\b(?:api[_-]?key|secret(?:[_-]?key)?|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret|password|passwd|pwd)\b\s*[:=]\s*["']?([^\s"']{8,128})["']?/gi,
    priority: 50,
    group: 1,
    rejectPlaceholder: true,
  },
];

const PLACEHOLDER =
  /^(?:x+|\*+|\.+|example|sample|placeholder|changeme|change-me|your[-_].*|<[^>]*>|\$\{[^}]*\}|null|undefined|true|false|none|redacted|test|demo|dummy|fake|todo)$/i;

function isPlaceholder(value: string): boolean {
  const v = value.trim().replace(/["',;]+$/, "");
  return PLACEHOLDER.test(v) || /example|placeholder|changeme/i.test(v);
}

export async function executeSecretScan(input: Record<string, unknown>): Promise<unknown> {
  const text = requireFreeText(input);
  const spans: SpanMatch[] = [];
  for (const { type, pattern, priority, group, rejectPlaceholder } of PATTERNS) {
    pattern.lastIndex = 0;
    let accepted = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      // Advance past a zero-length match before any continue, so a pattern
      // that can match empty text can never spin in place.
      if (match[0].length === 0) {
        pattern.lastIndex += 1;
        continue;
      }
      const value = group ? match[group] : match[0];
      if (!value) continue;
      if (rejectPlaceholder && isPlaceholder(value)) continue;
      const index = group ? match.index + match[0].indexOf(value) : match.index;
      spans.push({ type, index, length: value.length, priority });
      accepted += 1;
      // Per-pattern cap: unreachable within the 50,000-character input
      // limit, but bounds span memory if that limit ever grows. Match
      // lengths themselves are bounded by that same input limit, and the
      // prefix-anchored patterns scan each character a bounded number of
      // times, so no per-pattern length cap is needed to stay linear.
      if (accepted >= FREE_MAX_SPANS) break;
    }
  }
  const summary = summarizeFindings(text, dedupeSpans(spans), (span, location) => ({
    type: span.type,
    ...location,
  }));
  return { clean: summary.total === 0, ...summary };
}

export const quoteSecretScan = freeQuote;
export const secretScanTool = makeFreeTool(secretScanManifest, executeSecretScan);
export { secretScanManifest as manifest, executeSecretScan as execute, quoteSecretScan as quote };
