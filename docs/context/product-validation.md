# Product validation

Ownerz validation proves that people and agents can complete valuable sensitive-file jobs
without manual help, understand the privacy boundary, return for a second job, and eventually
pay enough to cover execution and support. Page views, trial issuance, stars, and token
activity are not substitutes for completed repeat jobs.

This document is an implementation specification for privacy-preserving product analytics.
It does not authorize production launch, real-money charging, public registration, or
collection of file content for analytics.

## Validation questions

1. Can a new tester obtain a key and complete a first job without help?
2. Which task creates repeat use within seven days?
3. Do users understand quote, spending cap, idempotency, result expiry, and sandbox privacy?
4. What does a successful job cost in infrastructure, failures, refunds, and support time?
5. Which channel produces activated users: MCP directory, developer docs, Proton workflow,
   Starknet community, or direct professional outreach?
6. What evidence would justify testnet top-up, paid production, marketplace, or Ownerz Pass?

## North-star and guardrail metrics

### North star

**Weekly repeat completed jobs**: distinct accounts that complete at least one job in the
current seven-day window and had completed a job in a prior seven-day window.

Report it beside, never instead of, first-job activation and failure rate.

### Activation funnel

| Step | Definition | Primary source |
| --- | --- | --- |
| `landing_viewed` | Product, pricing, developer, or status page rendered | Privacy-preserving page event |
| `trial_requested` | User or agent requests a trial key | Worker |
| `trial_issued` | Capped trial key created | Ledger/account record |
| `wallet_challenge_started` | Wallet challenge requested | Worker |
| `wallet_verified` | SNIP-12 signature accepted and full key issued | Worker |
| `catalog_searched` | Task search executed | MCP/HTTP |
| `tool_inspected` | Tool manifest or catalog detail read | MCP/HTTP |
| `quote_created` | Authoritative quote returned | Core |
| `job_reserved` | Credits reserved under an idempotency key | Ledger |
| `job_delivered` | Tool succeeded and receipt issued | Jobs/receipts |
| `result_retrieved` | Delivered result reopened before expiry | Worker |
| `receipt_exported` | Evidence export generated | Worker |
| `second_job_delivered` | Second distinct successful job for the account | Jobs |
| `repeat_week_active` | Successful job in a later seven-day window | Jobs |

### Quality and economics

- **First-job activation rate** = accounts with `job_delivered` within 24 hours of key issuance
  divided by accounts issued a key.
- **Unaided completion rate** = testers completing the scripted task with zero operator
  interventions divided by testers who started.
- **Quote-to-run rate** = reserved jobs divided by quotes, segmented by tool and client type.
- **Job success rate** = delivered jobs divided by reserved jobs.
- **Refund rate** = refunded jobs divided by reserved jobs.
- **Unknown-billing rate** = jobs or requests ending in unknown billing divided by paid
  attempts. Target is zero; every occurrence is an incident candidate.
- **Duplicate-charge count** = ledger settlements beyond one per idempotency scope. Target is
  zero and release-blocking.
- **Median time to first job** = key issuance to first delivered job.
- **Median job latency** = reservation to delivered/refunded terminal state, by tool and size
  bucket.
- **Result retrieval rate** = delivered jobs reopened before expiry divided by delivered jobs.
- **Seven-day repeat rate** = activated accounts with another delivered job within seven days
  divided by activated accounts old enough to observe for seven days.
- **Support burden** = support contacts and operator minutes per 100 delivered jobs.
- **Gross margin per job** = recognized credit revenue minus infrastructure, provider,
  payment, refund, and allocated support cost. Test credits use a shadow price until real
  pricing is approved.
- **Privacy comprehension** = testers who correctly state that sandbox tools see ephemeral
  plaintext and are not end-to-end encrypted.

### Guardrails

- Zero duplicate charges.
- Zero plaintext in analytics, logs, receipts, exports, or support diagnostics.
- Zero API keys, wallet signatures, private keys, viewing keys, Proton credentials, or file
  names in analytics.
- Unknown billing remains distinct from zero and never triggers automatic retry.
- Trial abuse controls do not silently block legitimate testers without a measurable error.
- Marketplace and soulbound work do not start before repeat-use and payment gates pass.

## Event specification

Events are append-only, content-free, and versioned. The server is authoritative for account,
billing, job, and payment events. Browser events are directional only.

```json
{
  "schema_version": "ownerz.analytics.v1",
  "event_id": "evt_opaque",
  "event_name": "job_delivered",
  "occurred_at": "2026-12-18T17:42:00Z",
  "account_ref": "acct_hmac_opaque",
  "session_ref": "sess_opaque_optional",
  "channel": "mcp",
  "client_type": "agent",
  "tool_id": "redact_pii",
  "job_ref": "job_hmac_opaque",
  "request_id": "req_opaque",
  "credits_quoted": 6,
  "credits_settled": 6,
  "billing_status": "settled",
  "privacy_level": "sandbox",
  "input_size_bucket": "lt_5k_chars",
  "latency_ms": 842,
  "result": "success",
  "error_code": null,
  "experiment": "tester_cohort_01",
  "variant": "control"
}
```

