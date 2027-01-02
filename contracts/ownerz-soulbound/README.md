# Ownerz Soulbound Badge

Non-transferable ERC721-style badges — event attendance, credentials,
proof of participation — claimable from a link.
Sepolia and mainnet are in use. Mainnet supply was 0 on 2027-01-02.
Sepolia runs the previous badge version.
See `../../docs/deployment-truth.md` for the verified state.

## How it works

1. A creator defines a badge in Ownerz (web `/badges` or MCP
   `create_soulbound_badge`): name, event, image, max claims, claim expiry.
2. Ownerz returns a claim link `/claim/<id>` plus QR. No registration
   transaction and no minting key in the Worker: the badge terms
   (issuer, metadata hash, max claims, expiry, salt) are Poseidon-hashed
   into the on-chain `badge_id`, so terms cannot be altered after
   creation — tampered terms are simply a different badge.
3. Anyone with the link connects a wallet and calls
   `claim(issuer, metadata_hash, max_claims, expiry, salt)`, paying their
   own Sepolia gas. One claim per wallet per badge, capped by max claims,
   only inside the claim window. A minted badge stays valid after the
   window (attendance proof does not expire) unless revoked.
4. `transfer_from`, `safe_transfer_from`, `approve`, and
   `set_approval_for_all` always revert. There is no transfer path, not
   even issuer-forced; revocation is the only correction tool.
5. The issuer can `revoke(token_id)` or `revoke_badge(...)`. Revoked
   tokens stay in the wallet but `is_valid` / `has_badge` stop counting
   them. Ownership verification is an on-chain `has_badge(address,
   badge_id)` read, exposed at `POST /api/claim/<id>/verify` and MCP
   `verify_soulbound_badge`.

## Privacy, honestly

This is a **public** badge: the claim transaction and `BadgeClaimed`
event link the wallet to the badge/event on-chain permanently. A private
variant would need the STRK20 pool, where a shielded note is a private
bearer pass, not a strict soulbound credential (it can be transferred
privately or withdrawn elsewhere). That is a separate design; do not
market this contract as private or anonymous.

## Deployment (Sepolia, 2026-12-19)

- Contract: `0x0016ce002fe67fdc83f20409eb3524150f7264af8577c34d1db63c6ed7fa59b7`
- Class hash: `0x028deb7495134008570ba000a4da999620f892669d3a071700535ccde67dc01e`
- Declare tx: `0x01b42120121eb26d77b1c42b8267e79a7507d5d774d87bb138c7bc9aef15e1e9`
- Deploy tx: `0x07ffc3909a7d4942628a0a1069b8d0c9f426a020419b3a927ed609b65c341367`
- Deployer: the existing `ownerz-sepolia-deployer` lab account. The
  contract has no owner/operator role; the deployer has no special power
  over badges (each badge's issuer is bound into its badge_id).

Toolchain: scarb 2.22.0, snforge/sncast 0.65.0. Tests: `snforge test`
(12 tests). Worker config: `SOULBOUND_BADGE_CONTRACT_ADDRESS`; empty
disables badge creation.

## Version 2: signed issuer terms

`OwnerzSoulboundBadgeV2` in `src/badge_v2.cairo` uses signed
issuer terms. A claim requires a valid issuer signature. The
signature binds the chain and the contract.

Version 2 claim calldata adds `issuer_signature: Span<felt252>`. The
signature covers the SNIP-12 revision 1 terms hash:

- Domain: name `Ownerz Badge`, version `2`, chain id, revision `1`.
- Message type `OwnerzBadgeTerms`, fields in order: `tag`
  (`OWNERZ_BADGE_V2`), `contract`, `issuer`, `metadata_hash`,
  `max_claims`, `expiry`, `salt`.
- Outer hash: Poseidon of `StarkNet Message`, the domain hash, the
  issuer address, and the message hash.

The contract calls SRC6 `is_valid_signature(terms_hash, signature)` on
the issuer account and requires the result `VALID`. A signature for
another chain, contract, or terms set does not pass. A non-account
issuer does not pass. The version 2 badge id is Poseidon of the tag,
the chain id, the contract address, the issuer, the metadata hash, the
claim cap, the expiry, and the salt.

The issuer wallet signs the typed data at badge creation time in the
Worker flow. The claim link carries the signature. The signature is
public data. One claim per wallet, the claim cap, the expiry, and
issuer revoke keep the version 1 rules. `src/mock_account.cairo` is a
test-only SRC6 account. Do not deploy the mock in production.

Version 2 is not deployed by this change. Activation needs a deploy,
the database migration, and the version 2 contract address in the
Worker configuration for each network.

## SRC6 entrypoint name risk

The version 2 contract and the Worker call `is_valid_signature` on the
issuer account. The sign-in code in this repository calls
`isValidSignature` in camelCase instead. Account contracts do not all
expose the same name. The name is part of the entrypoint selector, so
the two names are two different entrypoints.

Check this risk before mainnet activation. Test on Sepolia with real
issuer accounts from Ready, Xverse, Argent, and Braavos, as available.
Make sure that each account exposes `is_valid_signature` and returns
`VALID` for a correct signature. If an account exposes only
`isValidSignature`, version 2 badge creation and claims revert for
that issuer. That case needs a fallback decision before activation.
Do not activate version 2 on mainnet until this check passes.
