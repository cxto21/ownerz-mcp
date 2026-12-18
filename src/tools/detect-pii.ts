import {
  dedupeSpans,
  freeManifest,
  freeQuote,
  makeFreeTool,
  requireFreeText,
  summarizeFindings,
  type SpanMatch,
} from "./free-shared";
import type { ToolManifest } from "./types";

// Report-only PII detection: types, counts, and locations, never values.
// Cards must pass Luhn and IBANs must pass mod-97, which keeps order
// numbers and random digit runs from being flagged. Pair with redact_pii
// when the caller wants the text cleaned rather than reported on.

export const detectPiiManifest: ToolManifest = freeManifest({
  id: "detect_pii",
  family: "documents",
  title: "Detect personal data",
  description:
    "Free report of personal data in text: emails, phone numbers, payment cards (Luhn-checked), IBANs (mod-97-checked), US SSNs, IP addresses, and Ethereum addresses. Returns types, counts, and locations only; values are never returned.",
  taskKeywords: ["pii", "detect", "personal data", "email", "phone", "card", "iban", "privacy"],
  input: { text: "Plain text, maximum 50,000 characters" },
  output: {
    clean: "Boolean: no personal data detected",
    total: "Total findings",
    counts: "Findings by type",
    findings: "Type, line, column, and length per finding (no values)",
    truncated: "Boolean: findings list capped at 200",
  },
});

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

function ibanValid(raw: string): boolean {
  const iban = raw.replace(/\s/g, "").toUpperCase();
  if (iban.length < 15 || iban.length > 34) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const code = char >= "A" && char <= "Z" ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of code) remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
  }
  return remainder === 1;
}

function ssnValid(raw: string): boolean {
  const [area, group, serial] = raw.split("-").map(Number);
  return area >= 1 && area !== 666 && area < 900 && group >= 1 && serial >= 1;
}

interface PiiPattern {
  type: string;
  pattern: RegExp;
  priority: number;
  validate?: (value: string) => boolean;
}

const PATTERNS: PiiPattern[] = [
  { type: "email", pattern: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, priority: 90 },
  {
    type: "iban",
    pattern: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g,
    priority: 95,
    validate: ibanValid,
  },
  {
    type: "credit_card",
    pattern: /\b(?:\d[ -]?){12,18}\d\b/g,
    priority: 95,
    validate: (value) => luhnValid(value.replace(/\D/g, "")),
  },
  { type: "us_ssn", pattern: /\b\d{3}-\d{2}-\d{4}\b/g, priority: 90, validate: ssnValid },
  { type: "ethereum_address", pattern: /\b0x[0-9a-fA-F]{40}\b/g, priority: 80 },
  {
    type: "ipv4",
    pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    priority: 60,
    validate: (value) => value.split(".").every((part) => Number(part) <= 255),
  },
  // International format, or grouped national format with separators/parens.
  // Bare digit runs are left to the card/SSN patterns to avoid flagging IDs.
  { type: "phone", pattern: /\+\d{1,3}(?:[ -]?\(?\d{2,4}\)?){2,4}(?:[ -]?\d{3,4})?\b/g, priority: 50 },
  // Guards keep a grouped card/ID number from being re-reported as a phone.
  { type: "phone", pattern: /(?<!\d)(?<!\d[ -])(?:\(\d{2,4}\)[ -]?|\d{2,4}[ -])\d{3,4}[ -]\d{3,4}(?![ -]?\d)/g, priority: 50 },
];

export async function executeDetectPii(input: Record<string, unknown>): Promise<unknown> {
  const text = requireFreeText(input);
  const spans: SpanMatch[] = [];
  for (const { type, pattern, priority, validate } of PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const value = match[0];
      if (value && (!validate || validate(value))) {
        // Phone matches need a plausible digit count once separators go.
        if (type !== "phone" || (value.replace(/\D/g, "").length >= 7 && value.replace(/\D/g, "").length <= 15)) {
          spans.push({ type, index: match.index, length: value.length, priority });
        }
      }
      if (value.length === 0) pattern.lastIndex += 1;
    }
  }
  const summary = summarizeFindings(text, dedupeSpans(spans), (span, location) => ({
    type: span.type,
    ...location,
  }));
  return { clean: summary.total === 0, ...summary };
}

export const quoteDetectPii = freeQuote;
export const detectPiiTool = makeFreeTool(detectPiiManifest, executeDetectPii);
export { detectPiiManifest as manifest, executeDetectPii as execute, quoteDetectPii as quote };
