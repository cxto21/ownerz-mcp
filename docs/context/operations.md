# Ownerz security and operations

This document describes the disjoint security primitives in `src/security.ts`.
They are not active until the coordinator applies migration
`0005_security_ops.sql` and wires the functions into HTTP/MCP routes.

## Integration order

1. Apply `migrations/0005_security_ops.sql` locally, then in production during a
   controlled deploy.
2. Add optional Worker variables:
   - `OWNERZ_ENVIRONMENT=production`
   - `OWNERZ_KILL_SWITCH=false`
   - `OWNERZ_DISABLED_OPERATIONS=` (comma-separated operation names)
3. Extend the shared `Env` type with the three optional variables, or pass the
   existing environment as `SecurityEnv`.
4. Call `assertSecurityConfig(env, { production: true })` during startup/health
   checks. Require checkout contract + server-side beneficiary only when top-ups are enabled (`requirePayments`).
5. Call `assertOperationEnabled` before paid execution, wallet challenges,
   trial issuance, top-ups, mail simulation, export, and deletion.
6. Apply rate-limit policies before expensive or abuse-prone work.
7. Expose API-key list/revoke/rotate and account export/deletion only behind a
   valid bearer key. Deletion and current-key revocation require explicit
   confirmation.
8. Make authentication reject accounts with `deleted_at` set. Deletion already
   revokes keys and replaces key hashes, so this is defense in depth.
9. Schedule `cleanupExpiredSecurityData` daily through a Cron Trigger or an
   operator-only maintenance route.

## Rate-limit policy

Subjects are hashed with the scope before storage. Raw IP addresses, wallet
addresses, account IDs, and API-key IDs are not stored in rate-limit buckets.
Use `clientIp(request)` for the Cloudflare-provided IP; do not trust
`x-forwarded-for` by default.

| Policy | Subject | Default |
| --- | --- | ---: |
| `quote_per_ip` | IP | 120/minute |
| `quote_per_account` | account | 300/minute |
| `run_per_account` | account | 60/minute |
| `run_per_api_key` | API key | 30/minute |
| `wallet_challenge_per_ip` | IP | 20/10 minutes |
| `wallet_challenge_per_wallet` | wallet | 10/10 minutes |
| `trial_key_per_ip` | IP | 5/hour, in addition to the existing daily trial rule |
| `topup_per_account` | account | 20/hour |
| `mail_simulation_per_account` | account | 30/hour |
| `export_per_account` | account | 10/hour |
| `deletion_per_account` | account | 5/day |

Denied requests return `429 rate_limited` with `retry_after_seconds` and
`reset_at`. The coordinator should also emit a `Retry-After` HTTP header.

## Kill switches

Two layers are available:

- Environment: `OWNERZ_KILL_SWITCH=true` blocks every guarded operation.
  `OWNERZ_DISABLED_OPERATIONS=tool_execution,topup` blocks named operations.
- D1: `setOperationalBlock` stores a reversible block with a reason code and a
  hashed operator subject. This avoids a redeploy during an incident.

Guarded operation names are `tool_execution`, `quote`, `wallet_challenge`,
`trial_key`, `topup`, `mail_simulation`, `account_export`, and
`account_deletion`.

Do not expose flag mutation publicly. Put it behind operator authentication,
record the operator identity outside the audit table, and use reason codes such
as `incident_response`, `provider_outage`, or `abuse_spike`, never free-form
incident details.

## Audit events

`recordAuditEvent` stores event type, outcome, optional account ID, request ID,
hashed subject, timestamp, and allowlisted metadata. Allowed metadata keys are
limited to IDs, scope, status, code, operation, counts, credits, limits, window,
and reason code.

Never add file content, extracted text, prompts, email addresses, API keys,
wallet signatures, private keys, viewing keys, ciphertext, or raw IP addresses.
The sanitizer drops unknown keys and obvious credential/email values, but route
code must still avoid passing sensitive data.

Recommended events:

- `rate_limit.denied`
- `operation.blocked`, `operation.unblocked`, `operation.denied`
- `api_key.revoked`, `api_key.rotated`
- `account.exported`
- `account.deletion_requested`, `account.deleted`
- `topup.credited`, `topup.rejected`
- `wallet.challenge_verified`, `wallet.challenge_rejected`

## API-key lifecycle

- `listApiKeys` returns prefixes and lifecycle metadata, never key hashes.
- `revokeApiKey` is account-scoped and idempotent. Revoking the key used for
  the current request requires `confirmCurrent: true`.
- `rotateApiKey` returns replacement plaintext once and stores only its hash.
  Rotation cannot broaden scopes or increase the spending cap. Spent credits
  carry over so rotation cannot reset a cap. The old key is revoked immediately
  by default; an optional grace period shortens its expiry to at most one hour.

Suggested routes:

- `GET /api/keys`
- `POST /api/keys/:id/revoke`
- `POST /api/keys/:id/rotate`

