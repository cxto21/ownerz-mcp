import type { Network } from "./network";

export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  /** Blind Relay per-account Durable Object (ciphertext-only job
   * relay); absent until the DO migration is deployed, routes 503. */
  BLIND_RELAY?: DurableObjectNamespace;
  /** Internal ownerz-pdf Worker (service binding, no public route)
   *  that runs unpdf/pdf.js extraction for pdf_to_text/pdf_to_markdown;
   *  absent locally/in tests, where the parser loads directly. */
  PDF_SERVICE?: { fetch(input: string, init?: RequestInit): Promise<Response> };
  /** Cloudflare Images binding; absent until remove_background is approved. */
  IMAGES?: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality?: number }): Promise<{ response(): Response }>;
      };
    };
  };
  REMOVE_BACKGROUND_ENABLED?: string;
  /** Workers AI binding; absent until ocr_image is approved. */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  OCR_ENABLED?: string;
  OCR_MODEL?: string;
  TRANSCRIBE_ENABLED?: string;
  TRANSCRIBE_MODEL?: string;
  /** Browser Rendering binding; absent until screenshot mode is approved. */
  BROWSER?: unknown;
  SCREENSHOT_ENABLED?: string;
  STARKNET_RPC_URL: string;
  STARKNET_CHAIN_ID: string;
  USDC_ADDRESS: string;
  STRK_ADDRESS?: string;
  /** Ownerz Checkout escrow contract on Starknet Sepolia; empty = payments disabled. */
  CHECKOUT_CONTRACT_ADDRESS?: string;
  /** Ownerz STRK20 anonymizer helper on Starknet Sepolia; private path gated. */
  STRK20_HELPER_ADDRESS?: string;
  /**
   * Previous Sepolia helper during a rotation. Receipt checks accept
   * intents paid through it. New quotes never use it. Empty when no
   * rotation is in flight.
   */
  STRK20_HELPER_PREVIOUS_ADDRESS?: string;
  /**
   * Marketplace CheckoutV3 Sepolia gate. Orders stay OFF unless
   * MARKETPLACE_ORDERS_ENABLED is "true"/"1". Address overrides are
   * optional (deployed Sepolia pair is the default in
   * src/marketplace-checkout-v3.ts) and are re-verified on-chain at
   * intent time. No mainnet marketplace variable exists by design.
   */
  MARKETPLACE_ORDERS_ENABLED?: string;
  MARKETPLACE_CHECKOUT_V3_SEPOLIA_ADDRESS?: string;
  MARKETPLACE_CHECKOUT_V3_SEPOLIA_HELPER_ADDRESS?: string;
  MARKETPLACE_CHECKOUT_V3_SEPOLIA_FEE_RECIPIENT_ADDRESS?: string;
  MARKETPLACE_CHECKOUT_V3_SEPOLIA_POOL_ADDRESS?: string;
  /** OwnerzSoulboundBadge contract on Starknet Sepolia; empty = badges disabled. */
  SOULBOUND_BADGE_CONTRACT_ADDRESS?: string;
  /**
   * OwnerzSoulboundBadgeV2 contract on Starknet Sepolia. Empty until
   * version 2 is deployed. Version 1 stays active while this is empty.
   * Set the address only after migration 0064 is applied.
   */
  SOULBOUND_BADGE_V2_CONTRACT_ADDRESS?: string;
  /** Official STRK20 privacy pool on Starknet Sepolia. */
  STRK20_POOL_ADDRESS?: string;
  /** Escrow beneficiary, server-side only; never returned in public responses. */
  BENEFICIARY_ADDRESS?: string;
  /** Legacy server-side alias for BENEFICIARY_ADDRESS; never a public destination. */
  TREASURY_ADDRESS?: string;
  RECEIPT_PUBLIC_KEY_JWK?: string;
  RESULT_ENCRYPTION_KEY?: string;
  RECEIPT_PRIVATE_KEY_JWK?: string;
  OWNERZ_ENVIRONMENT?: string;
  OWNERZ_KILL_SWITCH?: string;
  OWNERZ_DISABLED_OPERATIONS?: string;
  /**
   * Staged rollout gate for private top-up on mainnet. The mainnet
   * private path opens only when this is "true" and the current
   * helper version is deployed, authorized in the escrow, and set in
   * MAINNET_STRK20_HELPER_ADDRESS. Absent or any other value keeps
   * new mainnet private intents paused. Sepolia is not affected.
   * Existing paid intents verify and settle either way.
   */
  OWNERZ_MAINNET_PRIVATE_TOPUP_ENABLED?: string;
  /** Operator endpoint token (Worker secret); unset = operator routes 503. */
  OWNERZ_OPERATOR_TOKEN?: string;
  /** Alert hook: dry-run unless enabled with a valid https webhook. */
  OWNERZ_ALERTS_ENABLED?: string;
  OWNERZ_ALERT_WEBHOOK_URL?: string;
  OWNERZ_ALERT_WEBHOOK_TOKEN?: string;
  OWNERZ_SUPPORT_EMAIL?: string;
  ERC8257_CREATOR_ADDRESS?: string;
  ERC8257_IMAGES_APPROVED?: string;
  X402_ENABLED?: string;
  X402_NETWORK?: string;
  X402_PAY_TO?: string;
  X402_MAINNET_APPROVED?: string;
  /** Third-party tool revenue sharing; gated until explicitly enabled. */
  TOOL_CONTRIBUTIONS_ENABLED?: string;
  /** Privacy Bridge plan surface; execution stays gated regardless. */
  PRIVACY_BRIDGE_ENABLED?: string;
  /** Privacy Bridge mainnet approval gate. Repo config sets it true. */
  PRIVACY_BRIDGE_MAINNET_APPROVED?: string;
  /** Ownerz token-gate anonymizers on Sepolia, one instance per gate
   *  token (each pins exactly one token). The legacy single address is
   *  the STRK instance. Empty for a token = its clearance is gated. */
  TOKEN_GATE_ANONYMIZER_ADDRESS?: string;
  TOKEN_GATE_ANONYMIZER_STRK_ADDRESS?: string;
  TOKEN_GATE_ANONYMIZER_USDC_ADDRESS?: string;
  /** Turnstile is opt-in: only enforced when TURNSTILE_ENABLED is "true"/"1". */
  TURNSTILE_ENABLED?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Central Lumo key for the private-agent chat. Absent = session-key
   *  mode only; setting it is a spend decision (Ownerz pays Proton). */
  LUMO_API_KEY?: string;
  /** Season 1 Telegram community. All three unset = gated: the webhook
   *  returns an explicit gated status and no Telegram points can be
   *  earned. The bot token and webhook secret are Worker secrets loaded
   *  by the owner in Cloudflare; they never live in code, repo, or chat. */
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_GROUP_CHAT_ID?: string;
  TELEGRAM_BOT_USERNAME?: string;
  /**
   * Mainnet configuration slots. Mainnet is live under low caps.
   * See docs/deployment-truth.md for the verified state.
   */
  STARKNET_MAINNET_RPC_URL?: string;
  MAINNET_CHECKOUT_CONTRACT_ADDRESS?: string;
  MAINNET_BENEFICIARY_ADDRESS?: string;
  MAINNET_USDC_ADDRESS?: string;
  MAINNET_STRK_ADDRESS?: string;
  MAINNET_STRK20_POOL_ADDRESS?: string;
  MAINNET_STRK20_HELPER_ADDRESS?: string;
  /**
   * Previous mainnet helper during a rotation (for example helper v3
   * while v4 is current). Receipt checks accept intents paid through
   * it. New quotes never use it. Empty when no rotation is in flight.
   */
  MAINNET_STRK20_HELPER_PREVIOUS_ADDRESS?: string;
  MAINNET_ESCROW_OWNER_ADDRESS?: string;
  MAINNET_ESCROW_OPERATOR_ADDRESS?: string;
  MAINNET_SOULBOUND_BADGE_CONTRACT_ADDRESS?: string;
  /**
   * OwnerzSoulboundBadgeV2 contract on Starknet mainnet. Empty until
   * version 2 is deployed on mainnet. Badge creation on mainnet
   * stays paused while this is empty. Set the address only after
   * migration 0064 is applied.
   */
  MAINNET_SOULBOUND_BADGE_V2_CONTRACT_ADDRESS?: string;
  MAINNET_TOKEN_GATE_ANONYMIZER_STRK_ADDRESS?: string;
  MAINNET_TOKEN_GATE_ANONYMIZER_USDC_ADDRESS?: string;
  MAINNET_PRIVACY_BRIDGE_INBOUND_ANONYMIZER_ADDRESS?: string;
  MAINNET_PRIVACY_BRIDGE_OUTBOUND_ANONYMIZER_ADDRESS?: string;
}

export interface AuthContext {
  accountId: string;
  apiKeyId: string;
  walletAddress: string;
  scopes: string[];
  spendingCapCredits: number;
  /** "api_key" legacy Bearer, "oauth" MCP OAuth 2.1 token, "session" web cookie. */
  authMethod?: "api_key" | "oauth" | "session";
  /** Credential-row kind: user/trial keys are bearer keys; session/oauth
   * rows are internal backing rows and never manageable as API keys. */
  apiKeyKind?: "user" | "trial" | "session" | "oauth";
  oauthClientId?: string;
  sessionId?: string;
  sessionAuthenticatedAt?: number;
  sessionExpiresAt?: number;
  /**
   * Network this credential operates on. Defaults to starknet-sepolia
   * (see authNetwork in src/network.ts); credentials are bound to a
   * network server-side in a later Phase 0 slice, and a loose `network`
   * request field is never trusted to spend another balance.
   */
  network?: Network;
}

export class OwnerzError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
