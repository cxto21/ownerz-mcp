import { OwnerzError } from "../types";
import type { ToolManifest, ToolModule } from "./types";

// Shared helpers for the free (zero-credit) hosted tools. Free tools are
// deterministic, run in the sandbox on ephemeral plaintext like the other
// hosted document tools, and enforce smaller input limits than paid tools.

export const FREE_MAX_TEXT = 50_000;
export const FREE_MAX_IMAGE_BYTES = 2_000_000;
export const FREE_MAX_RECEIPT_CHARS = 32_768;
export const FREE_MAX_FINDINGS = 200;

export interface FreeToolModule extends ToolModule {
  manifest: ToolManifest;
  run: (input: Record<string, unknown>) => Promise<unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
  quote: (input: Record<string, unknown>) => number;
}

type ManifestPartial = Pick<
  ToolManifest,
  "id" | "family" | "title" | "description" | "taskKeywords" | "input" | "output"
>;

export function freeManifest(partial: ManifestPartial): ToolManifest {
  return {
    ...partial,
    baseCredits: 0,
    variableUnit: "call",
    variableCredits: 0,
    execution: "hosted",
    availability: "live",
    privacyLevel: "sandbox",
    contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry",
    transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
  };
}

export function freeQuote(): number {
  return 0;
}

export function makeFreeTool(
  manifest: ToolManifest,
  execute: (input: Record<string, unknown>) => Promise<unknown>,
): FreeToolModule {
  return { manifest, run: execute, execute, quote: freeQuote };
}

export function requireFreeText(
  input: Record<string, unknown>,
  field = "text",
  max = FREE_MAX_TEXT,
): string {
  const value = input[field];
  if (typeof value !== "string" || !value.trim()) {
    throw new OwnerzError("invalid_input", `${field} is required`);
  }
  if (value.length > max) {
    throw new OwnerzError("input_too_large", `${field} exceeds ${max.toLocaleString("en-US")} characters`, 413);
  }
  return value;
}

export interface FindingLocation {
  line: number;
  column: number;
  length: number;
}

/** 1-based line/column of a character index. Never includes the matched value. */
export function locationAt(text: string, index: number, length: number): FindingLocation {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, column: index - lineStart + 1, length };
}

export interface SpanMatch {
  type: string;
  index: number;
  length: number;
  priority: number;
}

/**
 * Drop overlapping matches, keeping the higher-priority (then longer) span,
 * so one value is reported once under its most specific type.
 */
export function dedupeSpans(matches: SpanMatch[]): SpanMatch[] {
  const sorted = [...matches].sort(
    (a, b) => b.priority - a.priority || b.length - a.length || a.index - b.index,
  );
  const kept: SpanMatch[] = [];
  for (const match of sorted) {
    const end = match.index + match.length;
    if (kept.some((k) => match.index < k.index + k.length && k.index < end)) continue;
    kept.push(match);
  }
  return kept.sort((a, b) => a.index - b.index);
}

export function summarizeFindings<T extends { type: string }>(
  text: string,
  spans: SpanMatch[],
  build: (span: SpanMatch, location: FindingLocation) => T,
): { total: number; counts: Record<string, number>; findings: T[]; truncated: boolean } {
  const counts: Record<string, number> = {};
  for (const span of spans) counts[span.type] = (counts[span.type] ?? 0) + 1;
  const findings = spans
    .slice(0, FREE_MAX_FINDINGS)
    .map((span) => build(span, locationAt(text, span.index, span.length)));
  return { total: spans.length, counts, findings, truncated: spans.length > FREE_MAX_FINDINGS };
}
