# Contracts

Ownerz exposes MCP and HTTP over one core. HTTP errors use RFC 9457 Problem Details with `request_id`, `retryable`, and `billing_status`. OpenAPI 3.1 is served at `/api/openapi.json`; discovery metadata is served at `/.well-known/ownerz.json`.

Billing status is explicit: `not_charged`, `settled`, `refunded`, or `unknown`. Unknown is distinct from zero. Clients must not automatically retry an ambiguous paid request; reopen the job or export evidence first.

Receipts use `ownerz.receipt.v2` (signed payload binds `network` + `chain_id`); legacy `ownerz.receipt.v1` Sepolia receipts still verify. Evidence exports use `ownerz.evidence-export.v1` and exclude content and credentials.

Agent discovery also includes `/auth.md`, `/.well-known/agent-skills/index.json`, and ERC-8257-style per-tool manifests at `/.well-known/ai-tool/<slug>.json`. Manifests are pre-registration until `creatorAddress`, manifest hash commitment, access predicate, and onchain registration are approved and live.

Version 0.5.0 adds authenticated mail import, explicit approval/rejection, exactly-once execution, result drafts, key lifecycle, rate limits, kill switches, and account export/deletion safeguards.
