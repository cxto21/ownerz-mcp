import { OwnerzBrowserClient, type OwnerzBrowserConfig } from "./connect.ts";
import { OwnerzBrowserError, type ConnectScope, type ConnectSession } from "./types.ts";

/**
 * Miniapp hosts cannot always redirect. A host adapter may complete the
 * same Connect flow through its bridge, but it only ever returns the
 * Connect session result; it never sees secret keys, private keys or
 * wallet signatures.
 */
export interface MiniappHostAdapter {
  name: string;
  isAvailable(): boolean | Promise<boolean>;
  connect(input: {
    publishableKey: string;
    connectOrigin: string;
    redirectUri: string;
    scopes: ConnectScope[];
    spendingCapCredits: number;
  }): Promise<ConnectSession>;
}

export class OwnerzMiniappClient {
  constructor(
    private readonly adapter: MiniappHostAdapter,
    private readonly config: OwnerzBrowserConfig,
  ) {
    // Reuse browser validation, including secret-key rejection.
    new OwnerzBrowserClient({
      ...config,
      storage: config.storage ?? { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      location: config.location ?? { href: config.redirectUri, assign: () => undefined },
    });
  }

  async connect(input: { scopes?: ConnectScope[]; spendingCapCredits?: number } = {}): Promise<ConnectSession> {
    if (!(await this.adapter.isAvailable())) {
      throw new OwnerzBrowserError("host_unavailable", `Miniapp host ${this.adapter.name} is not available`);
    }
    return this.adapter.connect({
      publishableKey: this.config.publishableKey,
      connectOrigin: this.config.connectOrigin,
      redirectUri: this.config.redirectUri,
      scopes: input.scopes?.length ? input.scopes : ["platform:read"],
      spendingCapCredits: input.spendingCapCredits ?? 0,
    });
  }
}

export async function selectHostClient(
  adapters: MiniappHostAdapter[],
  config: OwnerzBrowserConfig,
): Promise<OwnerzMiniappClient | OwnerzBrowserClient> {
  for (const adapter of adapters) {
    if (await adapter.isAvailable()) return new OwnerzMiniappClient(adapter, config);
  }
  return new OwnerzBrowserClient(config);
}
