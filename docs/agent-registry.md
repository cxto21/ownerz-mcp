# Ownerz agent registry and explorer

Status: preview, read-only. Short term: a simple explorer with our own
agents shown as preview profiles. Later: create and register agents
with skills/capabilities. Registration is gated on owner decisions.

## Live preview

- `/agents` (alias `/8004`): Starknet ERC-8004 IdentityRegistry
  explorer, Sepolia by default, mainnet read-only tab. Bounded
  pagination (12 per page, newest first), agent detail via `?id=`.
- `/api/agents?network=sepolia|mainnet&page=n`: same data as JSON.
- Reads only: `total_agents`, `token_uri`, `owner_of`,
  `get_agent_wallet`, `get_metadata` (name/description fallback) via
  public RPC with independent-provider fallback (publicnode,
  Starknet Foundation nodes, Starkscan, OnFinality), one batched
  fetch per chunk of reads instead of parallel per-agent bursts,
  5 min cache, and stale-cache serving when every provider fails. No registration, no signing, no payment on
  this surface.
- Registration files resolve from `data:` JSON, valid `ipfs://` CIDs
  (public gateway), and public http/https hosts with per-hop SSRF
  revalidation on redirects. Verified live 2026-12-21: most Sepolia
  entries are example.com placeholders (163/208), empty URIs (31), or
  fake ipfs names; mainnet hosts are plain http/IP and were
  unreachable. Each card states its exact file status instead of a
  generic "not readable".

## Payment modes

ERC-8004 defines identity, not payments. An agent declares how it gets
paid in its registration file extension:

```json
{ "io.ownerz.payment": { "mode": "private", "rail": "strk20", "network": "starknet-sepolia" } }
```

- `private`: strict STRK20 privacy pool only; public payment rejected
  by the agent endpoint (same `modeAllowed` rule as payment links).
- `both`: STRK20 private or public.
- `public`: public only.
- Absent: shown as "Payment not declared", never guessed. Private
  STRK20 is not x402 and is never labelled as such.

## Own agents (preview, not registered)

The explorer shows the Ownerz Private Tools profile exactly as it will
appear after registration: skills are the live catalog capabilities
(MCP tools, OCR, redact, clean metadata, channels, payment links,
private agent, translate), payment mode configurable per listing.

## Later, gated

Creating/registering an agent (identity NFT, registration file with
services + skills, agent wallet binding) requires, in order: holder
wallet and custody decision, chain choice, gas budget after
simulation, terms/support, and legal review before real value.
Reputation stays off as a trust signal while it is Sybil-farmable; if
enabled later it binds to signed-receipt hashes only.
