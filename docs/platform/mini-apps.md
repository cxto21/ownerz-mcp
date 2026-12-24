# Mini-apps

A mini-app is a web app that runs inside Ownerz, inside a wallet
in-app browser, or standalone, and reaches Ownerz capabilities
(wallet, payments, private channels) through the SDK in
`packages/ownerz-miniapp`. It declares itself with a manifest.

Status: developer preview. The manifest format, validator, SDK, and
bridge protocol are shipped and tested. Host embedding in the Ownerz
catalog and the listing review below are pending; a mini-app built
today runs standalone or in a wallet in-app browser with deep-link
fallbacks, and must not claim catalog listing.

## The manifest

`manifest.json`, validated by `validateManifest` and described by
`packages/ownerz-miniapp/manifest.schema.json`:

```json
{
  "manifestVersion": 1,
  "id": "bastion-by-treazury",
  "name": "BASTION by Treazury",
  "description": "Confidential security audits: request an audit, exchange documents in a private channel, and pay through Ownerz.",
  "version": "0.1.0",
  "entryUrl": "https://example.com/bastion-miniapp/",
  "developer": { "name": "Treazury" },
  "category": "security",
  "networks": ["starknet-sepolia"],
  "capabilities": ["wallet.connect", "wallet.sign", "payments.pay", "channels.open"],
  "pricing": { "model": "payment-link" },
  "privacy": { "plaintextAccess": "none" },
  "routes": [{ "path": "/", "title": "Request an audit" }]
}
```

Field rules (the validator enforces all of them and reports every
violation at once):

- `id` is a stable lowercase slug. It is the catalog identity; it
  never changes across versions.
- `entryUrl`, `iconUrl`, `homepageUrl`, `supportUrl` are https
  (http only on loopback for development), embed no credentials, and
  carry no fragment. Fragments are where channel secrets live; they
  never belong in a manifest.
- `networks` declares where the mini-app operates. Declare
  `starknet-mainnet` only when the flow is approved and tested there:
  mainnet is real money, and the host labels it as such. A mini-app
  must never show testnet copy while mainnet is selected, or the
  reverse.
- `capabilities` requests host capabilities (next section). The
  manifest asks; the host and the user grant.
- `pricing.model` is `free`, `credits`, `payment-link`, or
  `external` (billed outside Ownerz, declared so users are not
  surprised). See [billing-storage.md](billing-storage.md).
- `privacy.plaintextAccess` is `none`, `local`, or `hosted`, with
  `retentionDays` when content is kept. This declaration is a claim
  the listing review checks; see below.
- `oauth` optionally declares the backend's OAuth client
  (`clientIdMetadataUrl` and/or `redirectUris`) for account access
  outside the bridge. See [connect-protocol.md](connect-protocol.md).
- `routes` optionally lists up to 16 in-app paths with titles, for
  catalog deep links. Paths carry no fragment.

Unknown top-level keys warn instead of failing, so newer manifests
stay readable by older validators.

## Capabilities

| Capability | What it allows | Consent |
|---|---|---|
| `wallet.connect` | Ask for the user's account | Wallet prompt |
| `wallet.sign` | Ask the user to sign SNIP-12 typed data | Wallet prompt showing the data |
| `payments.pay` | Open a payment-link checkout or signing intent | Amount and network shown before signing |
| `channels.open` | Open a private channel the user already holds | Host holds the link; only the id crosses the bridge |
| `channels.create` | Create a private channel | Quote first; billed in credits by lifetime |
| `identity.username` | Read the verified `@username` | Only when the user opted in; anonymous is the default |
| `storage.hosted` | Paid hosted storage | Priced by size × time; quote before charge |

Dependencies are enforced: `wallet.sign` and `channels.create`
require `wallet.connect`, and `credits` pricing requires an account
to bill. A capability outside the granted set fails with
`capability_not_granted`; it never prompts silently.

## The privacy declaration

Declare the surface you actually built, per layer:

- `none`: no user content leaves the device, or only ciphertext does
  (for example documents exchanged inside a private channel, where
  the server stores ciphertext only).
- `local`: plaintext is processed on the user's device.
- `hosted`: plaintext transits a server during execution. That is
  operational confidentiality, not end-to-end encryption, and copy
  must never describe it as such.

If the declaration changes, the manifest version changes with it.
Downgrading a declaration without a version bump is a listing
violation.

## Listing requirements (pending host launch)

When catalog listing opens, a submission is the manifest plus the
entry URL. Review checks, at minimum:

1. Manifest validates clean, with no placeholder URLs or ids.
2. The privacy declaration matches observed behavior, and PQC or
   encryption copy matches [security-layers.md](security-layers.md)
   layer by layer. Blanket claims ("full PQC", "end-to-end" for a
   hosted surface) are rejected.
3. Every paid action quotes before charge and shows network and
   amount before signing. Mainnet declaration requires a tested
   mainnet flow.
4. No secret handling: the mini-app never asks for a private key,
   viewing key, seed phrase, or channel fragment secret, and never
   sends one to a server.
5. Bounded inputs and paginated lists, like every Ownerz surface.

Until listing opens, there is no submission endpoint and no revenue
share is set. Pricing models above describe how users pay, not a
payout split; do not quote one.
