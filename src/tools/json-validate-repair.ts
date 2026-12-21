import {
  freeManifest,
  freeQuote,
  makeFreeTool,
  requireFreeText,
} from "./free-shared";
import type { ToolManifest } from "./types";

// Deterministic JSON validation with a fixed repair pipeline. Repairs only
// fix syntax (fences, comments, single quotes, unquoted keys, Python
// literals, trailing commas, truncated closers, trailing garbage); values
// are never invented. If the result still does not parse, the tool reports
// valid:false with the repairs it attempted instead of guessing further.

export const jsonValidateRepairManifest: ToolManifest = freeManifest({
  id: "json_validate_repair",
  family: "documents",
  title: "Validate and repair JSON",
  description:
    "Free JSON check with deterministic syntax repairs: markdown fences, comments, single quotes, unquoted keys, True/False/None literals, trailing commas, missing closing brackets, and trailing garbage. Reports every repair applied.",
  taskKeywords: ["json", "validate", "repair", "fix", "parse", "syntax"],
  input: {
    text: "JSON text, maximum 50,000 characters, nesting depth 100, 10,000 nodes (json accepted as an alias)",
  },
  output: {
    valid: "Boolean: the (possibly repaired) text parses as JSON",
    repaired: "Boolean: any repair was needed",
    repairs: "Repair steps applied, in order",
    value: "Parsed value, or null when invalid",
    json: "Pretty-printed JSON, or null when invalid",
    error: "Parse error when invalid, otherwise null",
  },
});

// Bounded-input caps, checked iteratively after JSON.parse so deeply
// nested or node-heavy input cannot blow the stack in JSON.stringify or
// amplify into an unbounded pretty-printed response. The 50,000-character
// input cap alone allows ~25,000 nesting levels or nodes.
export const JSON_MAX_DEPTH = 100;
export const JSON_MAX_NODES = 10_000;
export const JSON_MAX_STRING_CHARS = 50_000;
// Repairs may expand the text (quoted keys, escaped quotes, added closers);
// bound the candidate too so the repair path stays proportional to the input.
const JSON_MAX_REPAIRED_CHARS = 150_000;

/**
 * Return an error message when a parsed value exceeds the depth, node, or
 * total string caps, otherwise null. Iterative with early exit: nodes are
 * counted as they are queued, so the work stack never exceeds the node cap.
 * Object keys count as nodes and toward the string total.
 */
export function jsonBoundsError(value: unknown): string | null {
  let nodes = 0;
  let stringChars = 0;
  const countNode = (): boolean => {
    nodes += 1;
    return nodes <= JSON_MAX_NODES;
  };
  if (!countNode()) return `invalid JSON: node count exceeds ${JSON_MAX_NODES.toLocaleString("en-US")}`;
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 1 }];
  while (stack.length) {
    const { value: current, depth } = stack.pop() as { value: unknown; depth: number };
    if (typeof current === "string") {
      stringChars += current.length;
      if (stringChars > JSON_MAX_STRING_CHARS) {
        return `invalid JSON: total string length exceeds ${JSON_MAX_STRING_CHARS.toLocaleString("en-US")} characters`;
      }
    } else if (Array.isArray(current)) {
      if (depth > JSON_MAX_DEPTH) return `invalid JSON: nesting depth exceeds ${JSON_MAX_DEPTH}`;
      for (const item of current) {
        if (!countNode()) return `invalid JSON: node count exceeds ${JSON_MAX_NODES.toLocaleString("en-US")}`;
        stack.push({ value: item, depth: depth + 1 });
      }
    } else if (current !== null && typeof current === "object") {
      if (depth > JSON_MAX_DEPTH) return `invalid JSON: nesting depth exceeds ${JSON_MAX_DEPTH}`;
      for (const [key, item] of Object.entries(current)) {
        if (!countNode()) return `invalid JSON: node count exceeds ${JSON_MAX_NODES.toLocaleString("en-US")}`;
        stringChars += key.length;
        if (stringChars > JSON_MAX_STRING_CHARS) {
          return `invalid JSON: total string length exceeds ${JSON_MAX_STRING_CHARS.toLocaleString("en-US")} characters`;
        }
        if (!countNode()) return `invalid JSON: node count exceeds ${JSON_MAX_NODES.toLocaleString("en-US")}`;
        stack.push({ value: item, depth: depth + 1 });
      }
    }
  }
  return null;
}

function invalidResult(repairs: string[], error: string): Record<string, unknown> {
  return { valid: false, repaired: false, repairs, value: null, json: null, error };
}

/** Apply fn to the parts of text that are outside double-quoted strings. */
function mapOutsideStrings(text: string, fn: (chunk: string) => string): string {
  let out = "";
  let chunk = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"') {
      out += fn(chunk);
      chunk = "";
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") j += 2;
        else if (text[j] === '"') {
          j += 1;
          break;
        } else j += 1;
      }
      out += text.slice(i, j);
      i = j;
    } else {
      chunk += text[i];
      i += 1;
    }
  }
  return out + fn(chunk);
}

