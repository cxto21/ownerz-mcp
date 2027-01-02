//! OwnerzSoulboundBadgeV2: non-transferable ERC721-style badges, e.g.
//! event attendance proof, claimable from a link.
//!
//! Version 2 uses signed issuer terms. A claim requires a valid
//! issuer signature. The signature covers the SNIP-12 terms hash.
//! The hash binds the domain tag, the chain id, this contract, the
//! issuer, and all terms. A signature for another chain, contract,
//! or terms set is not valid for this claim. The claim checks the
//! signature with SRC6 `is_valid_signature` on the issuer account.
//! The result must be the short string 'VALID'. A non-account
//! issuer cannot pass. The call to it reverts.
//!
//! Design notes (lessons from the ownerz-soulbound archive):
//! - Soulbound means transfer/approve entrypoints exist for ERC721
//!   compatibility but always revert. There is no transfer path at all,
//!   not even issuer-forced: revocation is the only correction tool.
//! - No registration transaction and no operator key: the badge terms
//!   (issuer, metadata hash, max claims, claim expiry, salt) are hashed
//!   into the badge id with Poseidon. The claim link carries the
//!   terms and the issuer signature. Different terms give a
//!   different badge id. The Worker never holds a minting key. The
//!   claimant pays their own gas.
//! - One claim per wallet per badge, enforced by a claimed map keyed by
//!   poseidon(badge_id, claimer).
//! - Privacy, honestly: this is a PUBLIC badge. The claim transaction and
//!   the BadgeClaimed event link the wallet to the badge/event forever.
//!   A private variant would need the STRK20 pool (a shielded note is a
//!   private bearer pass, not a strict soulbound credential) and is a
//!   separate design, not this contract.

#[starknet::contract]
pub mod OwnerzSoulboundBadgeV2 {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{
        ContractAddress, get_block_timestamp, get_caller_address, get_contract_address,
        get_tx_info,
    };
    use crate::interfaces::{
        BADGE_TAG_V2, IOwnerzSoulboundBadgeV2, ISRC6AccountDispatcher,
        ISRC6AccountDispatcherTrait,
    };

    /// SNIP-12 type hash of the StarknetDomain struct. The value is the
    /// Starknet keccak of the type string. The type string is:
    /// "StarknetDomain"("name":"shortstring","version":"shortstring",
    /// "chainId":"shortstring","revision":"shortstring")
    const DOMAIN_TYPE_HASH: felt252 =
        0x1ff2f602e42168014d405a94f75e8a93d640751d71d16311266e140d8b0a210;
    /// SNIP-12 type hash of the OwnerzBadgeTerms struct. The type string
    /// is: "OwnerzBadgeTerms"("tag":"shortstring","contract":"felt",
    /// "issuer":"felt","metadata_hash":"felt","max_claims":"felt",
    /// "expiry":"felt","salt":"felt")
    const TERMS_TYPE_HASH: felt252 =
        0x11997bf5260d54f1d769d77bc112d92623d3f368678b834133385b022f89613;
    /// Upper bound for the issuer signature length. The bound stops
    /// unbounded signature data in claim calldata.
    const MAX_SIGNATURE_FELTS: u32 = 64;

    #[storage]
    struct Storage {
        next_token_id: u256,
        owners: Map<u256, ContractAddress>,
        balances: Map<ContractAddress, u64>,
        token_badge: Map<u256, felt252>,
        token_issuer: Map<u256, ContractAddress>,
        token_revoked: Map<u256, bool>,
        badge_counts: Map<felt252, u64>,
        badge_revoked: Map<felt252, bool>,
        /// poseidon(badge_id, claimer) -> token_id (0 = not claimed).
        claimed: Map<felt252, u256>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        Transfer: Transfer,
        BadgeClaimed: BadgeClaimed,
        TokenRevoked: TokenRevoked,
        BadgeRevoked: BadgeRevoked,
    }

