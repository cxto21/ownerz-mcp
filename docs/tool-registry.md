# Tool registry / discovery (Starknet Cairo, ERC-8257 semantics)

Status: Ownerz tools registered on Starknet mainnet and Sepolia in
the Ownerz Cairo tool registry (33 tools each).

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

Mainnet (deployed and verified 2026-12-22, funded and approved by
Ethan):

- Registry: `0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d`
  https://voyager.online/contract/0x074fea5914e720b1c58d1fdfdd3fea13b50e55cf7f7ac35453002a0346ec582d
- Class hash: `0x025416adcb810b7245ae08b0c77bfb10b2f38110250d730ac363387f1d2e7f74`
- Declare tx: `0x04a0d069160f8951952c8d00c49c7d13ca8dc763b61eefd9a3720a1b6a142f93`
- Deploy tx: `0x07e34f345f5620e257569866c2874e86f399702206511417df249eca793ada1`
- Batch registration tx (33 tools):
  `0x32362e4dc20f1c662f88f25a6c1ce59fb523b977dae0bf94bc5782f93a07d0`
- Onchain reads verified: `tool_count = 33`, `get_tool(1)` returns
  the pdf-to-text manifest URI/endpoint/hash, `is_active(33) = true`.
- Creator (mainnet): `0x00590615fdf3bdcb9ae318a70eb7833e0f98cb5bd73f075f012fe0ed797aba8d`
- Owner (mainnet): `0x05899825bd110a0a1ca7b64410b04d83209202fda54a406fbad0d9e115f1930a`
- Actual cost: declare 11.308676576559822 STRK + deploy
  0.04015084895656614 STRK + batch 4.072121773490009 STRK =
  15.420949199006397 STRK. Operator balance after:
  7.889190294349038 STRK.

## Surfaces

- `/tools` (alias `/8257`): Starknet Cairo registry first. Ownerz
  tools by default with mainnet and Sepolia registry Voyager/Starkscan
  links and deploy/registration tx links.
  External EVM tools stay behind the explicit
  "External · not verified" tab.
- `/api/tools` and `/api/tools?id=`: manifest URL, endpoint, price,
  manifest preview hash, full manifest hash, Starknet registry
  addresses/links and
  `registrationStatus: registered_starknet_mainnet_and_sepolia`.
- Manifests: `/.well-known/ai-tool/<slug>.json`, stable manifest
  version `1.0.0` so Worker releases do not silently invalidate the
  onchain hash. The registration block declares Starknet creators,
  the mainnet and Sepolia registries and the mapping/deviation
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

Indexable pages at /<tool-intent>; free tools are the home catalog filtered at /?filter=free#catalog (/free-tools redirects there) (for example
/convert-mp4-to-mp3), with sitemap.xml and robots.txt. Paid tools are
indexable to read; execution requires wallet sign-in and quoted
credits.
