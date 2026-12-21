# Tool registry / discovery (ERC-8257-equivalent)

Status: live discovery, not onchain registration.

ERC-8257 (Agent Tool Registry) is an EVM draft
(https://eips.ethereum.org/EIPS/eip-8257): a permissionless registry
committing a metadata URI, manifest hash and optional access
predicate per tool. Research on 2026-12-21 found no Starknet
ERC-8257 registry or Cairo equivalent; the reference registry is
EVM (Ethereum/Base). Ownerz therefore ships the honest equivalent
discovery layer on Starknet terms, ready to anchor if a Starknet
registry appears:

- `/tools` (alias `/8257`): searchable explorer over Ownerz tool
  manifests, filter by task keywords, family and free/paid. This is
  the default view: Ownerz tools only. External EVM tools are hidden
  behind the explicit "External · not verified" tab
  (`/tools?source=external`); a legacy `source=all` page link is
  normalized to Ownerz tools.
- `/api/tools?q=&family=&price=&page=&limit=` and `/api/tools?id=`:
  same data as JSON, with manifest URL, endpoint, price, access,
  privacy label and `registrationStatus: not_registered_onchain`.
- Catalog/MCP tool `tool_discovery` (free, daily caps 60/account,
  1000/global): same engine.
- Manifests stay at `/.well-known/ai-tool/<slug>.json`
  (ERC-8257-style, pre-registration, preview hash commits to the
  served JSON; not an onchain commitment).

Ownerz tools show "not registered onchain" because they are not:
registration is an EVM action (Base Sepolia testnet registry exists
at the same ToolRegistry address, verified 2026-12-21) gated on the
owner's immutable EVM creator wallet, image approval, and pricing
model. Exact path: docs/erc-8257-registration-plan.md.

Access model, honestly: no access-predicate contract. Hosted tools
are gated by Ownerz prepaid credits (quote before charge; credits
bought publicly or privately via STRK20 on Sepolia), free tools by
daily caps, local tools run on the user's device. x402 settlement
is not live. Mainnet registration, creator wallet/custody and legal
review stay gated on explicit approval; nothing was spent.

## External tools (not verified by Ownerz)

`/tools` also indexes third-party tools from the live ERC-8257 EVM
ToolRegistry `0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1` (same
CREATE2 address on Ethereum mainnet and Base), read via public RPC
(`toolCount`, `getToolConfig`) with bounded batching, a 300 newest-ID
scan cap per chain, and a 5-minute cache. Surfaces:
`/tools?source=external&chain=base|ethereum`,
`/api/tools?source=external&chain=base|ethereum` (plus `&id=` detail),
`/api/tools?source=all`, and `tool_discovery` with
`source=external|all` and `chain=base|ethereum`.

Every external entry carries `verifiedByOwnerz: false` /
`not_verified_by_ownerz`, with a prominent warning: external tools
are not STRK20 tools, are not payable on Ownerz, and cannot be paid
with Ownerz credits; any payment goes directly to the third party
under its own terms (typically x402 USDC on Base/Ethereum).
Listing is discovery only. Ownerz never invokes or proxies external
tools. Manifests are fetched only over public https with the agents
explorer SSRF gate (no private/local hosts, per-hop redirect
revalidation, 64 KB / 4 s caps, no credentials); the JCS keccak256
manifest hash is checked against the onchain commitment and origin
binding (manifest vs endpoint origin) is labeled. Query search matches
tool ID, creator, and manifest URI across scanned records; names and
descriptions load per page. Deregistered IDs revert onchain and are
absent. No mainnet spend: reads only.

## SEO tool landings

Indexable search-intent pages at /free-tools and /<tool-intent> (for example /convert-mp4-to-mp3), with sitemap.xml and robots.txt. Free local tools need no sign-in or payment; free hosted tools need wallet sign-in; paid tools are indexable to read but execution requires wallet sign-in and quoted credits.
