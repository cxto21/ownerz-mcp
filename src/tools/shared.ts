import { OwnerzError } from "../types";

export const MAX_TEXT = 100_000;

export function requireText(input: Record<string, unknown>): string {
  const text = String(input.text ?? "");
  if (!text.trim()) throw new OwnerzError("invalid_input", "text is required");
  if (text.length > MAX_TEXT) throw new OwnerzError("input_too_large", "text exceeds 100,000 characters", 413);
  return text;
}
