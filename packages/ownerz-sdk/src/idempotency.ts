import { OwnerzValidationError } from "./errors.ts";

export interface RequestOptions {
  idempotencyKey?: string;
  signal?: AbortSignal;
}
export function newIdempotencyKey(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ? `idem_${uuid.replaceAll("-", "")}` : `idem_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}
export function assertIdempotencyKey(value: string): string {
  if (!value || value.length > 128) {
    throw new OwnerzValidationError("idempotency_key must be a string of at most 128 characters");
  }
  return value;
}
