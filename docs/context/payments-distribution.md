# Payments and distribution readiness

Status on 2026-12-18: isolated readiness code only. ERC-8257 registration,
x402 settlement, and STRK20 private top-up are **not live**. Nothing in this
document authorizes gas spend, mainnet use, a public listing, or a claim that
those rails are available.

## Implemented in `src/distribution.ts`

### ERC-8257 manifest and hash builder

`buildErc8257Manifest(tool, config)` returns:

- the manifest object;
- RFC 8785 JCS canonical JSON with NFC-normalized strings;
- Ethereum Keccak-256 over the canonical bytes;
- the origin-bound metadata URI;
- `registrationReady` and explicit blockers.

The builder emits the ERC-8257 v1 type, endpoint, JSON Schemas, version, tags,
square `image`, 16:9 `featuredImage`, and an honest self-attested
`verifiability` block. Ownerz-specific access, privacy, variable credit pricing,
terms, support, predicate, and registration state are namespaced under
`io.ownerz.*`.

Safety rules:

- No fake `creatorAddress` is emitted. While Ethan has not approved the EVM
  creator wallet, the field is absent and
  `creator_address_pending_ethan_approval` blocks registration.
- A preview hash is not a registration hash while blockers remain. Any config
  change changes the canonical bytes and therefore the hash.
- Prepaid variable credits are not encoded as fake CAIP pricing. Registration
  remains blocked until either fixed x402 pricing is approved or the target
  registry/indexer is verified to accept the prepaid-credit model without
  implying that the tool is free.
- x402 pricing, when fully configured, uses the ERC-8257 four-field entry:
  atomic `amount`, CAIP-19 `asset`, CAIP-10 `recipient`, and `protocol`.
- Terms, support, image approval, and access-predicate decision are blockers,
  not optional launch polish.

Coordinator integration:

1. Replace the current catalog manifest route with this builder or call it from
   that route. Do not maintain two manifest shapes.
2. Serve the exact manifest object at
   `/.well-known/ai-tool/<slug>.json` on the endpoint origin.
3. Serve `public/ownerz-erc-icon.png` and `public/ownerz-erc-featured.png`, or
   update the configured image URLs to the final approved locations.
4. Keep public copy at “pre-registration” until `registrationReady` is true,
   Ethan approves registration and gas, `registerTool` succeeds, and the
   onchain creator/hash are verified against the served manifest.

### x402 challenge and verification adapter

`buildX402Challenge` builds an x402 v2 `exact` challenge for Base Sepolia or
Base. `verifyX402Payload` checks challenge binding, EIP-3009 authorization
recipient/value/window/nonce, signature shape, and returns a replay key. An
injected facilitator verifier can add signature/balance verification.

Hard gates:

- `enabled` must be explicitly true.
- Base mainnet additionally requires `mainnetApproved: true`.
- `payTo` and a positive fixed atomic USDC price are required.
- Verification never settles. Results are explicitly
  `structurally_valid_not_settled` or `facilitator_verified_not_settled`.
- Structural verification does not prove the EIP-712 signature or payer
  balance. Do not execute a paid tool from structural verification alone.

Before settlement can be integrated, the coordinator must add:

- a chosen facilitator or direct settlement path;
- persistent replay storage keyed by `replayKey` and authorization nonce;
- quote-to-fixed-price policy for variable-size Ownerz tools;
- idempotency binding between payment, request body hash, job, and receipt;
- failure/refund behavior when settlement succeeds but execution fails;
- abuse limits, accounting, tax/invoice treatment, terms, and support;
- Base Sepolia end-to-end tests before any mainnet approval request.

Suggested configuration names for coordinator wiring:

```text
X402_ENABLED=false
X402_NETWORK=base-sepolia
X402_PAY_TO=
X402_PRICE_ATOMIC_REDACT_PII=
X402_MAINNET_APPROVED=false
ERC8257_CREATOR_ADDRESS=
ERC8257_REGISTRATION_APPROVED=false
```

Do not put facilitator credentials in frontend code or repository files.

### STRK20 top-up intent and reconciliation model

The model defines intent creation, allowed state transitions, and checkout-side
note reconciliation:

