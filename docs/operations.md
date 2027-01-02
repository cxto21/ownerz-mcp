# Ownerz operations: backup drill, health, metrics, and alerts

This is the operator-facing operations document. Implementation detail for
rate limits, kill switches, audit events, and account export/deletion lives
in `docs/context/operations.md`; secret rotation lives in
`docs/secret-rotation.md`.

Status labels used below:

- **Implemented** — code exists in this repo and was exercised locally.
- **Spec** — the contract operators and future code should follow. A spec
  item is not a claim that production emits it today.

## 1. Local backup / restore drill (implemented)

The drill proves the export → checksum → restore → verify mechanics on
synthetic fixture data. It never reads production data, never connects to
Cloudflare/D1, and prints only row counts, byte sizes, and SHA-256 hashes.

```bash
# Full drill in a temp directory (bundle deleted afterwards):
node scripts/backup-drill.mjs

# Keep the bundle for inspection:
node scripts/backup-drill.mjs --out /tmp/ownerz-drill

# Re-verify a kept bundle (checksums, secret-pattern scan, SQL restore
# into a fresh temp SQLite database, count/hash/ledger comparison):
node scripts/verify-backup-bundle.mjs /tmp/ownerz-drill

# The drill SQL also satisfies the production export shape verifier:
node scripts/verify-backup.mjs /tmp/ownerz-drill/backup.sql
```

What the drill does, in order:

1. Creates a synthetic SQLite database with the six tables the production
   verifier requires: `accounts`, `api_keys`, `jobs`, `ledger_entries`,
   `payment_intents`, `receipts`. Columns are a drill subset, **not** the
   production schema, and all rows are fixture rows (hash-shaped fake key
   hashes, `fixture-signature-*` receipts, fixed timestamps).
2. Exports `backup.json` (canonical, sorted keys) and `backup.sql`
   (`CREATE TABLE` + `INSERT` statements).
3. Writes `manifest.json` (per-table row counts and canonical SHA-256
   hashes, ledger total, per-file bytes + SHA-256) and `SHA256SUMS`.
4. Scans the bundle for forbidden secret patterns (plaintext Ownerz API
   keys, bearer tokens, private-key JWK material, secret assignments) —
   the same codes as `scripts/verify-backup.mjs`, without printing matches.
5. Restores `backup.sql` into a **new** temporary SQLite database and
   verifies row counts, per-table canonical hashes, and the ledger total
   against the manifest; the JSON export is checked the same way.
6. Prints a JSON proof (`ok`, per-table counts/hashes, file checksums,
   individual check booleans, `fixture_only: true`,
   `production_data_touched: false`) and exits 0 only if every check passes.

Tampering with any bundle file after export fails verification with
`checksum_mismatch:<file>`. This is covered by `tests/ops-scripts.test.ts`.

### Cadence

- Run the drill after any change to backup tooling or table shape, and in
  CI or a weekly operator routine once real users or money are involved.
- A failing drill blocks reliance on the backup procedure until fixed;
  treat it as `restore_drill_failed` (see alerts below).

### Production backup and restore (operator procedure, not automated here)

Production backups remain an operator-run procedure — nothing in this repo
exports or restores production data automatically. The full procedure
(export with Wrangler, verify with `scripts/verify-backup.mjs`, encrypt
before off-machine storage, rehearse into a new non-production database,
kill-switch-first production restore into a new D1 database) is documented
in `docs/context/operations.md` under "Backup and restore runbook". Rules
that always apply:

- Never rehearse a restore by overwriting production.
- Treat every export as sensitive; encrypt before off-machine storage and
  store the checksum separately from the encrypted file.
- Record backup time, checksum, restore target, row counts, operator, and
  result in the operations log. Counts and hashes only — never row content.
- Proposed targets to confirm before real-money production (spec, not a
  current commitment): RPO ≤ 24h (daily export), RTO ≤ 4h (restore into a
  new database, verify, switch bindings).

## 2. Health and status (implemented surface)

`GET /health` returns `200` when the database answers `SELECT 1` and the
security configuration validates, otherwise `503`. Response fields (codes
and booleans only, never secret values):

| Field | Values |
| --- | --- |
| `ok` | `true` / `false` |
| `service` | `ownerz-mcp` |
| `version` | Worker version string |
| `database` | `ready` / `unavailable` |
| `configuration` | `ready` / `attention_required` (omitted when DB is down) |
| `topups` | `configured` / `checkout_pending` / `beneficiary_pending` |
| `mainnet_enabled` | `true` (mainnet open under low caps; see `mainnet_rails`, `rails`, `value_caps`) |
| `operator_entity` | `Exponencial INC SAS` |
| `distribution` | `pre-registration` |