## Export and deletion safeguards

Run every evidence export through `assertExportSafe` before returning it.
Receipt signatures are allowed under `receipts`; wallet signatures, content,
ciphertext, Proton email, API keys, key hashes, private keys, and viewing keys
are blocked.

Account deletion is a two-step flow:

1. `requestAccountDeletion` requires the literal confirmation `DELETE`, export
   acknowledgement, no reserved credits, no active jobs, and no pending
   payment intents. A positive balance requires explicit forfeit confirmation.
2. `confirmAccountDeletion` requires the one-time token within 15 minutes and
   rechecks blockers before anonymizing the account.

Deletion revokes and hash-replaces API keys, clears encrypted job results,
deletes Proton linkage/mail orders/trial records, zeroes credits, and replaces
the wallet address with a pseudonymous deleted marker. Ledger entries, signed
receipts, job hashes, and payment references remain for financial evidence.
Confirm the retention period and legal basis before real-money production.

Suggested routes:

- `GET /api/account/export-manifest`
- `POST /api/account/delete/request`
- `POST /api/account/delete/confirm`

## Configuration checks

`validateSecurityConfig` returns codes and booleans only. It never returns
secret values. It checks D1/KV bindings, a 32-byte result-encryption key,
Ed25519 receipt private/public JWK shape, HTTPS Starknet RPC, chain ID, USDC
address, checkout contract configuration, and server-side beneficiary configuration (booleans only, never the beneficiary value).

Production health should fail when required secrets are missing. A missing
checkout contract or beneficiary should disable top-ups rather than take the
whole MCP offline unless the coordinator explicitly requires payments for
the deployment.

## Backup and restore runbook

Backups contain account, ledger, receipt, and encrypted-result metadata. Treat
every export as sensitive even though API-key plaintext and file plaintext are
not stored.

### Create and verify a backup

Use an operator machine with Wrangler already authenticated. Do not put tokens
in shell history, scripts, or filenames.

```bash
mkdir -p backups
npx wrangler d1 export ownerz-mcp --remote --output backups/ownerz-mcp-YYYYMMDD-HHMM.sql
node scripts/verify-backup.mjs backups/ownerz-mcp-YYYYMMDD-HHMM.sql
```

The verifier prints only file size, SHA-256, required-table presence, insert
counts, and pass/fail. It rejects obvious API keys, bearer tokens, private-key
JWK material, and result-encryption-key assignments without printing matches.

Encrypt the verified backup before off-machine storage, for example with an
operator-held `age` recipient or Proton Drive upload from the operator's own
account. Store the checksum separately from the encrypted file. Never upload
an unencrypted D1 export to a public link.

### Rehearse restore

Restore into a new local database or a new non-production D1 database. Never
rehearse by overwriting production.

```bash
npx wrangler d1 execute ownerz-mcp-restore-test --local --file backups/ownerz-mcp-YYYYMMDD-HHMM.sql
npx wrangler d1 execute ownerz-mcp-restore-test --local --command "SELECT COUNT(*) AS accounts FROM accounts;"
npx wrangler d1 execute ownerz-mcp-restore-test --local --command "SELECT COUNT(*) AS ledger_entries FROM ledger_entries;"
npx wrangler d1 execute ownerz-mcp-restore-test --local --command "SELECT COUNT(*) AS receipts FROM receipts;"
```

Record backup time, checksum, restore target, row counts, operator, and result
in the operations log. Rehearse after schema changes and at least monthly once
real users or money are involved.

### Production restore

1. Enable the kill switch for tool execution and top-ups.
2. Export the current damaged database before changing it.
3. Restore into a new D1 database and verify counts, balances, ledger totals,
   receipts, and latest timestamps.
4. Point a preview Worker at the restored database and run health, catalog,
   balance, job-history, and export checks with a test account.
5. Only then switch production bindings, keep the old database for rollback,
   and disable the kill switch operation by operation.

## Secret rotation

- Result encryption key: deploy dual-key decrypt support before rotating, or
  wait for encrypted results to expire and accept that old results become
  unreadable. Never rotate blindly while unexpired results matter.
- Receipt signing key: publish the new public key, keep the old public key for
  historical receipt verification, and record the cutover timestamp.
- API keys: use rotation/revocation above; never recover plaintext from hashes.
- Operator secrets belong in Proton Pass or Cloudflare secret storage, injected
  at runtime and never committed.

## Monitoring and incident response

Alert on health failure, D1 errors, rate-limit spikes, kill-switch changes,
top-up verification failures, refund spikes, audit-write failures, and backup
verification failures. Dashboards must aggregate counts and codes only; do not
send content, email addresses, wallet signatures, or API keys to analytics.

Incident order: block the affected operation, preserve audit evidence, revoke
compromised keys, rotate affected operator secrets, verify ledger/receipt
integrity, restore only into a new database first, then reopen gradually.
