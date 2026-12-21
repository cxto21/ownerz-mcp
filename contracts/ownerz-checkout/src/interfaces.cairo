//! Shared interfaces and ABI types for the Ownerz checkout escrow and the
//! STRK20 privacy helper.
//!
//! No external Cairo dependency is taken on purpose: the ERC20 surface and
//! the STRK20 `OpenNoteDeposit` return type are declared locally so this
//! package builds with only the `starknet` core crate. The local
//! `OpenNoteDeposit` is ABI-compatible with `privacy::objects::OpenNoteDeposit`
//! from starkware-libs/starknet-privacy as long as the field order and types
//! stay `note_id: felt252, token: ContractAddress, amount: u128`: Cairo
//! serialization is positional, so a `Span<OpenNoteDeposit>` serializes as
//! `[len, note_id, token, amount, ...]` and an empty span serializes as `[0]`,
//! which is exactly what the privacy pool deserializes after `privacy_invoke`.
//! Re-verify this struct against the pinned pool release before any mainnet
//! deployment; if the pool ever changes the struct, this file must change too.

use starknet::ContractAddress;

/// Payment lifecycle states stored in the escrow, keyed by intent hash /
/// intent commitment. Transitions are one-way: NONE -> HELD -> RELEASED or
/// HELD -> REFUNDED. There is no path back to HELD, which is what makes
/// payment, release, and refund exactly-once per intent.
pub const STATUS_NONE: u8 = 0;
pub const STATUS_HELD: u8 = 1;
pub const STATUS_RELEASED: u8 = 2;
pub const STATUS_REFUNDED: u8 = 3;

/// STRK20 open-note deposit instruction returned by a helper's
/// `privacy_invoke`. Declared locally (see module docs for ABI compatibility).
/// This escrow helper returns an empty span: the funds stay in the escrow
/// instead of returning to the pool as an open note, which the STRK20 helper
/// pattern explicitly allows.
#[derive(Drop, Copy, Serde)]
pub struct OpenNoteDeposit {
    pub note_id: felt252,
    pub token: ContractAddress,
    pub amount: u128,
}

/// Read model for one escrowed payment.
#[derive(Drop, Copy, Serde)]
pub struct PaymentView {
    pub payer: ContractAddress,
    pub token: ContractAddress,
    pub amount: u256,
    pub expiry: u64,
    pub status: u8,
    pub is_private: bool,
}

