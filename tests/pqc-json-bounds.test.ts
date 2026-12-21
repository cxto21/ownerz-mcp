import { describe, expect, it } from "vitest";
import {
  executeJsonValidateRepair,
  JSON_MAX_DEPTH,
  JSON_MAX_NODES,
  JSON_MAX_STRING_CHARS,
  jsonBoundsError,
} from "../src/tools/json-validate-repair";

// Bounded-input negative vectors: the 50,000-character input cap alone
// allows ~25,000 nesting levels or nodes, which must fail closed instead
// of blowing the stack or amplifying the pretty-printed response.

interface JsonResult {
  valid: boolean;
  repaired: boolean;
  repairs: string[];
  value: unknown;
  json: unknown;
  error: string | null;
}

const run = async (text: string): Promise<JsonResult> =>
  (await executeJsonValidateRepair({ text })) as JsonResult;

const nestedArrays = (depth: number): string =>
  `${"[".repeat(depth)}${"]".repeat(depth)}`;

describe("json_validate_repair bounded inputs", () => {
  it("accepts nesting exactly at the depth cap", async () => {
    const result = await run(nestedArrays(JSON_MAX_DEPTH));
    expect(result.valid).toBe(true);
    expect(result.error).toBeNull();
  });

  it("rejects nesting past the depth cap", async () => {
    const result = await run(nestedArrays(JSON_MAX_DEPTH + 1));
    expect(result.valid).toBe(false);
    expect(result.repaired).toBe(false);
    expect(result.value).toBeNull();
    expect(result.json).toBeNull();
    expect(result.error).toContain("nesting depth exceeds");
  });

  it("rejects extreme nesting without crashing", async () => {
    // 20,000 levels fits the character cap; parse or the bounds check
    // must reject it as invalid rather than throw.
    const result = await run(nestedArrays(20_000));
    expect(result.valid).toBe(false);
    expect(result.value).toBeNull();
    expect(result.error).toContain("invalid JSON");
  });

  it("rejects deep nesting reached through the repair path", async () => {
    // Truncated openers are closed by balance_brackets, then bounded.
    const result = await run("[".repeat(JSON_MAX_DEPTH + 50));
    expect(result.valid).toBe(false);
    expect(result.repairs).toContain("balance_brackets");
    expect(result.error).toContain("nesting depth exceeds");
  });

  it("accepts a node count exactly at the cap", async () => {
    // Root array plus JSON_MAX_NODES - 1 scalar items.
    const text = `[${"0,".repeat(JSON_MAX_NODES - 2)}0]`;
    const result = await run(text);
    expect(result.valid).toBe(true);
    expect(result.error).toBeNull();
  });

  it("rejects a huge node count", async () => {
    const text = `[${"0,".repeat(JSON_MAX_NODES)}0]`;
    const result = await run(text);
    expect(result.valid).toBe(false);
    expect(result.value).toBeNull();
    expect(result.json).toBeNull();
    expect(result.error).toContain("node count exceeds");
  });

  it("rejects a huge node count reached through the repair path", async () => {
    // Trailing comma forces the repair pipeline before the bounds check.
    const text = `[${"0,".repeat(JSON_MAX_NODES)}]`;
    const result = await run(text);
    expect(result.valid).toBe(false);
    expect(result.repairs).toContain("remove_trailing_commas");
    expect(result.error).toContain("node count exceeds");
  });

  it("counts object keys toward the node cap", () => {
    const value = Object.fromEntries(
      Array.from({ length: JSON_MAX_NODES }, (_, i) => [`k${i}`, 0]),
    );
    expect(jsonBoundsError(value)).toContain("node count exceeds");
  });

  it("rejects total string length past the cap, keys included", () => {
    // Unreachable through the 50,000-character input cap today; the checker
    // is defense in depth if that cap ever moves.
    expect(jsonBoundsError("a".repeat(JSON_MAX_STRING_CHARS + 1))).toContain(
      "total string length exceeds",
    );
    expect(jsonBoundsError({ ["k".repeat(JSON_MAX_STRING_CHARS)]: "v" })).toContain(
      "total string length exceeds",
    );
    expect(jsonBoundsError({ a: ["x", { b: 1 }] })).toBeNull();
  });

  it("still repairs ordinary broken JSON", async () => {
    const result = await run("{name: 'Ana', tags: ['a',],}");
    expect(result.valid).toBe(true);
    expect(result.repaired).toBe(true);
    expect(result.value).toEqual({ name: "Ana", tags: ["a"] });
  });
});
