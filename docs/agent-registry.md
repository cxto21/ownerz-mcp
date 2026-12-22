# Ownerz agent registry and explorer

Status: live. Agents are registered onchain in the Starknet Cairo
ERC-8004 IdentityRegistry. Ownerz Butterfly is mainnet agent #8 and
Sepolia agent #209, with a reachable registration file, MCP and A2A
endpoints, and skills.

## Registries (verify on Voyager/Starkscan)

- Mainnet IdentityRegistry:
  `0x033653298d42aca87f9c004c834c6830a08e8f1c0bd694faaa1412ec8fe77595`
  https://voyager.online/contract/0x033653298d42aca87f9c004c834c6830a08e8f1c0bd694faaa1412ec8fe77595
- Sepolia IdentityRegistry:
  `0x0072eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631`
  https://sepolia.voyager.online/contract/0x0072eb37b0389e570bf8b158ce7f0e1e3489de85ba43ab3876a0594df7231631

## Live explorer

- `/agents` (alias `/8004`): Starknet Cairo ERC-8004 explorer.
  The registry panel foregrounds mainnet and Sepolia registry
  contracts with Voyager/Starkscan links; agent cards and detail
  pages link owner and agent wallet addresses to the same
  explorers. Bounded pagination (12 per page, newest first), detail
  via `?id=`.
- `/api/agents?network=sepolia|mainnet&page=n`: same data as JSON,
  including `registryExplorerLinks` and per-agent `explorerLinks`.
- Reads only: `total_agents`, `token_uri`, `owner_of`,
  `get_agent_wallet`, `get_metadata` via public RPC with provider
  fallback, batched reads, 5 min cache, stale-cache serving. No
  registration, signing, or payment on this surface.
- Registration files resolve from `data:` JSON, valid `ipfs://`
  CIDs, and public http/https hosts with per-hop SSRF revalidation.
  Each card states its exact file status.

## Payment modes

ERC-8004 defines identity, not payments. An agent declares how it
gets paid in its registration file extension
`io.ownerz.payment.mode`: `private` (strict STRK20), `both`
(STRK20 private or public), `public`, or absent (shown as
"Payment not declared", never guessed). Private STRK20 is not x402.

## Own agent: Ownerz Butterfly

- Mainnet #8: registry above, registration tx
  `0x04d7dde72ba1ac8ba753fdf2ffb24790eb78ed630165bfcc0df5692baaf38f16`
  https://voyager.online/tx/0x04d7dde72ba1ac8ba753fdf2ffb24790eb78ed630165bfcc0df5692baaf38f16
- Sepolia #209: registration tx
  `0x01fad074398c7dd138f637f116df4b1ad1c8cef998b9d636352a2568e93034ab`,
  name metadata tx
  `0x02c66d50cf1f8c5bd98d53c6e5c38e5f757268dc03c2d77d011ac3336fa563b3`
- Registration file:
  `https://ownerz.naiamstudio.com/.well-known/agent-registration.json`
  declaring both registrations with registry/tx explorer links,
  MCP (`/mcp`), A2A card, web and llms.txt services, skills,
  `x402Support: false`, and `io.ownerz.payment.mode: "both"` on
  Starknet mainnet and Sepolia.
- A2A: card at `/.well-known/agent-card.json`, JSON-RPC
  `message/send` discovery at `POST /a2a` (public, read-only,
  bounded). Paid tools stay on MCP with quote-before-charge.
- Catalog/MCP tool `agent_discovery` (free, daily caps).
- Not on 8004scan: it does not index Starknet registries today.
  Reputation stays off as a trust signal (Sybil-farmable).