### Required fields

- `schema_version`
- `event_id`
- `event_name`
- `occurred_at`
- `channel`: `web`, `mcp`, `http`, `proton_free`, `proton_bridge`, or `operator`
- `result`: `success`, `failure`, `rejected`, or `unknown`

### Optional dimensions

- Opaque account, session, job, request, cohort, and experiment references.
- Tool ID, privacy level, provider, client type, wallet type, and integration surface.
- Credits quoted, reserved, settled, refunded, and billing status.
- Input and output size buckets, page-count bucket, latency, retry count, and error code.
- Acquisition source and campaign only when supplied without fingerprinting.
- Support category and operator minutes for support events.

### Size buckets

Use buckets instead of exact sizes:

- Text: `0`, `1_5k`, `5k_25k`, `25k_100k`, `over_limit` characters.
- PDF: `0_100kb`, `100kb_1mb`, `1mb_5mb`, `over_limit`.
- Pages: `1`, `2_10`, `11_50`, `51_100`, `over_limit`.
- Latency: store milliseconds server-side; publish only median and p95 aggregates.

### Never collect

- File content, extracted text, summaries, prompts, email bodies, or attachment names.
- Raw email addresses in analytics. Use a keyed HMAC reference only when account linkage is
  necessary, and keep the HMAC key outside the analytics store.
- Raw wallet addresses in product analytics. Wallet verification events use opaque account
  references; onchain reconciliation remains in the payment system.
- API keys, key hashes, signatures, private keys, viewing keys, session tokens, or Proton
  credentials.
- Precise IP addresses after abuse-control processing. Trial issuance may retain the existing
  hashed network signal for its stated abuse purpose.
- Browser fingerprints, cross-site identifiers, or third-party advertising identifiers.

## Event catalogue

### Acquisition and activation

- `landing_viewed`
- `pricing_viewed`
- `developers_viewed`
- `status_viewed`
- `trial_requested`
- `trial_issued`
- `trial_rejected`
- `wallet_challenge_started`
- `wallet_verified`
- `wallet_verification_failed`
- `mcp_connected`
- `catalog_searched`
- `tool_inspected`

### Jobs and billing

- `quote_created`
- `quote_rejected`
- `job_reserved`
- `job_delivered`
- `job_refunded`
- `job_failed`
- `job_reopened`
- `result_retrieved`
- `result_expired`
- `receipt_exported`
- `insufficient_balance`
- `idempotency_conflict`
- `unknown_billing_detected`
- `duplicate_charge_detected`

### Proton workflow

- `proton_draft_created`
- `proton_order_imported`
- `proton_order_approved`
- `proton_order_rejected`
- `proton_result_draft_created`
- `proton_loop_completed`

Do not record sender, recipient, subject, body, attachment name, or message ID in analytics.
Operational mail state belongs in the mail adapter with its own retention policy.

### Payments

- `topup_intent_created`
- `topup_tx_submitted`
- `topup_verified`
- `topup_rejected`
- `topup_expired`
- `private_topup_proven`
- `x402_challenge_issued`
- `x402_settled`

Payment events use opaque intent references. Transaction hashes and wallet addresses remain
in payment reconciliation records, not general product analytics.

### Support and trust

- `support_contacted`
- `support_resolved`
- `privacy_question_asked`
- `security_report_received`
- `key_revoked`
- `account_deleted`

## Tester cohorts

### Cohort 0: operator proof

Purpose: close technical loops before inviting users.

- Ethan sends and imports the Proton Free test order.
- Ethan verifies a real Starknet wallet signature.
- The Sepolia Ownerz Checkout escrow contract is deployed/configured only after explicit approval; the beneficiary stays server-side and unpublished.
- One testnet top-up credits exactly once.
- One external MCP client completes quote, run, reopen, and export.

Exit gate: every loop has a receipt or content-free evidence record and a repeatable runbook.

### Cohort 1: five guided testers

Purpose: find comprehension and setup failures quickly.

- Recruit agent builders and professionals who handle sensitive documents.
- Give each tester the same task script and no private coaching during the first attempt.
- Observe where they hesitate: key storage, MCP configuration, quote, privacy level,
  idempotency, result expiry, or receipt.
- Interview immediately after the task.

Exit gate: at least four of five complete a job; every blocker has an owner and fix or an
explicit deferral.

### Cohort 2: ten unaided testers

Purpose: test the Phase 1 gate from the procedural plan.

- Ten real users complete a job without manual help.
- At least three repeat within one week.
- Measure activation, success, latency, refunds, support contacts, and privacy comprehension.
- Compare MCP, HTTP, and Proton Free entry paths without forcing users into a channel.

Exit gate: ten unaided completions, three repeat users, zero duplicate charges, zero plaintext
analytics incidents, and no unresolved unknown-billing event.

### Cohort 3: paid-intent test

Purpose: learn whether credits can become revenue before building a marketplace.

- Offer a clearly labeled testnet or production-approved top-up path only after legal,
  accounting, refund, and support rules are ready.
- Measure top-up conversion, credits consumed per active account, repeat purchase intent,
  price objections, and support burden.
