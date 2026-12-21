import { OwnerzError } from "../types";
import type { ToolManifest, ToolModule } from "./types";

// Shared helpers for the free (zero-credit) hosted tools. Free tools are
// deterministic, run in the sandbox on ephemeral plaintext like the other
// hosted document tools, and enforce smaller input limits than paid tools.

export const FREE_MAX_TEXT = 50_000;
export const FREE_MAX_IMAGE_BYTES = 2_000_000;
export const FREE_MAX_RECEIPT_CHARS = 32_768;
export const FREE_MAX_FINDINGS = 200;
/**
 * Hard cap on candidate/kept spans per scan. Within the 50,000-character
 * input limit the shortest reportable span is 6 characters, so a legitimate
 * scan cannot reach this cap; it is defense in depth that keeps span
 * handling bounded if input limits are ever raised.
 */
export const FREE_MAX_SPANS = 10_000;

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
 *
 * Candidates are considered in priority order, so a plain left-to-right
 * sweep would change which span wins an overlap. Instead kept spans live
 * in a treap keyed by start index: kept spans never overlap each other, so
 * only the predecessor and successor of a candidate can overlap it, and
 * each check/insert is O(log n) expected instead of the previous O(n)
 * scan over every kept span (O(n^2) for a text full of matches).
 */
interface SpanNode {
  span: SpanMatch;
  heap: number;
  left: SpanNode | null;
  right: SpanNode | null;
}

function spanHeapPriority(span: SpanMatch): number {
  // Deterministic splitmix-style hash so treap shape does not depend on
  // insertion order (candidates arrive in priority, not index, order).
  let x = (span.index + 0x9e3779b9) ^ Math.imul(span.length + 1, 0x85ebca6b);
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  return x >>> 0;
}

/** Split into spans starting before `key` and spans starting at/after it. */
function splitSpans(root: SpanNode | null, key: number): [SpanNode | null, SpanNode | null] {
  if (!root) return [null, null];
  if (root.span.index < key) {
    const [left, right] = splitSpans(root.right, key);
    root.right = left;
    return [root, right];
  }
  const [left, right] = splitSpans(root.left, key);
  root.left = right;
  return [left, root];
}

function mergeSpans(a: SpanNode | null, b: SpanNode | null): SpanNode | null {
  if (!a) return b;
  if (!b) return a;
  if (a.heap <= b.heap) {
    a.right = mergeSpans(a.right, b);
    return a;
  }
  b.left = mergeSpans(a, b.left);
  return b;
}

function edgeSpan(root: SpanNode | null, side: "left" | "right"): SpanMatch | null {
  let node = root;
  while (node?.[side]) node = node[side];
  return node?.span ?? null;
}

export function dedupeSpans(matches: SpanMatch[]): SpanMatch[] {
  const candidates = matches
    .filter(
      (match) =>
        Number.isFinite(match.index) &&
        Number.isFinite(match.length) &&
        match.index >= 0 &&
        match.length > 0,
    )
    .sort((a, b) => b.priority - a.priority || b.length - a.length || a.index - b.index)
    .slice(0, FREE_MAX_SPANS);
  let keptRoot: SpanNode | null = null;
  const kept: SpanMatch[] = [];
  for (const match of candidates) {
    const [before, atOrAfter] = splitSpans(keptRoot, match.index);
    const predecessor = edgeSpan(before, "right");
    const successor = edgeSpan(atOrAfter, "left");
    const overlaps =
      (predecessor !== null && predecessor.index + predecessor.length > match.index) ||
      (successor !== null && successor.index < match.index + match.length);
    if (overlaps) {
      keptRoot = mergeSpans(before, atOrAfter);
    } else {
      const node: SpanNode = { span: match, heap: spanHeapPriority(match), left: null, right: null };
      keptRoot = mergeSpans(mergeSpans(before, node), atOrAfter);
      kept.push(match);
    }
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
  // One pass to index line starts, then a binary search per reported
  // finding, instead of rescanning the text from index 0 per finding.
  const lineStarts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  const locate = (span: SpanMatch): FindingLocation => {
    let lo = 0;
    let hi = lineStarts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= span.index) lo = mid + 1;
      else hi = mid;
    }
    const lineIndex = Math.max(0, lo - 1);
    return { line: lineIndex + 1, column: span.index - lineStarts[lineIndex] + 1, length: span.length };
  };
  const findings = spans.slice(0, FREE_MAX_FINDINGS).map((span) => build(span, locate(span)));
  return { total: spans.length, counts, findings, truncated: spans.length > FREE_MAX_FINDINGS };
}
