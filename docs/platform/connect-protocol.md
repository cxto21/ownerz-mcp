# Connect protocol

Ways to connect, in order of preference: MCP OAuth 2.1 for agents
and hosted clients (URL only, no key to paste), Ownerz Connect for
third-party products connecting their users, the mini-app host
bridge for embedded web apps, and API keys as the fallback for
scripts and CI. Every path maps to a principal with scopes, a
spending cap, expiry, and revocation. MCP OAuth and Ownerz Connect
are different flows for different principals; do not mix their
endpoints, scopes, or tokens.

## OAuth 2.1 (preferred)

Ownerz implements the MCP authorization specification for HTTP
transports: authorization-code flow with PKCE, so clients connect by
URL alone and no key is pasted into a config file. Full detail in
`../oauth.md`; the contract in brief:

- **Discovery.** `POST /mcp` without a credential returns `401` with
  `WWW-Authenticate` pointing at
  `/.well-known/oauth-protected-resource` (RFC 9728);
  `/.well-known/oauth-authorization-server` (RFC 8414) advertises the
  endpoints and `code_challenge_methods_supported: ["S256"]`.
- **Client registration.** Client ID Metadata Documents first
  (`client_id` is an https URL serving a JSON document whose
  `client_id` matches), Dynamic Client Registration (RFC 7591) as a
  rate-limited fallback. Redirect URIs match exactly, except loopback
  ports (RFC 8252). Fragments and userinfo are refused.
- **Authorization.** `GET /oauth/authorize` requires
  `response_type=code`, a registered client and redirect URI, PKCE
  `code_challenge` with method `S256`, scopes drawn from
  `catalog:read`, `tools:run`, `balance:read`, `topup:create`, and
  the RFC 8707 `resource` indicator naming the MCP URL.
- **Consent.** The consent page is authenticated by the wallet web
  session (SNIP-12 signature; the Starknet wallet is the login). The
  human approves a subset of the requested scopes and a spending cap
  of 100–10,000 credits. The form is CSRF-protected.
- **Tokens.** Authorization codes are single-use, five minutes,
  stored hash-only. Access tokens last one hour; refresh tokens last
  30 days inside a 90-day grant, rotate on every use, and reuse of a
  rotated token revokes the whole family (RFC 9700). Only SHA-512
  hashes are stored. `POST /oauth/revoke` (RFC 7009) revokes a token
  or the whole grant. Tokens are opaque and revocable, not JWTs.
- **Honest limits.** PKCE S256 is required by the OAuth/MCP standard
  and is classical cryptography, not post-quantum. Bearer tokens are
  classical secrets: whoever holds the plaintext can use it until
  expiry or revocation; there is no sender constraint (DPoP/mTLS)
  yet. Short lifetimes, scopes, spend caps, rotation, and revocation
  are the live mitigations. CIMD `private_key_jwt` client
  authentication is not implemented.

Mini-apps that need account access from their own backend use this
same flow and declare it in the manifest `oauth` block
(`clientIdMetadataUrl` and/or `redirectUris`). A mini-app running
inside a host should prefer the bridge below and never ask the user
to paste a key.

## Ownerz Connect (third-party products, Sepolia testnet demo)

Ownerz Connect is how a registered product connects its users to
their Ownerz wallet account. It is gated by `PLATFORM_ENABLED`,
runs on Starknet Sepolia testnet only in this phase, and never
debits a mainnet balance. Register the product in the console at
`/platform` (a Sepolia wallet session is required; a mainnet session
is explicitly blocked), allowlist exact origins and redirect URIs,
and keep the secret key server-side as an environment variable.

- **Authorize.** Redirect the user to `/connect/authorize` with
  `publishable_key` (`ow_pk_test_...`, a public identifier),
  an exact registered `redirect_uri` whose origin is allowlisted,
  `response_type=code`, PKCE `code_challenge` with method `S256`,
  `scope` drawn from the Connect scopes (`platform:read`,
  `storage:read`, `storage:write`, `channels:create`,
  `payments:create`, `unlocks:create`, `entitlements:read`,
  `billing:charge`), `spending_cap_credits` (0-10,000), and `state`.
- **Consent.** The hosted page shows the product, the scopes, and a
  spending-cap choice at or below the requested cap. The user signs
  in with their Sepolia wallet; a fresh signature is required inside
  the step-up window. The form is CSRF-protected.
- **Exchange.** `POST /api/platform/connect/token` with the code,
  `code_verifier`, the same `redirect_uri`, and either the
  publishable key from an allowlisted origin or the secret key as a
  bearer header from your server. Reference keys only as
  environment variables (`OWNERZ_PUBLISHABLE_KEY`,
  `OWNERZ_SECRET_KEY`); never embed a secret value in code or ship
  it to a browser. A secret key presented with an `Origin` header
  is rejected as leaked.
- **Session.** One hour, scoped, spend-capped, stored hash-only,
  revocable at `POST /api/platform/connect/revoke`. The product
  receives an opaque per-product subject id, never the wallet,
  username, or email. Billing follows the product mode
  (developer-pays, user-pays, or hybrid), quoted first and capped
  per charge, per day, per key, and per session.