function removeComments(text: string): string {
  return mapOutsideStrings(text, (chunk) =>
    chunk.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, ""),
  );
}

function convertSingleQuotes(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      // Copy the double-quoted string verbatim.
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") j += 2;
        else if (text[j] === '"') {
          j += 1;
          break;
        } else j += 1;
      }
      out += text.slice(i, j);
      i = j;
    } else if (char === "'") {
      let j = i + 1;
      let content = "";
      while (j < text.length && text[j] !== "'") {
        if (text[j] === "\\" && j + 1 < text.length) {
          const next = text[j + 1];
          content += next === "'" ? "'" : text.slice(j, j + 2);
          j += 2;
        } else if (text[j] === '"') {
          content += '\\"';
          j += 1;
        } else if (text[j] === "\n") {
          content += "\\n";
          j += 1;
        } else {
          content += text[j];
          j += 1;
        }
      }
      out += `"${content}"`;
      i = j < text.length ? j + 1 : j;
    } else {
      out += char;
      i += 1;
    }
  }
  return out;
}

/** Close an unterminated string/brackets, or drop garbage after the value. */
function balance(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let started = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (char === "\\") i += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      started = true;
    } else if (char === "{" || char === "[") {
      stack.push(char === "{" ? "}" : "]");
      started = true;
    } else if (char === "}" || char === "]") {
      if (stack.length && stack[stack.length - 1] === char) stack.pop();
      if (started && stack.length === 0 && text.slice(i + 1).trim()) {
        return text.slice(0, i + 1); // trailing garbage after top-level value
      }
    }
  }
  let out = text;
  if (inString) out += '"';
  while (stack.length) out += stack.pop();
  return out;
}

const REPAIR_STEPS: Array<{ name: string; apply: (text: string) => string }> = [
  { name: "strip_bom", apply: (t) => t.replace(/^\uFEFF/, "") },
  {
    name: "strip_code_fence",
    apply: (t) => t.replace(/^\s*```(?:json)?[ \t]*\r?\n?/i, "").replace(/\r?\n?\s*```\s*$/, ""),
  },
  { name: "smart_quotes", apply: (t) => t.replace(/[\u201C\u201D]/g, '"') },
  { name: "remove_comments", apply: removeComments },
  { name: "single_to_double_quotes", apply: convertSingleQuotes },
  {
    name: "quote_unquoted_keys",
    apply: (t) =>
      mapOutsideStrings(t, (chunk) =>
        chunk.replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$-]*)(\s*:)/g, '$1"$2"$3'),
      ),
  },
  {
    name: "normalize_literals",
    apply: (t) =>
      mapOutsideStrings(t, (chunk) =>
        chunk
          .replace(/\bTrue\b/g, "true")
          .replace(/\bFalse\b/g, "false")
          .replace(/\b(?:None|undefined|NaN)\b/g, "null")
          .replace(/-?\bInfinity\b/g, "null"),
      ),
  },
  {
    name: "remove_trailing_commas",
    apply: (t) => mapOutsideStrings(t, (chunk) => chunk.replace(/,(\s*[}\]])/g, "$1")),
  },
  { name: "balance_brackets", apply: balance },
];

export async function executeJsonValidateRepair(
  input: Record<string, unknown>,
): Promise<unknown> {
  const field = typeof input.text === "string" && input.text.trim() ? "text" : "json";
  const text = requireFreeText(input, field);

  try {
    const value: unknown = JSON.parse(text);
    const boundsError = jsonBoundsError(value);
    if (boundsError) return invalidResult([], boundsError);
    return { valid: true, repaired: false, repairs: [], value, json: JSON.stringify(value, null, 2), error: null };
  } catch {
    // Fall through to the repair pipeline.
  }

  let candidate = text;
  const repairs: string[] = [];
  for (const step of REPAIR_STEPS) {
    const next = step.apply(candidate);
    if (next !== candidate) repairs.push(step.name);
    candidate = next;
    if (candidate.length > JSON_MAX_REPAIRED_CHARS) {
      return invalidResult(
        repairs,
        `invalid JSON after repairs: repaired text exceeds ${JSON_MAX_REPAIRED_CHARS.toLocaleString("en-US")} characters`,
      );
    }
  }

  try {
    const value: unknown = JSON.parse(candidate);
    const boundsError = jsonBoundsError(value);
    if (boundsError) return invalidResult(repairs, boundsError);
    return {
      valid: true,
      repaired: repairs.length > 0,
      repairs,
      value,
      json: JSON.stringify(value, null, 2),
      error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "invalid JSON";
    const position = message.match(/position (\d+)/);
    return invalidResult(
      repairs,
      position ? `invalid JSON at position ${position[1]} after repairs` : "invalid JSON after repairs",
    );
  }
}

export const quoteJsonValidateRepair = freeQuote;
export const jsonValidateRepairTool = makeFreeTool(
  jsonValidateRepairManifest,
  executeJsonValidateRepair,
);
export {
  jsonValidateRepairManifest as manifest,
  executeJsonValidateRepair as execute,
  quoteJsonValidateRepair as quote,
};
