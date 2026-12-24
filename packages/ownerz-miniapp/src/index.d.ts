export declare const MANIFEST_VERSION: 1;
export declare const CAPABILITIES: readonly string[];
export declare const CATEGORIES: readonly string[];
export declare const NETWORKS: readonly string[];
export declare const PRICING_MODELS: readonly string[];
export declare const PLAINTEXT_ACCESS: readonly string[];
export declare const BRIDGE_METHODS: readonly string[];
export declare const OWNERZ_ORIGIN: string;

export interface ManifestIssue {
  path: string;
  code: string;
  message: string;
}

export interface MiniAppManifest {
  manifestVersion: 1;
  id: string;
  name: string;
  description: string;
  version: string;
  entryUrl: string;
  iconUrl?: string;
  homepageUrl?: string;
  supportUrl?: string;
  developer: { name: string; url?: string };
  category: string;
  networks: string[];
  capabilities: string[];
  pricing: { model: "free" | "credits" | "payment-link" | "external" };
  privacy: { plaintextAccess: "none" | "local" | "hosted"; retentionDays?: number };
  oauth?: { clientIdMetadataUrl?: string; redirectUris?: string[] };
  routes?: Array<{ path: string; title: string }>;
  [key: string]: unknown;
}

export declare function validateManifest(manifest: unknown): {
  ok: boolean;
  errors: ManifestIssue[];
  warnings: ManifestIssue[];
};
export declare function assertManifest<T extends MiniAppManifest>(manifest: T): T;

export type HostKind = "ownerz" | "ready-inapp" | "injected-wallet" | "iframe" | "browser";
export type HostTransport = "native-bridge" | "injected-provider" | "postmessage" | "none";

export interface DetectedHost {
  kind: HostKind;
  transport: HostTransport;
  capabilities: string[];
}

export declare function detectHost(env?: unknown): DetectedHost;

export interface RedirectResult {
  status: "redirect_required";
  url: string;
  note?: string;
}

export interface HostAdapter {
  host: DetectedHost;
  ready(): Promise<DetectedHost & { info: Record<string, unknown> }>;
  wallet: {
    connect(): Promise<{ address: string; network?: string }>;
    signTypedData(typedData: Record<string, unknown>): Promise<{ signature: unknown }>;
  };
  payments: {
    pay(input: {
      paymentLinkId?: string;
      signIntentId?: string;
      navigate?: boolean;
    }): Promise<unknown>;
  };
  channels: {
    open(input: {
      channelId?: string;
      fullLink?: string;
      navigate?: boolean;
    }): Promise<unknown>;
  };
  close(): Promise<unknown>;
}

export declare function createHostAdapter(options?: {
  env?: unknown;
  baseUrl?: string;
  allowedHostOrigins?: string[];
  timeoutMs?: number;
}): HostAdapter;

export declare function buildDeepLink(input: {
  action: "pay" | "unlock" | "claim" | "sign" | "channel" | "marketplaceOrder";
  id: string;
  baseUrl?: string;
}): string;

export declare function isFullChannelLink(
  link: string,
  options?: { baseUrl?: string },
): boolean;

export declare class OwnerzMiniAppError extends Error {
  code: string;
  constructor(code: string, message: string, extra?: Record<string, unknown>);
}