- **Honest limits.** PKCE S256 and bearer session tokens are
  classical cryptography, not post-quantum; short lifetime, scopes,
  caps, and revocation are the mitigations. The network pill in the
  Ownerz UI changes the network *view* only; the signed session
  network changes only on a fresh wallet signature.

## API keys (fallback)

For scripts, CI, and clients without OAuth. Store the key in a secret
store or the `OWNERZ_API_KEY` environment variable and reference only
the variable in client config. Never write the key value into a repo
config file or a chat. Keys are created explicitly from a
fresh-signature wallet session; sign-in alone mints no key.

## Mini-app host bridge

When Ownerz embeds a mini-app, the host injects
`window.__OWNERZ_HOST__` with one method:

```js
const result = await window.__OWNERZ_HOST__.request(method, params);
```

Hosts that embed in an iframe without injection use the `postMessage`
form of the same protocol: the mini-app sends
`{ type: "ownerz:request", id, method, params }` to the host origin
(never `"*"`), and the host answers
`{ type: "ownerz:response", id, ok, result }` or
`{ type: "ownerz:response", id, ok: false, error: { code, message } }`.
The SDK accepts responses only from an allowlisted host origin
(`https://ownerz.naiamstudio.com` by default). A page that merely
frames a mini-app is not a trusted host until it answers from an
allowlisted origin.

Status: the protocol and the client SDK are specified and tested in
`packages/ownerz-miniapp`. Host-side embedding in the Ownerz catalog
is pending; until it ships, mini-apps run in a wallet in-app browser
or a plain browser and use the fallbacks below.

### Methods

| Method | Params | Result | Consent |
|---|---|---|---|
| `host.info` | `{}` | host name, version, granted capabilities, network | none |
| `wallet.connect` | `{}` | `{ address, network? }` | user approves in wallet |
| `wallet.signTypedData` | `{ typedData }` (SNIP-12) | `{ signature }` | user signs in wallet |
| `payments.pay` | `{ paymentLinkId }` or `{ signIntentId }` | payment status | user confirms amount and network, then signs |
| `channels.open` | `{ channelId }` | opened | host already holds the user's link |
| `channels.create` | channel options | full link, returned once | quote first; billed in credits |
| `identity.username` | `{}` | verified `@username` or null | only if the user opted in |
| `host.close` | `{}` | closed | none |

Rules that hold for every method:

- **Capabilities are granted, not assumed.** The manifest requests;
  `host.info` reports what was granted. A method outside the grant
  fails with `capability_not_granted` instead of prompting.
- **Secrets never cross the bridge.** No private keys, viewing keys,
  session tokens, or channel fragment secrets, in either direction.
  `channels.open` carries only the channel id; a full `#k=` link is
  opened locally by the SDK or not at all.
- **Bounded params.** The SDK rejects params over 64 KiB before
  sending. Large content moves through Ownerz storage, not the
  bridge.
- **Stable error codes.** `no_wallet`, `wallet_rejected`,
  `wallet_api_unsupported`, `host_timeout`, `capability_not_granted`,
  `invalid_params`. Raw provider strings never reach the user; every
  error carries one human next step. A timeout means nothing was
  signed or paid.
- **Network truth.** The host reports the selected network in
  `host.info` and on every payment surface. Mainnet is labeled real
  money. A mini-app must not display testnet copy while mainnet is
  selected, or the reverse.

## Wallet in-app browser (Ready-style)

Wallet apps such as Ready inject a Starknet provider into their
in-app browser. The SDK detects it and maps `wallet.connect` /
`wallet.signTypedData` onto the provider's Wallet API
(`wallet_requestAccounts`, `wallet_signTypedData`). Verified on a
real device on 2026-12-21, the Ready mobile provider approves account
requests and answers some calls (chain id) with "not implemented";
the SDK treats chain id as best-effort, never guesses a network for
signing, and normalizes unimplemented calls to
`wallet_api_unsupported` with desktop guidance. No funds move on that
path, and no mobile STRK20 support is claimed until verified on a
device.

A wallet provider knows nothing about Ownerz channels or payment
links, so those actions fall back to deep links (below) that open
inside the same in-app browser, where the injected wallet is still
available on the Ownerz page.

## Signing deep links

When an agent or mini-app needs the user's own wallet, it creates a
signing intent and sends the user the `sign_url`
(`https://ownerz.naiamstudio.com/sign/<id>`, 15-minute expiry,
single completion). The page shows action, network, and amount, then
continues to the pay/claim/bridge page that re-quotes everything
before the wallet signs. The URL carries only an unguessable intent
id: no secret, signature, or trusted amount. Only on-chain wallet
actions get a sign URL; session/API-key tools must not create one.
Full detail in `../signing-deep-links.md`.

Other deep links the SDK builds: `/pay/<id>` (payment link),
`/unlock/<id>` (paid file), `/claim/<id>` (badge),
`/channel/<id>` (bare channel address; joining still requires the
full link with its fragment), `/marketplace/orders/<id>`.
