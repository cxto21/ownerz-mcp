import { OwnerzValidationError } from "./errors.ts";

export function assertBaseUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new OwnerzValidationError("baseUrl must be a valid URL"); }
  const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new OwnerzValidationError("baseUrl must use https (http only for localhost)");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new OwnerzValidationError("baseUrl must be an origin without credentials, query or fragment");
  }
  return url.origin;
}
export function assertPositiveInteger(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) throw new OwnerzValidationError(`${field} must be a positive integer`);
  return value;
}
export function assertId(value: string, field: string): string {
  if (!value || value.length > 256 || /[\u0000-\u001f\u007f/]/.test(value)) {
    throw new OwnerzValidationError(`${field} is invalid`);
  }
  return value;
}
export const PLATFORM_CAP_CHOICES = [0, 100, 500, 1000, 5000, 10000] as const;
export function assertCapChoice(value: number): number {
  if (!(PLATFORM_CAP_CHOICES as readonly number[]).includes(value)) {
    throw new OwnerzValidationError(`spending_cap_credits must be one of ${PLATFORM_CAP_CHOICES.join(", ")}`);
  }
  return value;
}