- Do not treat testnet payment as willingness to pay; ask for a separate priced commitment or
  run an approved real-money pilot.

Exit gate: repeat users consume beyond the welcome grant and can explain what they would pay
for, with measured cost per successful job.

## Tester task script

Use synthetic documents only. Never ask a tester to upload a real secret for validation.

1. Start from the public developer or pricing page.
2. Obtain a trial key or connect a Starknet wallet.
3. Configure an MCP client or use the HTTP examples.
4. Find the redaction tool by task.
5. Inspect price and privacy level.
6. Quote a synthetic document containing fake email, phone, and card-like data.
7. Run the job with an idempotency key.
8. Reopen the result and receipt.
9. Export evidence and confirm it contains no content or credentials.
10. Explain, in their own words, who saw plaintext and when the result expires.
11. Return within seven days for a second task of their choosing.

Record completion, elapsed time, interventions, errors, and verbatim confusion points. Do not
record the synthetic document in analytics.

## Interview prompts

- What job were you trying to finish?
- What would you have used if Ownerz did not exist?
- Which step felt risky or unclear?
- Did the quote change your decision?
- What did “sandbox” and “PQC-ready by layer” mean to you?
- Would you send this through MCP, HTTP, or Proton Mail? Why?
- What result would make you return next week?
- What would you pay for: tool execution, privacy boundary, receipts, wallet access, Proton
  delivery, or agent convenience?
- What would stop you from using real documents?
- Which missing tool would unlock a recurring workflow?

Avoid leading claims. Do not ask whether users want “anonymous quantum-safe AI”; test the
actual boundary and task.

## Instrumentation implementation checklist

1. Add a server-side analytics writer with an allowlisted event schema.
2. Generate opaque account/job references with a keyed HMAC; rotate the key under a written
   procedure.
3. Emit billing and job events from the same domain transitions that update the ledger, but do
   not hold a database transaction open during tool execution or external RPC calls.
4. Make event ingestion idempotent by `event_id`.
5. Reject unknown fields instead of storing arbitrary properties.
6. Add tests proving content, credentials, raw email, raw wallet address, and exact file size
   cannot enter analytics payloads.
7. Aggregate daily funnel, repeat, latency, failure, refund, and support metrics.
8. Keep raw analytics for a short, stated period; retain only aggregates after cohort review.
9. Provide account deletion that removes or irreversibly de-links analytics references.
10. Review dashboards weekly during tester cohorts and after every billing incident.

## Decision rules

- **Fix activation before adding tools** if fewer than half of guided testers complete a job.
- **Fix trust copy before distribution** if testers believe sandbox processing is end-to-end
  encrypted or fully post-quantum.
- **Pause paid expansion** after any duplicate charge, unknown-billing cluster, plaintext log,
  or receipt verification failure.
- **Do not build marketplace** until repeat tool usage and a payment loop pass their gates.
- **Do not build Ownerz Pass** until reputation, tiered access, anti-Sybil, licensing, or agent
  authority is an observed bottleneck.
- **Do not claim ERC-8257/x402** until registration, predicate, settlement, and receipts are
  live and verified.
- **Do not claim Proton automation** until a real Bridge or official API loop completes without
  manual import.
- **Do not claim STRK20 checkout** until checkout note reconciliation is proven without requesting a
  buyer viewing key.

## Weekly validation report

```markdown
# Ownerz validation week YYYY-MM-DD

## Cohort and channel
- Invited:
- Keys issued:
- First jobs:
- Repeat accounts:
- Support contacts / operator minutes:

## Funnel
- Landing -> trial/wallet:
- Key -> quote:
- Quote -> reserved:
- Reserved -> delivered:
- Delivered -> retrieved:
- Activated -> repeat within 7 days:

## Quality
- Median time to first job:
- Median / p95 job latency by tool:
- Refund rate:
- Unknown billing:
- Duplicate charges:
- Privacy comprehension:

## Economics
- Credits settled:
- Shadow revenue:
- Infrastructure/provider/payment cost:
- Support cost:
- Gross margin per delivered job:

## Evidence and decisions
- Strongest repeat-use signal:
- Largest blocker:
- Claims users misunderstood:
- Fix next:
- Explicitly defer:
```

## Product-page integration contract

The coordinator can mount the exported page functions without changing the core:

| Route | Function | Purpose |
| --- | --- | --- |
| `/status` | `statusPage(options)` | Readiness and live-health link |
| `/pricing` | `pricingPage(options)` | Test credits and catalog prices |
| `/developers` | `developersPage(options)` | MCP/HTTP quick start and discovery |
| `/support` | `supportPage(options)` | Safe diagnostics and recovery |
| `/terms` | `termsPage(options)` | Lab-preview terms |
| `/privacy` | `privacyPage(options)` | Data and PQC boundary |

Pass `origin`, `version`, `updatedAt`, optional `supportEmail`, and a real status snapshot.
Serve the original cosmic background at `/assets/ownerz_cosmic_background.png` or pass
`backgroundUrl`. The original logotype defaults to
`https://ownerz.pages.dev/images/ownerz_logotype.png`.
