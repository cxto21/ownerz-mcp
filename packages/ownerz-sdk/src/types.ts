export type PlatformScope =
  | "platform:read" | "connect:start" | "connect:exchange" | "billing:charge"
  | "storage:read" | "storage:write" | "channels:create" | "payments:create"
  | "unlocks:create" | "entitlements:read" | "entitlements:write";
export type BillingMode = "developer" | "user" | "hybrid";
export interface ProductView {
  product_id: string; slug: string; name: string; status: string;
  network: "starknet-sepolia"; testnet_only: true; billing_mode: BillingMode;
  credential_kind: "publishable" | "secret" | "session"; scopes: string[];
  [key: string]: unknown;
}
export interface ChargeInput {
  credits: number; idempotency_key?: string; subject?: string;
  kind?: string; reference_id?: string; description?: string;
  [key: string]: unknown;
}
export interface ChargeResult {
  operation_id: string; status: "settled" | "refunded"; billing_mode: string;
  credits: number; developer_credits: number; user_credits: number; replayed: boolean;
}
export interface StorageQuoteInput { size_bytes: number; retention_days?: number }
export interface StorageQuote {
  size_bytes: number; retention_days: number; credits: number;
  usd_reference: number; pricing: string; network: string;
}
export interface StoragePutInput {
  key: string; value?: string; value_base64?: string; namespace?: string;
  subject?: string; retention_days?: number; content_type?: string; idempotency_key?: string;
  [key: string]: unknown;
}
export interface StorageObject {
  namespace: string; key: string; size_bytes: number; content_type: string;
  expires_at: number; updated_at?: number; value_base64?: string;
  credits_charged?: number; replayed?: boolean; billing?: unknown;
}
export interface PrimitiveInput {
  idempotency_key?: string; subject?: string; [key: string]: unknown;
}
export interface PrimitiveResult {
  platform_billing: Record<string, unknown>; already_created?: boolean;
  credits_charged?: number; [key: string]: unknown;
}
export interface EntitlementGrantInput {
  entitlement_key: string; subject?: string; metadata?: Record<string, unknown>;
  expires_in_seconds?: number;
}
export interface EntitlementResult {
  subject: string | null; entitlement_key: string; status: string;
  expires_at?: number | null; replayed?: boolean;
}
export interface EntitlementCheck {
  subject: string | null; entitlement_key: string; entitled: boolean;
  metadata?: Record<string, unknown>; expires_at?: number | null;
}
export interface ConnectExchangeInput {
  code: string; code_verifier: string; redirect_uri: string;
}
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
export type WebhookEventType =
  | "connect.session_created" | "billing.charged" | "billing.refunded"
  | "channel.created" | "payment_request.created" | "unlock.created"
  | "entitlement.granted" | "entitlement.revoked";
export interface WebhookEvent<T = Record<string, unknown>> {
  type?: WebhookEventType; event_type?: WebhookEventType; data?: T;
  [key: string]: unknown;
}
