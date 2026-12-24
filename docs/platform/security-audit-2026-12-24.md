# Ownerz Platform internal security audit — 2026-12-24

Internal audit only. This is not an external audit, certification, or a
mainnet approval. Platform remains Starknet Sepolia testnet/demo: no
mainnet balance is debited by Platform billing in this phase.

Positioning used across the console and developer docs: **Private tools
for agents** — the PQC-ready Swiss army knife for humans and agents.
PQC-ready means by layer, not full PQC; classical layers (Starknet
accounts, STRK20 viewing keys, wallet signatures, TLS negotiation) are
named as classical in `security-layers.md`.

## Scope

Auth/Connect, developer billing (developer-pays, user-pays, hybrid),
private channels, file unlock and entitlements, webhooks, per-product
storage, privacy/logging/claims, the `/platform` console entry, core
money paths (payment links, paid unlock, tool billing, caps and kill
switches), and the BASTION example integration.

## Critical and high findings fixed

- Developer management required only any bearer key: trial, read-only,
  exhausted, or stale-session credentials could register products and
  mint secret keys. Sensitive management now requires a wallet session
  with a fresh signature; bearer keys cannot manage products.
- Connect consent silently granted the requested spending cap instead of
  the user's selected cap, and pre-checked spend/write scopes. Granted
  cap is now an allowed choice at or below the request, defaulting to
  0; spend/write scopes start unchecked.
- Platform routes bypassed global security/cache middleware. All
  Platform responses, including Connect, token exchange, errors, and
  redirects, now carry no-store and security headers with frame
  protection; the consent page allows form-action only to itself and
  the exact validated redirect origin.
- Storage, channel, and unlock fees bypassed product, secret-key, and
  Connect-session caps, and a secret key could charge a previously
  connected subject without live consent. Every fee now reserves
  through per-charge, daily, key, and session caps; cap 0 means zero;
  user-funded shares require `billing:charge`, the operation scope,
  and an active Connect grant. A subject alone is identification, not
  continuing spend authorization.
- Hybrid partial-failure retry could settle without re-debiting the
  developer, and refunded charges could be reused as payment for
  storage/primitives. Refunded operations are terminal, refund is
  resumable per share, and retry nets exactly once.
- Platform storage replay extended or recreated objects for free and
  quota was racy. Replay cannot extend or recreate deleted, expired,
  or replaced objects; quota reservation is atomic; cleanup is wired
  into the scheduled retention registry.
- Payment-link/unlock intent slots could expire while payment was
  submitted, enabling double payment and entitlement loss. Slots cover
  expiry plus verification grace; a second paid intent becomes
  refund-required, never payout-owed; release/replacement require the
  issued claim token.
- Core tool billing crash windows could deliver without settling or
  refund without returning reserved credits. Terminal transitions are
  atomic conditional batches with a recovery sweeper.
- Value caps and the database kill switch failed open. Value rails now
  fail closed when guard storage is unavailable, with conditional
  counter reservations.
- BASTION portal: invite hashes were returned to any authenticated
  session and accepted as the credential (pass-the-hash), members,
  files, messages, audit, and invoices were unscoped, fake invoices
  seeded the real database, and a forged-code fallback minted a local
  demo session. Redeem now requires the secret, resources are scoped
  by engagement/client/role, members and audit are admin-only, demo is
  explicit-button only, restored sessions are revalidated server-side,
  and the invite secret is memory-only. Existing claimed admin access
  was preserved and regression-tested.

## Medium findings fixed

Revocation cascades (key/product/account deletion revoke codes and
sessions), product suspend/delete and session list/revoke endpoints,
minimal publishable/session product views without webhook or redirect
disclosure, consent showing redirect origin and impersonation warning,
rate limits and secret-free audit events, Connect client binding
(valid unexpired publishable key with `connect:start`, required
`state`, CSRF bound to scopes/cap/state, code bound to the key),
SDK/browser alignment to real `ow_*` credentials and routes with
redaction for every issued token shape, webhook secret not re-revealed
on URL toggle, webhook SSRF destination blocking with no redirect
following and bounded retry, atomic product/key limits with rotation
preserving spent credits, product-scoped primitive idempotency,
token-gated channel file/payment clearance, salted HMAC privacy hashes
with spoofable forwarded-for removed, retention cleanup wiring, and
the `/platform` console entry with truthful Sepolia labeling.

## Mainnet: new smart contracts?

No. The Platform/BASTION mainnet MVP does not need new smart
contracts. Product registration, API keys, Connect sessions, credit
billing in all three modes, private channels, payment requests in
chat, file unlock and entitlements, per-product storage, webhooks, and
mini-apps run on the existing mainnet checkout escrow (beneficiary
bound onchain), STRK20 helper, soulbound badge, token-gate
anonymizers, and tool registry, plus the D1/Worker backend. Credits
are not a token and are not redeemable, so there is nothing to put
onchain for billing.

New contracts, or a mainnet deployment of existing Sepolia code, are
required only for optional post-MVP features: trustless onchain
revenue split or commission (the Sepolia marketplace escrow implements
split and dispute; mainnet deployment needs gas budget, key split, and
explicit approval), staking or portable onchain reputation, portable
onchain entitlements or access predicates, and x402 settlement.

Mainnet readiness without new contracts still requires: per-product
caps and kill switch (current mainnet caps of USD 10 per intent do not
fit an enterprise audit invoice; raising caps is configuration plus
explicit approval and legal review, not a contract), operator gas
funding for releases and registrations, a real alert webhook
destination, custody wording that never calls the escrow
non-custodial without qualification (the operator authorizes release;
the beneficiary is bound onchain and cannot be redirected), terms
covering collecting for third parties with refund/dispute process, a
proven Sepolia BASTION flow end to end, a real shielded mainnet
payment proof, and an independent review before caps rise. Existing
contracts are unaudited; low caps bound that risk today.

## Residual risks

- Webhook DNS rebinding cannot be fully prevented from Worker fetch;
  private/reserved literal hosts are blocked and redirects are never
  followed.
- Auxiliary Platform claim/outbox tables are created idempotently at
  runtime; a future migration should fold them into the schema.
- External-fee pending operations need an idempotent caller retry to
  prove upstream creation completed.
- Same-transaction multicall top-up crediting and direct
  escrow-released top-up verification still need wallet-layer changes;
  core and payment-link layers handle refund-required correctly.
- BASTION legacy invite codes present their single secret at redeem;
  rotate the claimed admin to a BST2 invite after deploy, then revoke
  the legacy invite. Turnstile remains unconfigured until the sitekey
  is injected together with the secret.
- Real-wallet Sepolia flow and phone checks remain for the operator
  before production exposure.
