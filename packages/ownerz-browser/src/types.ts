export type ConnectScope =
  | "platform:read" | "billing:charge" | "storage:read" | "storage:write"
  | "channels:create" | "payments:create" | "unlocks:create"
  | "entitlements:read" | "entitlements:write";
export const CONNECT_SCOPES: readonly ConnectScope[] = [
  "platform:read", "billing:charge", "storage:read", "storage:write",
  "channels:create", "payments:create", "unlocks:create",
  "entitlements:read", "entitlements:write",
];
export const PLATFORM_CAP_CHOICES = [0, 100, 500, 1000, 5000, 10000] as const;
export interface ConnectSession {
  access_token: string; token_type: "Bearer"; expires_in: number; scope: string;
  subject: string; session_id: string; product_id: string;
  network: "starknet-sepolia"; spending_cap_credits: number;
}
export interface ConnectSessionInfo {
  subject: string | null; session_id: string; product_id: string;
  network: "starknet-sepolia"; scopes: string[]; spending_cap_credits: number;
  spent_credits: number; expires_at: number;
}
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface LocationLike {
  href: string;
  assign(url: string): void;
}
export class OwnerzBrowserError extends Error {
  constructor(readonly code: string, message: string) {
    super(message.replace(/\bow_(?:sk_test|pk_test|sess|code|whsec)_[A-Za-z0-9_-]{8,}/g, "[redacted]"));
    this.name = "OwnerzBrowserError";
  }
}
