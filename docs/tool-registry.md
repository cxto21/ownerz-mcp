# Tool registry / discovery (Starknet Cairo, ERC-8257 semantics)

Status: Ownerz tools registered on Starknet Sepolia in the Ownerz
Cairo tool registry. Mainnet registry deployment is deferred on
budget (see below); no mainnet registry address is claimed.

ERC-8257 (Agent Tool Registry) is an EVM draft
(https://eips.ethereum.org/EIPS/eip-8257). Research on 2026-12-22
found no pre-existing Starknet Cairo ERC-8257/tool registry, so
Ownerz built and deployed a minimal Cairo registry:
`contracts/ownerz-tool-registry/` (unaudited, no custody, no
payable/withdraw path).

## ERC-8257 to Cairo mapping and deviations

| ERC-8257 (EVM) | Ownerz Cairo registry | Deviation |
| --- | --- | --- |
| `creator: address`, immutable | `creator: ContractAddress` (felt252), immutable | Starknet address, not EVM; no EVM creator is claimed |
| `metadataURI: string`, 2,048-byte cap | `metadata_uri: ByteArray`, 2,048-byte cap | ByteArray serialization |
| `manifestHash: bytes32` keccak256 | `manifest_hash: u256` (low/high felts) | Full 256-bit hash; a felt252 cannot hold bytes32, so no truncation |
| manifest `endpoint` | `endpoint: ByteArray`, 2,048-byte cap | Stored onchain as a bounded hint; manifest remains source of truth |
| pricing in manifest | `pricing_mode: u8` (0 free, 1 prepaid credits, 2 x402, 3 custom) | Bounded hint only; manifest pricing wins, registry never charges |
| `accessPredicate: address`, zero = open | `access_predicate: ContractAddress`, zero = open | Starknet predicate address; registry never calls it |
| deregister = tombstone | `disable_tool` permanent tombstone, IDs never reused | Disabled tools cannot be updated or reactivated |
| permissionless register | permissionless `register_tool` / `register_tools_batch` (max 64) | Batch registration is an Ownerz extension for gas efficiency |
| events | `ToolRegistered` / `ToolUpdated` / `ToolDisabled` | Cairo events with tool_id/creator keys |
| no registry owner power over tools | owner can only pause registrations/updates and transfer ownership | Owner cannot edit/disable/seize creator tools; disable stays available while paused |

Security review notes: no external calls, no custody, no token
transfers, no reentrancy surface. Spam is bounded by gas and length
caps. A manifest hash does not prove an endpoint is honest; origin
binding and hash verification happen offchain in the explorer.
Pricing mode does not guarantee a price. The registry does not
verify tools.

## Deployments and budget guard

Sepolia (deployed and verified 2026-12-22):

- Registry: `0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683`
  https://sepolia.voyager.online/contract/0x075fb0f97793abcf96c5648286746ed0ac8bbe6fa6ec30e83ea288387b208683
- Class hash: `0x025416adcb810b7245ae08b0c77bfb10b2f38110250d730ac363387f1d2e7f74`
- Declare tx: `0x05ed391409f72dad636eb4dad8cd82f9323e92d4ae2b514bacad90b70d9e3c6a`
- Deploy tx: `0x064c25ac4715bb2a9320f194b0acec864a5413c1c98e0cc5413ccfc1aa47f7ad`
- Batch registration tx (33 tools):
  `0x05f6a15d8fcd44a9bb2d829c88795b986b2596c3c488549a89f5731862d150c5`
- `tool_discovery` manifest update tx:
  `0x0459919f761280b5c154b85a2e8da11ac06f7692a5cd2fc623a23d8d5487f305`
- Onchain reads verified: `tool_count = 33`, `get_tool(1)` returns
  the pdf-to-text manifest URI/endpoint/hash, `is_active(33) = true`.
- Creator (Sepolia): `0x0727b250db4d293befed1d6b495e562faa13a90f4f4311d017ebdaae15998148`
- Owner (Sepolia): `0x074b985112a5a3a67b1f0719c92650695fd29858117a40b5dbda831fddbe3cb0`

Mainnet: deferred. Dry-run estimates on 2026-12-22: declare
~11.2176 STRK, batch register 33 tools ~4.0417 STRK, total
~15.2593 STRK excluding deploy. Operator balance at estimate was
~6.3101 STRK, and the owner guard is to report before any mainnet
spend above 1 STRK. Mainnet deployment therefore needs explicit
budget approval and additional operator funding. Nothing was spent
on mainnet for this registry.

## Surfaces

- `/tools` (alias `/8257`): Starknet Cairo registry first. Ownerz
  tools by default with Sepolia registry Voyager/Starkscan links,
  deploy and registration tx links, and the mainnet budget status.
  External EVM tools stay behind the explicit
  "External · not verified" tab.
- `/api/tools` and `/api/tools?id=`: manifest URL, endpoint, price,
  manifest preview hash, full manifest hash, Starknet registry
  addresses/links and
  `registrationStatus: registered_starknet_sepolia_mainnet_deferred_budget`.
- Manifests: `/.well-known/ai-tool/<slug>.json`, stable manifest
  version `1.0.0` so Worker releases do not silently invalidate the
  onchain hash. The registration block declares Starknet creators,
  the Sepolia registry, `mainnet: null`, and the mapping/deviation
  text. The onchain commitment is keccak256 of the RFC 8785 JCS form
  of the full served manifest (preview hash included).
- Catalog/MCP tool `tool_discovery`: same engine, free with caps.

Access model, honestly: hosted tools are gated by Ownerz prepaid
credits (quote before charge), free tools by daily caps, local tools
run on the user's device. Access predicate is zero/open in the
registry; endpoints enforce access and payment. x402 settlement is
not live.

## External tools (not verified by Ownerz)

Third-party ERC-8257 EVM ToolRegistry
`0x265BB2DBFC0A8165C9A1941Eb1372F349baD2cf1` on Ethereum/Base is
indexed read-only behind the external tab, with Basescan/Etherscan
registry, creator and predicate links. External tools are not
STRK20, not payable on Ownerz, and cannot be paid with Ownerz
credits. Ownerz never invokes or proxies them and has not registered
in the EVM registry.

## SEO tool landings

Indexable pages at /free-tools and /<tool-intent> (for example
/convert-mp4-to-mp3), with sitemap.xml and robots.txt. Paid tools are
indexable to read; execution requires wallet sign-in and quoted
credits.
