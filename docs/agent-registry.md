# Ownerz agent registry and explorer

Status: live. Ownerz Butterfly is registered on Starknet Sepolia
as agent #209 (2026-12-21), with a reachable registration file, MCP
and A2A endpoints, and skills. Mainnet registration stays gated.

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

## Own agent (registered, Sepolia #209)

- Registry: IdentityRegistry `0x72eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631`
  (Starknet Sepolia), agentId 209, owner/agent wallet = the Ownerz
  Sepolia deployer lab account. Registration tx:
  `0x01fad074398c7dd138f637f116df4b1ad1c8cef998b9d636352a2568e93034ab`.
  On-chain `name` metadata set to "Ownerz Butterfly" via
  `set_metadata` tx
  `0x02c66d50cf1f8c5bd98d53c6e5c38e5f757268dc03c2d77d011ac3336fa563b3`
  (2026-12-21, v0.32.34).
- Registration file (token URI):
  `https://ownerz.naiamstudio.com/.well-known/agent-registration.json`
  declaring MCP (`/mcp`), A2A card, web and llms.txt services, skills
  (discover_agents, private_tools, private_channels, payment_links,
  private_agent), `x402Support: false`, and
  `io.ownerz.payment.mode: "both"` (credits bought publicly or
  privately via STRK20; strict private-only per payment link).
- A2A: card at `/.well-known/agent-card.json`, JSON-RPC
  `message/send` discovery at `POST /a2a` (public, read-only,
  bounded; answers with the live registry listing). Paid tools stay
  on MCP with quote-before-charge.
- Catalog/MCP tool `agent_discovery` (free, daily caps 60/account,
  1000/global): same engine as `/agents` and `/api/agents`;
  inputs network/page/agent_id.
- Not on 8004scan: it does not index Starknet registries today.
  Reputation stays off as a trust signal (Sybil-farmable).

## Later, gated

Mainnet registration, third-party agent listings and reputation
require holder/custody, gas budget after simulation, terms/support
and legal review before real value.
Reputation stays off as a trust signal while it is Sybil-farmable; if
enabled later it binds to signed-receipt hashes only.
