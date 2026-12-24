# Example walkthrough: BASTION by Treazury

BASTION is Treazury's cybersecurity and confidential business-services
division: enterprise audits as the headline, with confidential
payment and document exchange behind the scenes. This walkthrough
builds its mini-app from `examples/bastion-miniapp/` and shows what
each step proves. It is an example, not a live BASTION deployment:
the entry URL, payment-link id, and channel link are placeholders.

What the example proves: one code path detects the host, connects
the wallet, and hands payment and document exchange to Ownerz
surfaces, inside Ownerz, inside a Ready-style in-app browser, and in
a plain browser. It proves nothing about audit quality, pricing, or
compliance; those are BASTION's own claims to make and evidence.

## 1. The manifest

`examples/bastion-miniapp/manifest.json` declares:

- `id: "bastion-by-treazury"`, category `security`, English copy
  throughout (Treazury is international; BASTION carries no accent).
- `networks: ["starknet-sepolia"]` only. Mainnet is added when the
  engagement flow is approved and tested there, not before.
- Capabilities `wallet.connect`, `wallet.sign`, `payments.pay`,
  `channels.open` — the minimum for connect, sign an engagement
  acceptance, pay the deposit, and open the engagement room. No
  `identity.username`: clients stay anonymous unless they opt in.
- `pricing.model: "payment-link"`: the deposit pays the creator
  address via escrow, never Ownerz credits. No revenue share is
  quoted, because none is set.
- `privacy.plaintextAccess: "none"`: true only because the example
  page collects nothing and documents move inside a private channel
  (ciphertext-only server). The moment a production version posts an
  intake form to a BASTION server, that surface is hosted plaintext:
  change the declaration, add `retentionDays`, bump the version.

Validate it the way CI does:

```sh
cd packages/ownerz-miniapp && npm test
```

The suite includes this manifest, so a broken example fails the
build.

## 2. Host detection and connect

```js
import { createHostAdapter } from "@ownerz/miniapp";

const adapter = createHostAdapter();
adapter.host; // { kind, transport, capabilities }
await adapter.ready();
const { address, network } = await adapter.wallet.connect();
```

Inside Ownerz this uses the native bridge. Inside the Ready in-app
browser it uses the injected provider, tolerating the calls that
provider does not implement yet and never guessing the network. In a
plain browser, connect rejects with `no_wallet` and guidance instead
of a dead button.

## 3. Paying the engagement deposit

BASTION creates a payment link through Ownerz (MCP or HTTP) for the
agreed deposit, then the mini-app opens it:

```js
const result = await adapter.payments.pay({ paymentLinkId });
if (result.status === "redirect_required") location.assign(result.url);
```

With a host bridge the checkout opens in place; without one, the
user lands on the Ownerz checkout page, which shows exact token
amount and network before the wallet signs. Either way the mini-app
never holds keys, never sets a trusted amount in a URL, and payout
goes to the creator address via escrow with operator-executed
release. Copy says exactly that, no more.

For an agent-driven flow, the same hand-off uses a signing intent:
the agent creates it, BASTION sends the `sign_url`, the client checks
network and amount and signs in their own wallet, and the agent
polls status. See [connect-protocol.md](connect-protocol.md).

## 4. The engagement room

Audit documents move in a private channel: ML-KEM-768 envelope +
AES-256-GCM in the browser, ciphertext-only server, key in the link
fragment. BASTION creates the channel, sends the client the full
link through a channel they already trust, and the mini-app opens it
locally:

```js
await adapter.channels.open({ fullLink, navigate: true });
```

The SDK validates the link against the Ownerz origin and never sends
the fragment secret to a bridge or a server. Honest limits to state
to the client: anyone with the full link can read, so the link is
handled like a key; the server sees channel existence, member count,
message sizes, and timing; the channel expires and its ciphertext is
deleted. In-chat payment requests can be enabled at creation if
milestone payments should live in the same room.

## 5. Claims BASTION may make from this stack

Allowed, because each names its layer:

- "Documents are exchanged in a private channel encrypted with
  ML-KEM-768 + AES-256-GCM; the server stores ciphertext only."
- "Payment is signed in your own wallet; the amount and network are
  shown before you sign, and payout is bound to the creator address
  on-chain."
- "Wallet signatures and OAuth are classical cryptography today; the
  channel and vault layers are post-quantum. Full table:
  security-layers.md."

Not allowed: "fully post-quantum", "end-to-end encrypted" for any
hosted intake form, "anonymous" for a flow where the client opts
into a verified username or pays from a public address, or any x402
claim while that rail is gated.

## 6. Platform console preset

The console at `/platform` ships a **BASTION by Treazury preset**
button for product registration: name `BASTION by Treazury`, slug
`bastion`, developer-pays billing, allowed origin
`https://bastion-treazury.pages.dev`, and conservative caps (100
credits per charge, 500 per day, 1 MB storage quota, 500-credit
first secret-key cap). No verified BASTION redirect URI or webhook
endpoint is documented yet, so the preset leaves both fields empty
with a placeholder to confirm instead of inventing an endpoint;
fill in the exact callback and webhook URL once BASTION confirms
them, then create the product and copy the secret key from the
show-once popup into a secret store. Platform is a Sepolia testnet
demo: registration requires a Sepolia wallet session, a mainnet
session is blocked, and platform billing never debits a mainnet
balance in this phase.

## 7. Before production

1. Replace placeholder `entryUrl`, payment-link id, and channel link.
2. Re-declare privacy to match the real intake flow; add retention.
3. Test the full flow on Sepolia with a real wallet, including the
   Ready in-app browser path and its unimplemented-call fallbacks.
4. Add `starknet-mainnet` only after approval and a tested mainnet
   run; label real money everywhere it appears.
5. Catalog listing waits for host embedding to ship; until then the
   mini-app is distributed by direct link.