`GET /status` is the human page over the same database readiness signal and
links to `/health` for the machine-readable state.

Operator interpretation:

- `503` + `database: unavailable` → D1/binding incident; page on-call.
- `503` + `configuration: attention_required` → a required secret/binding
  is missing or malformed; check configuration codes, rotate/repair per
  `docs/secret-rotation.md`. Do not "fix" by printing secret values.
- `200` + `topups: checkout_pending` → healthy, top-ups intentionally off until the Ownerz Checkout contract is deployed and configured. The escrow beneficiary is server-side only and never appears in health output.

## 3. Metrics spec

Spec for dashboards/alerting. Labels are allowlisted codes only. Never emit
file content, extracted text, prompts, email addresses, API keys or hashes,
wallet addresses/signatures, account IDs, raw IPs, ciphertext, or free-form
error messages as metric labels or log fields.

| Metric | Type | Labels | Alert threshold (proposed) | Severity |
| --- | --- | --- | --- | --- |
| `ownerz_health_ok` | gauge 0/1 | `environment` | `0` for 2 consecutive minutes | critical |
| `ownerz_health_latency_ms` | histogram | `environment` | p95 > 2000ms for 10m | warning |
| `ownerz_db_errors_total` | counter | `operation` | > 5 in 5m | high |
| `ownerz_requests_total` | counter | `route_group`, `status_class` | 5xx ratio > 5% over 10m (min 50 req) | high |
| `ownerz_rate_limit_denied_total` | counter | `policy` | > 10× 7-day same-hour baseline | warning |
| `ownerz_operation_blocked_total` | counter | `operation`, `reason_code` | any kill-switch change | high |
| `ownerz_topup_verification_failures_total` | counter | `code` | > 3 in 1h | high |
| `ownerz_refunds_total` | counter | `tool_id` | > 10 in 1h or > 25% of runs in 1h | warning |
| `ownerz_audit_write_failures_total` | counter | — | > 0 in 5m | high |
| `ownerz_backup_verify_ok` | gauge 0/1 | `environment` | `0`, or no success in 36h | high |
| `ownerz_restore_drill_ok` | gauge 0/1 | `environment` | `0`, or no success in 8 days | warning |
| `ownerz_credits_reserved_age_seconds` | gauge | — | oldest reservation > 15m | warning |

Proposed service objectives to confirm before real-money production:
`/health` availability ≥ 99.5% monthly; quote/run 5xx ratio < 1% monthly.
These are targets, not measured claims.

## 4. Alert hooks (implemented, env-gated, dry-run by default)

`scripts/alert-hook.mjs` is the operator alert sender. Safety contract:

- Without `--send` it **never** makes a network request; it prints the
  payload and whether sending is configured.
- With `--send` it still sends nothing unless both are set:
  `OWNERZ_ALERTS_ENABLED=true` and `OWNERZ_ALERT_WEBHOOK_URL=https://…`
  (`http` is accepted only for `localhost`/`127.0.0.1` test receivers).
- Optional `OWNERZ_ALERT_WEBHOOK_TOKEN` is sent as a bearer header and is
  never printed. The webhook URL is never printed either.
- Payloads are allowlisted and event-coded; free-form text is rejected.

```bash
# Dry-run (default): prints payload, sends nothing.
node scripts/alert-hook.mjs --event health_failed --severity critical

# Real send (operator environment only; both env vars required):
OWNERZ_ALERTS_ENABLED=true OWNERZ_ALERT_WEBHOOK_URL=https://… \
  node scripts/alert-hook.mjs --event backup_verify_failed --severity high --send
```

Payload (`ownerz.alert.v1`): `service`, `event`, `severity`
(`info|warning|high|critical`), `environment`, `occurred_at`. Nothing else.

Event codes: `health_failed`, `database_unavailable`,
`configuration_attention_required`, `backup_verify_failed`,
`restore_drill_failed`, `rate_limit_spike`, `kill_switch_changed`,
`topup_verification_failures`, `refund_spike`, `audit_write_failures`,
`secret_rotation_completed`, `secret_rotation_failed`.

Wiring guidance (spec): the health monitor, backup job, and drill runner
call the hook with the matching event code on failure; a scheduled
"dead man's switch" alerts `backup_verify_failed` if no successful backup
verification is recorded within 36h. Alert delivery failure must itself be
visible in the operations log — never silently swallowed.

## 5. Incident order (summary)