    /// ERC721 mint signal (from = zero address). No other Transfer is
    /// ever emitted because transfers revert.
    #[derive(Drop, starknet::Event)]
    pub struct Transfer {
        #[key]
        pub from: ContractAddress,
        #[key]
        pub to: ContractAddress,
        #[key]
        pub token_id: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BadgeClaimed {
        #[key]
        pub badge_id: felt252,
        #[key]
        pub claimer: ContractAddress,
        pub token_id: u256,
        pub issuer: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TokenRevoked {
        #[key]
        pub token_id: u256,
        #[key]
        pub badge_id: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct BadgeRevoked {
        #[key]
        pub badge_id: felt252,
        #[key]
        pub issuer: ContractAddress,
    }

    #[constructor]
    fn constructor(ref self: ContractState) {
        self.next_token_id.write(1);
    }

    /// Badge id for version 2. The hash binds the chain id and this
    /// contract address. The same terms on another chain or contract
    /// give a different badge id.
    fn compute_badge_id(
        issuer: ContractAddress, metadata_hash: felt252, max_claims: u64, expiry: u64,
        salt: felt252,
    ) -> felt252 {
        poseidon_hash_span(
            array![
                BADGE_TAG_V2, get_tx_info().unbox().chain_id, get_contract_address().into(),
                issuer.into(), metadata_hash, max_claims.into(), expiry.into(), salt,
            ]
                .span(),
        )
    }

    /// SNIP-12 revision 1 message hash of the badge terms. A wallet
    /// signs this hash with `signMessage` on the typed data. The domain
    /// is name 'Ownerz Badge', version '2', the chain id, revision '1'.
    /// The message fields are the tag, this contract, the issuer, the
    /// metadata hash, the claim cap, the expiry, and the salt. The
    /// outer hash also binds the issuer as the account address.
    fn compute_terms_hash(
        issuer: ContractAddress, metadata_hash: felt252, max_claims: u64, expiry: u64,
        salt: felt252,
    ) -> felt252 {
        let domain_hash = poseidon_hash_span(
            array![
                DOMAIN_TYPE_HASH, 'Ownerz Badge', '2', get_tx_info().unbox().chain_id, '1',
            ]
                .span(),
        );
        let message_hash = poseidon_hash_span(
            array![
                TERMS_TYPE_HASH, BADGE_TAG_V2, get_contract_address().into(), issuer.into(),
                metadata_hash, max_claims.into(), expiry.into(), salt,
            ]
                .span(),
        );
        poseidon_hash_span(
            array!['StarkNet Message', domain_hash, issuer.into(), message_hash].span(),
        )
    }

    /// Check the issuer signature with SRC6. The issuer must be an
    /// account contract. A bad signature and a non-account issuer both
    /// revert the claim.
    fn assert_issuer_signature(
        issuer: ContractAddress, metadata_hash: felt252, max_claims: u64, expiry: u64,
        salt: felt252, issuer_signature: Span<felt252>,
    ) {
        assert(
            issuer_signature.len() > 0 && issuer_signature.len() <= MAX_SIGNATURE_FELTS,
            'BADGE_ISSUER_SIGNATURE_INVALID',
        );
        let terms_hash = compute_terms_hash(issuer, metadata_hash, max_claims, expiry, salt);
        let account = ISRC6AccountDispatcher { contract_address: issuer };
        let result = account.is_valid_signature(terms_hash, issuer_signature);
        assert(result == 'VALID', 'BADGE_ISSUER_SIGNATURE_INVALID');
    }

    #[abi(embed_v0)]
    impl BadgeImpl of IOwnerzSoulboundBadgeV2<ContractState> {
        fn claim(
            ref self: ContractState,
            issuer: ContractAddress,
            metadata_hash: felt252,
            max_claims: u64,
            expiry: u64,
            salt: felt252,
            issuer_signature: Span<felt252>,
        ) -> u256 {
            let claimer = get_caller_address();
            // A zero issuer could never revoke (no caller is the zero
            // address), so such a badge would be uncorrectable forever.
            assert(issuer != 0.try_into().unwrap(), 'BADGE_ISSUER_ZERO');
            assert(max_claims > 0, 'BADGE_MAX_CLAIMS_ZERO');
            assert(get_block_timestamp() < expiry, 'BADGE_CLAIM_EXPIRED');
            // Proof of issuer consent comes before any state change.
            assert_issuer_signature(
                issuer, metadata_hash, max_claims, expiry, salt, issuer_signature,
            );
            let badge_id = compute_badge_id(issuer, metadata_hash, max_claims, expiry, salt);
            assert(!self.badge_revoked.read(badge_id), 'BADGE_REVOKED');
            let count = self.badge_counts.read(badge_id);
            assert(count < max_claims, 'BADGE_SOLD_OUT');
            let claim_key = poseidon_hash_span(array![badge_id, claimer.into()].span());
            assert(self.claimed.read(claim_key) == 0, 'BADGE_ALREADY_CLAIMED');

            let token_id = self.next_token_id.read();
            self.next_token_id.write(token_id + 1);
            self.owners.write(token_id, claimer);
            self.balances.write(claimer, self.balances.read(claimer) + 1);
            self.token_badge.write(token_id, badge_id);
            self.token_issuer.write(token_id, issuer);
            self.badge_counts.write(badge_id, count + 1);
            self.claimed.write(claim_key, token_id);

            let zero: ContractAddress = 0.try_into().unwrap();
            self.emit(Transfer { from: zero, to: claimer, token_id });
            self.emit(BadgeClaimed { badge_id, claimer, token_id, issuer });
            token_id
        }

        fn revoke(ref self: ContractState, token_id: u256) {
            assert(self.owners.read(token_id) != 0.try_into().unwrap(), 'TOKEN_NOT_FOUND');
            assert(get_caller_address() == self.token_issuer.read(token_id), 'ONLY_ISSUER');
            self.token_revoked.write(token_id, true);
            self.emit(TokenRevoked { token_id, badge_id: self.token_badge.read(token_id) });
        }

        fn revoke_badge(
            ref self: ContractState,
            metadata_hash: felt252,
            max_claims: u64,
            expiry: u64,
            salt: felt252,
        ) {
            // The issuer is the caller: the badge id is recomputed with the
            // caller as issuer, so only the real issuer can revoke their
            // badge. Anyone else revokes a badge id nobody can claim under
            // their own name, which is harmless.
            let issuer = get_caller_address();
            let badge_id = compute_badge_id(issuer, metadata_hash, max_claims, expiry, salt);
            self.badge_revoked.write(badge_id, true);
            self.emit(BadgeRevoked { badge_id, issuer });
        }

        fn badge_id_of(
            self: @ContractState,
            issuer: ContractAddress,
            metadata_hash: felt252,
            max_claims: u64,
            expiry: u64,
            salt: felt252,
        ) -> felt252 {
            compute_badge_id(issuer, metadata_hash, max_claims, expiry, salt)
        }

        fn issuer_terms_hash(
            self: @ContractState,
            issuer: ContractAddress,
            metadata_hash: felt252,
            max_claims: u64,
            expiry: u64,
            salt: felt252,
        ) -> felt252 {
            compute_terms_hash(issuer, metadata_hash, max_claims, expiry, salt)
        }

        fn has_badge(self: @ContractState, account: ContractAddress, badge_id: felt252) -> bool {
            if self.badge_revoked.read(badge_id) {
                return false;
            }
            let claim_key = poseidon_hash_span(array![badge_id, account.into()].span());
            let token_id = self.claimed.read(claim_key);
            token_id != 0 && !self.token_revoked.read(token_id)
        }

        fn is_valid(self: @ContractState, token_id: u256) -> bool {
            let zero: ContractAddress = 0.try_into().unwrap();
            self.owners.read(token_id) != zero
                && !self.token_revoked.read(token_id)
                && !self.badge_revoked.read(self.token_badge.read(token_id))
        }

        fn badge_claims(self: @ContractState, badge_id: felt252) -> u64 {
            self.badge_counts.read(badge_id)
        }

        fn token_badge(self: @ContractState, token_id: u256) -> felt252 {
            self.token_badge.read(token_id)
        }

        fn token_issuer(self: @ContractState, token_id: u256) -> ContractAddress {
            self.token_issuer.read(token_id)
        }

        fn name(self: @ContractState) -> ByteArray {
            "Ownerz Soulbound Badge V2"
        }

        fn symbol(self: @ContractState) -> ByteArray {
            "OWNERZ-BADGE"
        }

        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account).into()
        }

        fn owner_of(self: @ContractState, token_id: u256) -> ContractAddress {
            let owner = self.owners.read(token_id);
            assert(owner != 0.try_into().unwrap(), 'TOKEN_NOT_FOUND');
            owner
        }

        fn total_supply(self: @ContractState) -> u256 {
            self.next_token_id.read() - 1
        }

        fn transfer_from(
            ref self: ContractState, from: ContractAddress, to: ContractAddress, token_id: u256,
        ) {
            panic!("SOULBOUND: badge cannot be transferred");
        }

        fn safe_transfer_from(
            ref self: ContractState,
            from: ContractAddress,
            to: ContractAddress,
            token_id: u256,
            data: Span<felt252>,
        ) {
            panic!("SOULBOUND: badge cannot be transferred");
        }

        fn approve(ref self: ContractState, to: ContractAddress, token_id: u256) {
            panic!("SOULBOUND: badge cannot be approved");
        }

        fn set_approval_for_all(
            ref self: ContractState, operator: ContractAddress, approved: bool,
        ) {
            panic!("SOULBOUND: badge cannot be approved");
        }
    }
}