```text
awaiting_wallet -> submitted -> note_detected -> reconciling -> credited
                         |             |              |
                         +-> expired   +-> manual_review
                                       +-> refund_required
```

Rules:

- Ownerz never asks for or stores a buyer's viewing key.
- Only an order commitment and a hash of the checkout-side note reference are
  modeled. Raw note/viewing material must not be persisted.
- Exact order-commitment matches win.
- Amount-only matching is accepted only when exactly one eligible intent
  matches. Ambiguity returns `ambiguous` and must go to manual review.
- Expired matches do not auto-credit.
- `creditReference` is the stable ledger idempotency reference for a matched
  note. The database must enforce uniqueness before balance mutation.
- `credited` is terminal. Duplicate detection or verification must return the
  existing receipt instead of crediting again.

Coordinator integration still requires:

- a checkout STRK20 registration/discovery process operated without exposing
  checkout viewing material to the Worker or logs;
- a helper/commitment design proving how `orderCommitment` is bound to the
  private transfer;
- wallet capability detection for Ready/Xverse and a Sepolia proof;
- database columns/tables for rail, commitment, note-reference hash, state,
  expiry, and credit reference;
- reconciliation worker/manual-review queue, refund path, fee accounting, and
  privacy-leakage copy covering shield/unshield, timing, channel setup, and
  open-note amounts.

Suggested migration shape, for coordinator review rather than direct use:

```sql
ALTER TABLE payment_intents ADD COLUMN rail TEXT NOT NULL DEFAULT 'starknet_public';
ALTER TABLE payment_intents ADD COLUMN order_commitment TEXT;
ALTER TABLE payment_intents ADD COLUMN note_reference_hash TEXT;
ALTER TABLE payment_intents ADD COLUMN credit_reference TEXT UNIQUE;
CREATE UNIQUE INDEX idx_payment_intents_note_reference
  ON payment_intents(note_reference_hash)
  WHERE note_reference_hash IS NOT NULL;
```

### Wallet UX requirements

`WALLET_UX_REQUIREMENTS` is the acceptance checklist for the coordinator's
wallet page work. It covers wallet choice, network guard, challenge
explanation/recovery, one-time API-key handoff, exact top-up quote, payment
states, mobile/accessibility, disconnect, and storage disclosure.

Minimum wallet acceptance path:

1. User chooses a detected wallet; Ownerz does not silently use the first one.
2. User sees network, challenge purpose, expiry, API-key scope/cap, and the fact
   that signing does not move funds.
3. Rejection, expiry, reuse, wrong network, and unsupported account states are
   recoverable without requesting secrets.
4. Top-up shows rail, network, token, exact amount, recipient, credits, expiry,
   and privacy level before payment.
5. Refresh/duplicate verification shows the same state/receipt and cannot
   double-credit.
6. The complete path works at 360px and with keyboard navigation.

## Original-asset ERC images

`public/prepare-erc-images.py` prepares candidates from the original cosmic
artwork and transparent Ownerz logotype:

- `public/ownerz-erc-icon.png`: 1024x1024.
- `public/ownerz-erc-featured.png`: 1600x900.

The script only crops, resizes, applies a slight contrast lift, and composites
the original logotype. It does not redraw the logo. Ethan still needs to
approve the candidates visually before they are used in a public listing.

## Remaining Ethan decisions

1. Test the real Starknet wallet signature.
2. Deploy/confirm the Ownerz Checkout escrow contract on Starknet Sepolia for public USDC top-up (beneficiary stays server-side, never published).
3. Approve or reject the ERC image candidates.
4. Supply/approve the EVM creator address and access-predicate decision.
5. Choose prepaid-credit listing verification versus fixed x402 pricing; if
   x402, approve network, `payTo`, and fixed price per tool.
6. Approve public terms, support contact, domain/endpoint stability, registry
   chain, registration transaction, and gas spend.
7. Approve any Base mainnet, Starknet mainnet, STRK20 checkout operation, or
   public launch separately.

## Verification

`tests/distribution.test.ts` covers JCS/NFC, Keccak-256 vectors, gated and
ready ERC manifests, prepaid-pricing blocking, x402 disabled/mainnet gates,
Base Sepolia challenge/structural verification without settlement, STRK20
transitions/reconciliation/ambiguity, and wallet UX checklist coverage.
