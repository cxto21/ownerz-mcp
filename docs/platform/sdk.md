# SDK reference

Status per package, honestly. Build against the surface that exists
today; a client contract is not a live endpoint.

| Package | Status | Build against |
|---|---|---|
| `@ownerz/miniapp` (`packages/ownerz-miniapp`) | Developer preview | Manifest v1, host adapter, deep links (this page) |
| `packages/ownerz-sdk` (server) | Client contract, shipping separately | The documented `/api/platform/*` HTTP endpoints (Sepolia testnet demo, `PLATFORM_ENABLED` gated) |
| `packages/ownerz-browser` (browser Connect) | Client contract, shipping separately | Hosted Connect at `/connect/authorize` + `POST /api/platform/connect/token` (see [connect-protocol.md](connect-protocol.md)) |

Issued Platform key prefixes today are `ow_pk_test_...`
(publishable, public identifier, allowlisted origins only) and
`ow_sk_test_...` (secret, server-to-server only, shown exactly once
and stored as a SHA-512 hash plus prefix). Reference keys only as
environment variables (`OWNERZ_PUBLISHABLE_KEY`,
`OWNERZ_SECRET_KEY`); never paste a secret value into code, config,
chat, or a browser. The console at `/platform` registers products
and issues, rotates, and revokes keys; it requires a Sepolia wallet
session and blocks a mainnet session, because Platform billing
never debits a mainnet balance in this phase.

## Mini-app SDK

`@ownerz/miniapp` (`packages/ownerz-miniapp`) is a zero-dependency
ES module. It runs in a browser, a wallet in-app browser, or Node 20+
for manifest validation in CI. Status: developer preview; manifest
and bridge protocol are version 1.

```js
import {
  createHostAdapter,
  detectHost,
  validateManifest,
  assertManifest,
  buildDeepLink,
  isFullChannelLink,
  OwnerzMiniAppError,
} from "@ownerz/miniapp";
```

## Host detection

`detectHost(env = globalThis)` is synchronous and safe before any
user gesture. It returns `{ kind, transport, capabilities }`:

| kind | transport | Meaning |
|---|---|---|
| `ownerz` | `native-bridge` | `window.__OWNERZ_HOST__.request` is injected |
| `ready-inapp` | `injected-provider` | Ready-style provider on a mobile user agent |
| `injected-wallet` | `injected-provider` | Desktop injected Starknet provider |
| `iframe` | `postmessage` | Framed; host unknown until the handshake answers |
| `browser` | `none` | Plain browser; deep-link fallbacks only |

Detection is a hint, not a trust decision: any script on the page can
spoof an injected object. The host enforces consent, the wallet shows
what is being signed, and `postMessage` answers are accepted only
from allowlisted origins.

Capabilities per transport: the native bridge can serve every
manifest capability; an injected wallet serves only `wallet.connect`
and `wallet.sign`; an iframe host declares its grant in `host.info`.

## Adapter

```js
const adapter = createHostAdapter({
  // env,                 // defaults to globalThis; injectable for tests
  // baseUrl,             // Ownerz origin for deep links
  // allowedHostOrigins,  // postMessage allowlist; default Ownerz origin
  // timeoutMs,           // bridge timeout; default 120s (human prompts)
});
adapter.host; // the detectHost() result
```

### `adapter.ready()`

Handshake. With a bridge or iframe host, calls `host.info` and
resolves `{ ...host, info }`, where `info` carries the host name,
granted capabilities, and selected network. Without a host it
resolves immediately with empty `info`. Rejects with `host_timeout`
if an iframe host never answers.

### `adapter.wallet.connect()`

Asks the user to connect; resolves `{ address, network? }`. Network
is present only when the wallet reports it: some in-app providers do
not implement chain-id requests yet, and the SDK never guesses a
network that a signature will be verified against. Rejects with
`no_wallet` in a plain browser and `wallet_rejected` when the user
declines.

### `adapter.wallet.signTypedData(typedData)`

Asks the user to sign SNIP-12 typed data in their own wallet;
resolves `{ signature }`. The mini-app supplies the typed data and
the wallet displays it; the SDK never signs on the user's behalf.
Wallet signatures are classical cryptography, not post-quantum (see
[security-layers.md](security-layers.md)). An in-app provider that
does not implement signing rejects with `wallet_api_unsupported` and
desktop guidance; no signature is faked.

### `adapter.payments.pay({ paymentLinkId, signIntentId, navigate })`

Pays an Ownerz payment link or completes a signing intent. With a
host bridge this opens in place and resolves with the payment
status. Without one it resolves
`{ status: "redirect_required", url }` pointing at the Ownerz
checkout or sign page, which re-quotes amount and network before the
wallet signs; pass `navigate: true` to also navigate. Payment-link
payout goes to the creator address via escrow and never credits
Ownerz credits.

### `adapter.channels.open({ channelId, fullLink, navigate })`

Opens a private channel. With a host bridge, pass `channelId`: only
the id crosses the bridge, because the host already holds the user's
link. Without a bridge, pass the `fullLink` the creator shared: the
SDK validates it against the Ownerz origin and the `#k=` fragment,
then opens it locally. The fragment secret is never sent to a bridge
or a server, and must never be logged. A bare `channelId` without a
bridge resolves to a redirect with a note: the bare address cannot
join, because the link is the key.

### `adapter.close()`

Asks the host to close the mini-app. Resolves `{ status: "no_host" }`
when there is no bridge.

## Deep links

```js
buildDeepLink({ action: "pay", id: "plink_..." });
// "https://ownerz.naiamstudio.com/pay/plink_..."
```

Actions: `pay`, `unlock`, `claim`, `sign`, `channel`,
`marketplaceOrder`. Ids are validated (4–128 characters of
`A-Z a-z 0-9 - _`) and the base URL must be https (http only on
loopback for development). A deep link carries only the object id:
no secret, no signature, no trusted amount. The target page
re-quotes and re-checks before anything is signed.

`isFullChannelLink(link)` checks that a string is a full private-
channel link on the Ownerz origin with its fragment secret, without
returning or logging the secret.

## Manifest validation

```js
const { ok, errors, warnings } = validateManifest(manifestJson);
// errors/warnings: [{ path, code, message }]
assertManifest(manifestJson); // throws one Error listing every problem
```

The validator collects all errors instead of failing on the first,
warns on unknown top-level keys (forward compatibility), and
enforces cross-field rules such as "`wallet.sign` requires
`wallet.connect`". See [mini-apps.md](mini-apps.md) for the format.

## Errors

Every rejection is an `OwnerzMiniAppError` with a stable `code`:
`no_wallet`, `no_account`, `wallet_rejected`,
`wallet_api_unsupported`, `no_host_bridge`, `host_timeout`,
`host_error`, `unknown_method`, `params_too_large`, `invalid_params`,
`invalid_channel_link`, `unknown_action`, `invalid_id`,
`insecure_base_url`. Messages are written for the user and name the
next step; branch on `code`, not on message text.