/// Minimal snake_case ERC20 surface used by both contracts. Verify the
/// configured token exposes these selectors (Starknet USDC and STRK do);
/// legacy camelCase-only tokens are not supported.
#[starknet::interface]
pub trait IERC20<TContractState> {
    fn balance_of(self: @TContractState, account: ContractAddress) -> u256;
    fn allowance(self: @TContractState, owner: ContractAddress, spender: ContractAddress) -> u256;
    fn transfer(ref self: TContractState, recipient: ContractAddress, amount: u256) -> bool;
    fn transfer_from(
        ref self: TContractState, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn approve(ref self: TContractState, spender: ContractAddress, amount: u256) -> bool;
}

/// Ownerz checkout escrow.
///
/// Public path: the payer approves the escrow, then calls `pay` once per
/// `intent_hash`. Private path: the STRK20 helper (the only authorized
/// helper address) calls `pay_from_helper` with the intent commitment as the
/// key; the helper is recorded as payer of record because the real payer is
/// hidden inside the pool by design.
///
/// `release` is operator-only and pays the beneficiary chosen by the
/// operator after off-chain verification of the intent. `refund` is
/// permissionless after expiry and can only pay the recorded payer.
#[starknet::interface]
pub trait IOwnerzCheckout<TContractState> {
    fn pay(
        ref self: TContractState,
        intent_hash: felt252,
        token: ContractAddress,
        amount: u256,
        expiry: u64,
    );
    fn pay_from_helper(
        ref self: TContractState,
        intent_commitment: felt252,
        token: ContractAddress,
        amount: u256,
        expiry: u64,
    );
    fn release(ref self: TContractState, intent_hash: felt252, beneficiary: ContractAddress);
    fn refund(ref self: TContractState, intent_hash: felt252);
    fn get_payment(self: @TContractState, intent_hash: felt252) -> PaymentView;
    fn owner(self: @TContractState) -> ContractAddress;
    fn operator(self: @TContractState) -> ContractAddress;
    fn helper(self: @TContractState) -> ContractAddress;
    fn is_paused(self: @TContractState) -> bool;
    fn set_operator(ref self: TContractState, new_operator: ContractAddress);
    fn set_helper(ref self: TContractState, new_helper: ContractAddress);
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
}

/// STRK20 anonymizer/helper for Ownerz checkout.
///
/// The pool withdraws the input tokens to this contract and then calls
/// `privacy_invoke` in the same transaction (the withdraw -> invoke ->
/// return-span sandwich). The helper forwards the held tokens into the
/// checkout escrow under `intent_commitment` and returns one zero-amount
/// `OpenNoteDeposit` filling the open note the wallet paired with the
/// invoke (Ready rejects an invoke with no paired open note): nothing of
/// value returns to the pool, the escrow holds
/// the funds until the operator releases them or expiry refunds them.
///
/// `intent_commitment` is derived off-chain as
/// `poseidon(tag, secret)` (for example tag `'OWNERZ_INTENT_V1'`); the
/// secret never goes on-chain. The backend maps commitment -> intent and
/// the operator only releases after verifying that mapping off-chain.
#[starknet::interface]
pub trait IOwnerzStrk20Helper<TContractState> {
    fn privacy_invoke(
        ref self: TContractState,
        intent_commitment: felt252,
        token: ContractAddress,
        amount: u128,
        note_id: felt252,
    ) -> Span<OpenNoteDeposit>;
    fn owner(self: @TContractState) -> ContractAddress;
    fn pool(self: @TContractState) -> ContractAddress;
    fn checkout(self: @TContractState) -> ContractAddress;
    fn expiry_window_secs(self: @TContractState) -> u64;
    fn is_claimed(self: @TContractState, intent_commitment: felt252) -> bool;
    fn is_paused(self: @TContractState) -> bool;
    fn set_expiry_window(ref self: TContractState, window_secs: u64);
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
    fn rescue(
        ref self: TContractState, token: ContractAddress, amount: u256, recipient: ContractAddress,
    );
}

/// STRK20 gate anonymizer for token-gated private channels.
///
/// The pool withdraws exactly the threshold in STRK to this contract and
/// then calls `privacy_invoke` in the same transaction (the withdraw ->
/// invoke -> return-span sandwich). The anonymizer emits `GateCleared`
/// (keys `[selector, challenge]`, data
/// `[threshold_low, threshold_high, subject_pseudonym]`) and returns one
/// `OpenNoteDeposit` of the full amount filling the open note the wallet
/// paired with the invoke, so the threshold returns to a shielded note in
/// the same atomic transaction. Nothing is kept and no fee is taken here;
/// the pool fee is separate.
///
/// Owner, pool, and STRK token are pinned immutably at construction: there
/// are no setters and no ownership transfer. `challenge_felt` is derived
/// off-chain binding channel, member seat, threshold, and a nonce; the
/// contract never sees any of them. Clearance is bearer in this version:
/// `subject_pseudonym` in the event equals the challenge, borrowed capital
/// satisfies the gate, and the same capital can clear further challenges
/// sequentially. It reveals the threshold and timing, never the total
/// shielded balance, notes, or wallet.
#[starknet::interface]
pub trait IOwnerzGateAnonymizer<TContractState> {
    fn privacy_invoke(
        ref self: TContractState,
        challenge_felt: felt252,
        token: ContractAddress,
        amount: u128,
        note_id: felt252,
    ) -> Span<OpenNoteDeposit>;
    fn owner(self: @TContractState) -> ContractAddress;
    fn pool(self: @TContractState) -> ContractAddress;
    fn token(self: @TContractState) -> ContractAddress;
    fn is_claimed(self: @TContractState, challenge_felt: felt252) -> bool;
    fn is_paused(self: @TContractState) -> bool;
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
    fn rescue(
        ref self: TContractState, token: ContractAddress, amount: u256, recipient: ContractAddress,
    );
}
