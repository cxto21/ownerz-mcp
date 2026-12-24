import { OwnerzValidationError } from "./errors.ts";

export type OwnerzKeyKind = "publishable" | "secret" | "session" | "webhook_secret" | "auth_code";
export interface ParsedOwnerzKey {
  kind: OwnerzKeyKind;
  environment: "test";
  network: "starknet-sepolia";
  prefix: string;
}
const PATTERNS: Array<[OwnerzKeyKind, RegExp, string]> = [
  ["publishable", /^ow_pk_test_[A-Za-z0-9_-]{16,200}$/, "ow_pk_test_"],
  ["secret", /^ow_sk_test_[A-Za-z0-9_-]{16,200}$/, "ow_sk_test_"],
  ["session", /^ow_sess_[A-Za-z0-9_-]{16,200}$/, "ow_sess_"],
  ["webhook_secret", /^ow_whsec_[A-Za-z0-9_-]{16,200}$/, "ow_whsec_"],
  ["auth_code", /^ow_code_[A-Za-z0-9_-]{16,200}$/, "ow_code_"],
];
export function parseOwnerzKey(value: string): ParsedOwnerzKey {
  for (const [kind, pattern, prefix] of PATTERNS) {
    if (pattern.test(value)) {
      return { kind, environment: "test", network: "starknet-sepolia", prefix: value.slice(0, 15) };
    }
  }
  throw new OwnerzValidationError("Expected an Ownerz Platform test credential (ow_pk_test_, ow_sk_test_, ow_sess_, ow_whsec_ or ow_code_)");
}
function assertKind(value: string, kind: OwnerzKeyKind, label: string): ParsedOwnerzKey {
  const parsed = parseOwnerzKey(value);
  if (parsed.kind !== kind) throw new OwnerzValidationError(`Expected a ${label}`);
  return parsed;
}
export const assertPublishableKey = (value: string) => assertKind(value, "publishable", "publishable key (ow_pk_test_...)");
export const assertSecretKey = (value: string) => assertKind(value, "secret", "secret key (ow_sk_test_...)");
export const assertSessionToken = (value: string) => assertKind(value, "session", "Connect session token (ow_sess_...)");
export const assertWebhookSecret = (value: string) => assertKind(value, "webhook_secret", "webhook secret (ow_whsec_...)");
export const assertAuthCode = (value: string) => assertKind(value, "auth_code", "authorization code (ow_code_...)");
