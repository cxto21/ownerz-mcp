# Ownerz secret rotation runbook

Operator runbook. Nothing here is automated, and no step in this document
was executed against production by writing it. Secret **values** never
belong in this repo, in chat, in shell history, in filenames, or in logs —
only names, locations, and procedures.

## Inventory (names only)

| Secret | Where it lives | What breaks if it leaks / is lost |
| --- | --- | --- |
| `RESULT_ENCRYPTION_KEY` (32-byte, base64) | Cloudflare Worker secret + operator vault (Proton Pass reference `pass://ownerz/result-encryption-key`) | Leak: encrypted job results readable. Loss: unexpired encrypted results unreadable. |
| `RECEIPT_PRIVATE_KEY_JWK` (Ed25519) | Cloudflare Worker secret + operator vault (`pass://ownerz/receipt-signing-key`) | Leak: forged receipts. Loss: cannot sign new receipts. |
| `RECEIPT_PUBLIC_KEY_JWK` | Worker var (public by design) | Not secret. Historical values must stay published for old-receipt verification. |
| `TURNSTILE_SECRET_KEY` | Cloudflare Worker secret | Leak: bot-check bypass for protected forms. |
| `OWNERZ_ALERT_WEBHOOK_TOKEN` (if alerts enabled) | Operator environment / Worker secret | Leak: forged operator alerts. |
| `OWNERZ_ALERT_WEBHOOK_URL` | Operator environment | Treat as sensitive: anyone with it can post alerts. |
| User API keys (`ownerz_…`) | Shown once to the user; only hashes stored in D1 | Leak: account-scoped spend. Rotate/revoke per account, never recover from hash. |
| Cloudflare / Wrangler operator credentials | Operator machine / vault only | Leak: full deploy + D1 access. Rotate at Cloudflare, audit first. |
| Future paymaster credential | Operator vault (`pass://ownerz/paymaster-api-key` reference exists) | Not active until wired; rotate with its provider. |
| `OWNERZ_OPERATOR_TOKEN` | Cloudflare Worker secret + operator environment | Leak: operational blocks, reconciliation, release recording. Rotate: set new secret (>=32 chars), update operator env, verify `operator.mjs blocks`, old value dies with the secret update. While unset, operator routes return 503. |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` (Season 1, gated) | Cloudflare Worker secrets, loaded by the owner | Leak: bot impersonation / forged webhook updates. Rotate at BotFather, update secrets, re-run `POST /api/telegram/setup-webhook` (reads the new secret from env), verify gated/live status on `/health`. |
| `LUMO_API_KEY` (only if a central key is ever approved) | Cloudflare Worker secret | Leak: Ownerz pays for someone else's inference. Absent today by design (session-key mode); setting it is a spend decision. |
| Escrow owner / operator keys (Sepolia today; mainnet slots empty) | Operator custody outside Cloudflare, separate keys; never in the Worker | Operator leak (v1): releases to a wrong beneficiary; mitigated by D1 beneficiary verification before release and, in escrow v2, by the beneficiary bound on-chain (a leaked operator can only authorize correct payouts early). Owner leak: pause/rotate operator/helper. Rotate operator with `set_operator` from the owner key; rotate owner with `transfer_ownership`; rehearse on Sepolia first. |
| `BENEFICIARY_ADDRESS` / `MAINNET_BENEFICIARY_ADDRESS` | Server-side config / Worker secret | Not a signing key, but a wrong value redirects top-up releases. Change only as a reviewed payment change with D1 intent verification; mainnet slot stays empty until rail 1 approval. |

Non-secret configuration (do not rotate as secrets, change via reviewed
config): `STARKNET_RPC_URL`, `STARKNET_CHAIN_ID`, `USDC_ADDRESS`,
`CHECKOUT_CONTRACT_ADDRESS` (public escrow destination), `TURNSTILE_SITE_KEY`,
`OWNERZ_ENVIRONMENT`, `OWNERZ_KILL_SWITCH`, `OWNERZ_DISABLED_OPERATIONS`.
`BENEFICIARY_ADDRESS` is server-side-only configuration: keep it in private
operator config / a Worker secret, never publish it in pages, health,
catalog, manifests, or intents, and treat a change as a reviewed payment
change (the checkout contract's onchain beneficiary must match).

Never request or store a user's Proton password, session, Drive key, or
STRK20 viewing key — there is nothing to rotate because Ownerz must never
hold them.

## When to rotate

- Suspected or confirmed exposure (leak, lost device, shared screenshot,
  secret pasted anywhere it should not be): rotate immediately, treat the
  old value as compromised.
- Operator departure or access change: rotate everything they could access.
- Scheduled hygiene: operator secrets at least every 12 months; alert
  webhook token every 6 months; Turnstile secret on provider guidance.
- After any incident where the secret was in scope, even if exposure is
  unproven.

## General procedure (every secret)

1. **Prepare** the new value in the operator vault first. Generate with a
   CSPRNG on the operator machine; never type a secret by hand, never put
   it in a command argument (shell history / process list). Prefer the
   provider dashboard or an interactive prompt.
2. **Stage**: set the new value in the target store (for Worker secrets,
   the operator runs `wrangler secret put <NAME>` and pastes at the
   prompt). Confirm the *name* is right before confirming the value.
3. **Verify**: `GET /health` returns `200` with
   `configuration: ready`; run one synthetic end-to-end check that uses
   the secret (see per-secret checks below). Watch error metrics for
   15 minutes.
4. **Revoke** the old value at its issuer where applicable (provider
   dashboard, old API key, old webhook token). A rotation that leaves the
   old value valid is not finished.
5. **Record** in the operations log: secret name, date/time, operator,
   reason code (`scheduled`, `suspected_exposure`, `operator_change`,
   `incident`), verification result. Never record values or fragments.
6. **Alert** (optional, env-gated): 
   `node scripts/alert-hook.mjs --event secret_rotation_completed --severity info`
   (add `--send` only in the configured operator environment). On failure
   use `secret_rotation_failed` with `high` severity.

Rollback rule: if verification fails, restore the previous value from the
vault, re-verify health, and debug offline. Do not leave production in
`configuration: attention_required` while experimenting.

## Per-secret notes

### `RESULT_ENCRYPTION_KEY` — read before rotating

Rotating this key without dual-key decrypt support makes every unexpired
encrypted result unreadable. Therefore, in order of preference:

1. Deploy dual-key support first (encrypt with new, decrypt with new or
   previous), rotate, wait for the result-retention window to pass, then
   remove the old key. Confirm dual-key support actually exists in the
   deployed code before relying on this path — do not assume it.
2. Or schedule rotation when no unexpired results matter, announce the
   cutover, and accept that old results become unreadable.

Never rotate this key blindly during an incident unless exposure is
confirmed; if it is confirmed, rotate and accept result loss — confidentiality
wins over result availability. Verification: run one synthetic job, fetch
its result, confirm decryption works; confirm `/health` is `200`.

### Receipt signing key (`RECEIPT_PRIVATE_KEY_JWK` / `RECEIPT_PUBLIC_KEY_JWK`)

1. Generate a new Ed25519 keypair in the operator vault.
2. Publish the new public JWK as `RECEIPT_PUBLIC_KEY_JWK` and set the new
   private JWK as the Worker secret in the same change window.
3. Keep the **old public key** published in the historical key list with
   its validity window and the cutover timestamp, so previously signed
   receipts remain verifiable forever.
4. Verification: run one synthetic job, verify the new receipt signature
   against the new public key, and re-verify one pre-cutover receipt
   against the old public key.
5. If the old private key may be compromised, mark receipts signed after
   the suspected exposure time as untrusted in the operations log; do not
   delete them — they remain evidence.

### `TURNSTILE_SECRET_KEY`

Rotate in the Cloudflare dashboard, update the Worker secret, then verify
one protected form submission succeeds and a tokenless submission is
rejected. `TURNSTILE_SITE_KEY` is public and rotates only with the widget.

### Alert webhook (`OWNERZ_ALERT_WEBHOOK_URL` / `OWNERZ_ALERT_WEBHOOK_TOKEN`)

Create the new endpoint/token at the receiver, update the operator
environment, dry-run first
(`node scripts/alert-hook.mjs --event secret_rotation_completed`), then
send one test alert with `--send`, confirm receipt, and revoke the old
token/endpoint. Until both `OWNERZ_ALERTS_ENABLED=true` and the URL are
set, the hook sends nothing.

### User API keys

Per-account rotation/revocation only (see `docs/context/operations.md`,
"API-key lifecycle"): replacement plaintext is shown once, only its hash is
stored, scopes/caps cannot broaden, spent credits carry over, and the old
key is revoked immediately by default. For suspected compromise, revoke
first and rotate second; check the audit log for `api_key.revoked` /
`api_key.rotated` and review ledger entries since the suspected exposure.

### Cloudflare / Wrangler operator credentials

Revoke the old token at Cloudflare first if compromise is suspected, then
issue a least-privilege replacement (only the zones/Workers/D1 the operator
needs), re-authenticate Wrangler, and verify with a read-only command
before any deploy. Review Cloudflare audit logs for deploys, secret
changes, and D1 exports during the exposure window.

## Incident rotation order

When several secrets are in scope, rotate in this order:

1. Cloudflare/Wrangler operator credentials (stop further access).
2. User API keys known or suspected exposed (revoke).
3. `RECEIPT_PRIVATE_KEY_JWK` (stop receipt forgery; preserve old public key).
4. `RESULT_ENCRYPTION_KEY` (per the dual-key / accept-loss decision above).
5. `TURNSTILE_SECRET_KEY`, alert webhook token/URL.
6. Re-verify `/health`, ledger/receipt integrity, and one synthetic job;
   record every rotation in the operations log with reason code `incident`.

## Tabletop dry-run (2026-12-21, no real secret rotated)

Walked through on paper against this runbook; nothing was rotated,
sent, or changed in production. Scenario: suspected exposure of
`OWNERZ_OPERATOR_TOKEN` plus the alert webhook token.

1. Block first if abuse is plausible: `operator.mjs block global`
   needs the (suspected) token, so the fallback order is Cloudflare
   dashboard secret update first, then block with the new token.
   Finding: the kill switch must not depend solely on the credential
   being rotated; `OWNERZ_KILL_SWITCH` in Worker vars is the
   independent brake.
2. Rotate operator token (new value in vault, `wrangler secret put`,
   verify `operator.mjs blocks` + `/health` 200, old value invalid
   immediately because the Worker compares against the current
   secret only).
3. Rotate alert webhook token at the receiver, dry-run
   `alert-hook.mjs --event secret_rotation_completed`, then one
   `--send` test only when a webhook is actually configured. Today
   alerts are dry-run with no webhook: the tabletop confirms nobody
   would be paged, which is a named mainnet blocker, not a pass.
4. Check audit log for `operation.denied`, block changes, and
   `escrow.release_recorded` during the exposure window; reconcile
   (`operator.mjs reconciliation`, release-owed list) before
   unblocking.
5. Record names, times, reason code `suspected_exposure`, and
   verification results in the operations log; never values.

Gaps confirmed by the tabletop, all gated on Ethan: no alert
webhook destination, no recurring backup cadence/dead man's switch,
dual-key decrypt support for `RESULT_ENCRYPTION_KEY` not verified in
deployed code (do not rotate it blind), and historical receipt
public-key publication must be checked before any receipt-key
rotation. Real rotation of any production secret happens only on
Ethan's explicit instruction.