1. Block the affected operation (kill switch / disabled operations).
2. Preserve audit evidence; note counts, codes, and timestamps only.
3. Revoke compromised API keys; rotate affected operator secrets per
   `docs/secret-rotation.md`.
4. Verify ledger/receipt integrity (counts, totals, hashes).
5. Restore only into a new database first; verify; then switch bindings.
6. Reopen operation by operation, watching health and error metrics.

## Hardening P0: core guard, caps, reconciliation, operator CLI (v0.32.48)

- **Kill switches per rail + network, enforced in core** (`src/ops-guard.ts`):
  HTTP and MCP share the same spend/intent paths, so an operational block
  stops both. Flag keys: `global`, `<rail>`, `<rail>:<network>`,
  `network:<network>` (rails: tool_execution, credit_spend, topup_public,
  topup_private, payment_link, paid_file_unlock, soulbound_badge,
  channel_payment, private_channel, token_gate, privacy_bridge, trial_key).
  Legacy operation flags (`topup`, `tool_execution`, ...) keep working.
  `OWNERZ_KILL_SWITCH=true` blocks everything. Mainnet is open;
  clearing a block reopens only that rail/network, under the caps.
- **Visibility**: `/health` reports `operational_blocks`, `kill_switch`,
  per-network `rails`, `value_caps`, `alerts`, and a reconciliation summary;
  `/status` shows active blocks and the reconciliation alert state.
- **Operator CLI** (no raw SQL): `node scripts/operator.mjs block|unblock
  <flag_key> [reason]`, `blocks`, `reconciliation`, and
  `record-release --intent-id|--intent-hash ... --beneficiary ... --tx-hash
  ... [--dry-run]`. Requires `OWNERZ_OPERATOR_TOKEN` in the environment
  (Worker secret; while unset the operator endpoints return 503).
- **Value caps**: per account/day, global/day, and per intent, in credits.
  Sepolia defaults are far above current testnet use; mainnet defaults are
  very low: 2,000 credits account/day (USD 20), 20,000 global/day
  (USD 200), 1,000 per intent (USD 10). Overrides:
  `OWNERZ_CAP_<SEPOLIA|MAINNET>_<ACCOUNT|GLOBAL|INTENT>_DAY_CREDITS`
  (intent cap uses `..._INTENT_CREDITS`).
- **Reconciliation** (read-only): ledger vs balances vs intents invariant
  checks with an `alert` flag on any mismatch, in `/health`, the operator
  endpoint, and the daily cron check. It never writes or auto-blocks.
- **Alerts**: env-gated dry-run by default (`OWNERZ_ALERTS_ENABLED` +
  `OWNERZ_ALERT_WEBHOOK_URL`); no webhook is configured today, so cron
  checks log a dry-run payload and page nobody. `scripts/alert-hook.mjs`
  carries the same events (reconciliation_mismatch, kill_switch_changed,
  stale_reservation).
- **Escrow release recording**: `scripts/release-escrow.sh` verifies the
  beneficiary against `CONFIGURED_BENEFICIARY` (when set) and against D1
  via the operator endpoint dry-run (when `OWNERZ_OPERATOR_TOKEN` is set)
  before releasing, then records `released_at`/`release_tx_hash` so
  payment-link lists show "released". A beneficiary mismatch refuses.
- **Network selector**: functional Sepolia/Mainnet selector in the navbar
  wallet pill/modal on every route. Switching network rebinds the session
  to that network (fresh wallet signature, chain switch SN_SEPOLIA /
  SN_MAIN `0x534e5f4d41494e`, per-network RPC); balances are separate and
  never convert, welcome/trial credits are Sepolia-only, and mainnet
  top-up/execution/spend run under the caps above. Ethan's phone visual
  verdict gates visual changes to this surface.

## dApp UX P0 (v0.32.49)

Quote-gated Run in /app (exact credits/USD on the button, auto-quote on
input change, insufficient known balance blocks with inline top-up),
always-visible network pill with the 125 free Sepolia-credit hook logged out and
available/reserved/spent in the wallet modal, first-screen diet on home
and /app, channel progressive disclosure with threshold default 10 and
immutable summary-confirm, home ?filter=free truth split (only truly free
usable tools listed as free), >=44px mobile tap targets with a sticky
Run bar in the tool popup, private-payment preflight ladder with live
pool-fee display (`GET /api/pool-fee`, RPC `get_fee_amount`, labeled
last-verified fallback), and plain-language signing sheets. Rules live
in `src/ux-p0.ts` with tests in `tests/ux-p0.test.ts`. Ethan's phone
visual verdict is the acceptance gate for visual changes.

