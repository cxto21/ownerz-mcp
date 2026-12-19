use starknet::ContractAddress;

/// Domain tag mixed into every badge id so badge hashes can never collide
/// with Ownerz payment intent commitments ('OWNERZ_INTENT_V1').
pub const BADGE_TAG: felt252 = 'OWNERZ_BADGE_V1';

#[starknet::interface]
pub trait IOwnerzSoulboundBadge<TContractState> {
    /// Claim one badge for the caller. The badge definition is bound into
    /// `badge_id = poseidon(TAG, issuer, metadata_hash, max_claims, expiry,
    /// salt)`, so nobody can alter the terms: different terms are a
    /// different badge. One claim per wallet per badge, at most
    /// `max_claims` claims, only before `expiry` (claim window; a minted
    /// badge stays valid after the window unless revoked).
    fn claim(
        ref self: TContractState,
        issuer: ContractAddress,
        metadata_hash: felt252,
        max_claims: u64,
        expiry: u64,
        salt: felt252,
    ) -> u256;
    /// Issuer-only: revoke one token. The token stays in the wallet
    /// (soulbound) but `is_valid` / `has_badge` stop counting it.
    fn revoke(ref self: TContractState, token_id: u256);
    /// Issuer-only: revoke a whole badge definition. Blocks new claims and
    /// invalidates every token minted from it.
    fn revoke_badge(
        ref self: TContractState,
        metadata_hash: felt252,
        max_claims: u64,
        expiry: u64,
        salt: felt252,
    );
    fn badge_id_of(
        self: @TContractState,
        issuer: ContractAddress,
        metadata_hash: felt252,
        max_claims: u64,
        expiry: u64,
        salt: felt252,
    ) -> felt252;
    fn has_badge(self: @TContractState, account: ContractAddress, badge_id: felt252) -> bool;
    fn is_valid(self: @TContractState, token_id: u256) -> bool;
    fn badge_claims(self: @TContractState, badge_id: felt252) -> u64;
    fn token_badge(self: @TContractState, token_id: u256) -> felt252;
    fn token_issuer(self: @TContractState, token_id: u256) -> ContractAddress;
    // ERC721-style read surface (transfers and approvals always revert).
    fn name(self: @TContractState) -> ByteArray;
    fn symbol(self: @TContractState) -> ByteArray;
    fn balance_of(self: @TContractState, account: ContractAddress) -> u256;
    fn owner_of(self: @TContractState, token_id: u256) -> ContractAddress;
    fn total_supply(self: @TContractState) -> u256;
    fn transfer_from(
        ref self: TContractState, from: ContractAddress, to: ContractAddress, token_id: u256,
    );
    fn safe_transfer_from(
        ref self: TContractState,
        from: ContractAddress,
        to: ContractAddress,
        token_id: u256,
        data: Span<felt252>,
    );
    fn approve(ref self: TContractState, to: ContractAddress, token_id: u256);
    fn set_approval_for_all(ref self: TContractState, operator: ContractAddress, approved: bool);
}