## Season 1 points (v0.32.50)

Testnet loyalty ledger (migration 0037) behind the dedicated
`/season-1` launch-program subroute (not a catalog tool): idempotent points events, caps 10,000 total and social+community
1,500/season (30/day, 120/week) enforced in the award insert, daily and
weekly missions, verifiable social proof, tracked share links, and
referrals with anti-sybil caps. Telegram is gated: the webhook returns
503 `gated` until the owner loads `TELEGRAM_BOT_TOKEN` and
`TELEGRAM_WEBHOOK_SECRET` as Worker secrets plus `TELEGRAM_GROUP_CHAT_ID`
(and optionally `TELEGRAM_BOT_USERNAME`) in Cloudflare and calls
`POST /api/telegram/setup-webhook` (no input; hardcoded URL, env secrets only). Full runbook and limits:
`docs/season-1.md`. Points promise no token, conversion, or profit.

## Mainnet open + ops rehearsals (v0.32.51 preparation, since opened)

- **Rails open under low caps** (`src/mainnet-rails.ts`,
  `docs/mainnet-rails-checklist.md`): public top-up, credit spend,
  payment links and paid file unlock are open on mainnet, operated
  by Exponencial INC SAS, with per-rail kill-switch keys and caps of
  USD 10 per intent / USD 20 per account per day / USD 200 global
  per day (1,000 / 2,000 / 20,000 credits). Private STRK20 on
  mainnet is paused for new intents in the staged rollout.
  It opens with helper v4 and its accounted idle balance.
  Public mainnet and Sepolia stay open. Badge creation on
  mainnet opens with badge v2 and signed issuer terms.
  Token-gate clearance and the Privacy Bridge are in use
  on mainnet. Season 1 remains a Sepolia testnet rail.
  See `docs/deployment-truth.md` for the verified state. `/health` reports `mainnet_enabled: true`,
  `operator_entity`, `mainnet_rails` (slot names + configured counts
  only, never values), per-network `rails` and `value_caps`.
- **Escrow v2**: beneficiary bound on-chain at pay time, operator
  `authorize_release`, then permissionless `execute_release` to the
  bound beneficiary only (snforge suite 39/39 at rehearsal). Signer
  boundary: the Worker never holds a fund-moving key; execution
  automation is beneficiary/keeper/capped relayer, and release
  remains operator-executed, not automatic.
- **Release automation list**: `GET /api/operator/release-owed`
  (operator token required) and `operator.mjs release-owed` list
  credited unreleased intents oldest first (bounded 50) for the
  operator/keeper process outside the Worker. `/health`
  reconciliation carries `release_owed_count` and oldest age only;
  the daily cron dispatches `release_owed_stale` (warning >24h,
  high >72h) through the same env-gated alert hook. Alerts remain
  dry-run with no webhook configured: nobody is paged today.
- **Secret rotation**: inventory completed (operator token,
  Telegram, Lumo, escrow owner/operator, beneficiary) and a
  tabletop dry-run recorded in `docs/secret-rotation.md`
  (2026-12-21). No real secret was rotated.
- **Backup/restore drill on a production copy (2026-12-22 UTC)**:
  read-only export of production D1 via Composio Cloudflare
  (`CLOUDFLARE_EXECUTE_D1_QUERY`, SELECT only, every response
  verified `changed_db=false`, `rows_written=0`; 207 read queries,
  large ciphertext columns chunked with `substr` and length-checked
  on reassembly), restored into a local SQLite copy — production
  was never overwritten and the copy was deleted after the drill.
  Result: 50 tables, 71 indexes restored, 359 rows, row counts
  matched the export exactly, `PRAGMA integrity_check = ok`.
  Invariants on the copy: negative balances 0, mainnet nonzero
  balances 0, Sepolia mirror mismatch 0, ledger unknown network 0,
  intents released without tx 0, orphan balances 0, orphan ledger
  0; release owed 3 (credited, unreleased Sepolia intents — an
  operator follow-up, not a restore defect). Balances: Sepolia
  2 accounts, 226 available / 0 reserved / 324 spent credits;
  mainnet 1 account at 0. Ledger: Sepolia 27 entries, net +246.
  Intents: 7 credited, 13 pending, all Sepolia. Measured RTO for
  this path: 279.5s total (279.4s export through the paged API,
  0.08s local restore; 2,080,768-byte restored file). That export
  path is a rehearsal route, not a backup cadence: a recurring
  encrypted backup with a dead man's switch is still an open
  operator decision now that mainnet is live under low caps.
