//! Shared interfaces and ABI types for the Ownerz marketplace escrow,
//! conditional trade escrow, and their STRK20 helpers.
//!
//! No external Cairo dependency is taken on purpose (house pattern, same
//! as `ownerz-checkout`): the ERC20 surface and the STRK20
//! `OpenNoteDeposit` return type are declared locally so this package
//! builds with only the `starknet` core crate. The local
//! `OpenNoteDeposit` is ABI-compatible with
//! `privacy::objects::OpenNoteDeposit` from starkware-libs/starknet-privacy
//! as long as the field order and types stay
//! `note_id: felt252, token: ContractAddress, amount: u128`: Cairo
//! serialization is positional, so a `Span<OpenNoteDeposit>` serializes as
//! `[len, note_id, token, amount, ...]`. Re-verify this struct against
//! the pinned pool release before any mainnet deployment.

use starknet::ContractAddress;

/// Marketplace order lifecycle states. Transitions are one-way:
/// NONE -> HELD -> RELEASED | REFUNDED, or HELD -> DISPUTED ->
/// RESOLVED | REFUNDED. Terminal: RELEASED, REFUNDED, RESOLVED.
pub const STATUS_NONE: u8 = 0;
pub const STATUS_HELD: u8 = 1;
pub const STATUS_RELEASED: u8 = 2;
pub const STATUS_REFUNDED: u8 = 3;
pub const STATUS_DISPUTED: u8 = 4;
pub const STATUS_RESOLVED: u8 = 5;

/// Trade lifecycle states. NONE -> OPEN -> SETTLED | REFUNDED |
/// CANCELLED. Terminal: SETTLED, REFUNDED, CANCELLED.
pub const TRADE_NONE: u8 = 0;
pub const TRADE_OPEN: u8 = 1;
pub const TRADE_SETTLED: u8 = 2;
pub const TRADE_REFUNDED: u8 = 3;
pub const TRADE_CANCELLED: u8 = 4;

/// Portion funding modes.
pub const MODE_PUBLIC: u8 = 0;
pub const MODE_PRIVATE: u8 = 1;

/// Commitment domain tags (short-string felts). The backend must use
/// exactly these felts; a different tag derives a different commitment
/// and the payment simply never matches a quote/order.
///
/// Marketplace order commitment:
///   poseidon(['OWNERZ_MARKET_V1', secret, seller, token, amount,
///             policy_id])
/// Marketplace private-buyer confirmation hash (stored at payment time,
/// preimage revealed only to confirm or dispute):
///   poseidon(['OWNERZ_MARKET_CONFIRM_V1', secret])
/// Trade portion commitment:
///   poseidon(['OWNERZ_TRADE_V1', secret, trade_id, portion_index,
///             token, amount])
/// Trade id / terms hash field sequences are documented in
/// `trade_escrow.cairo` and README.md.
pub const OWNERZ_MARKET_V1_TAG: felt252 = 'OWNERZ_MARKET_V1';
pub const OWNERZ_MARKET_CONFIRM_V1_TAG: felt252 = 'OWNERZ_MARKET_CONFIRM_V1';
pub const OWNERZ_TRADE_V1_TAG: felt252 = 'OWNERZ_TRADE_V1';
pub const OWNERZ_TRADE_ID_V1_TAG: felt252 = 'OWNERZ_TRADE_ID_V1';
pub const OWNERZ_TRADE_TERMS_V1_TAG: felt252 = 'OWNERZ_TRADE_TERMS_V1';

/// STRK20 open-note deposit instruction returned by a helper's
/// `privacy_invoke` (see module docs for ABI compatibility). Both
/// helpers return exactly one 1-atomic-unit deposit filling the open
/// note the wallet paired with the invoke; the pool rejects
/// zero-amount open-note deposits.
#[derive(Drop, Copy, Serde)]
pub struct OpenNoteDeposit {
    pub note_id: felt252,
    pub token: ContractAddress,
    pub amount: u128,
}

/// Minimal snake_case ERC20 surface. Verify the configured token
/// exposes these selectors (Starknet USDC and STRK do); legacy
/// camelCase-only tokens are not supported. Tokens are allowlisted in
/// both escrows: fee-on-transfer, rebasing, or callback tokens break
/// exact-amount accounting and must be impossible to select.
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

/// Read model for one marketplace fee/dispute policy. Policies are
/// registered by the owner; a payment snapshots the policy terms, so a
/// payer can never pick their own fee rate and later policy edits only
/// affect future payments.
#[derive(Drop, Copy, Serde)]
pub struct PolicyView {
    pub fee_bps: u16,
    pub dispute_window_secs: u64,
    pub max_amount: u256,
    pub active: bool,
}

/// Read model for one marketplace order.
#[derive(Drop, Copy, Serde)]
pub struct OrderView {
    pub payer: ContractAddress,
    pub seller: ContractAddress,
    pub fee_recipient: ContractAddress,
    pub token: ContractAddress,
    pub amount: u256,
    pub fee_bps: u16,
    pub policy_id: u64,
    pub dispute_deadline: u64,
    pub expiry: u64,
    pub status: u8,
    pub is_private: bool,
    pub release_authorized: bool,
    pub buyer_confirmed: bool,
    pub dispute_opened_at: u64,
    pub evidence_hash: felt252,
}

/// Ownerz marketplace escrow: policy-bound atomic split with a
/// contract-enforced dispute window.
///
/// Trust model, stated plainly: the arbiter (Ownerz operator key,
/// separate from owner, never in the Worker) decides WHICH pre-bound
/// outcome happens — full split, full refund, or a partial split
/// between the same buyer/seller/fee-recipient bound at payment time.
/// The arbiter cannot redirect funds to any third party, change the
/// fee rate, or take more than the bound fee. Release inside the
/// dispute window additionally requires buyer confirmation, so the
/// window is enforced by the contract, not by support policy. If the
/// arbiter never resolves a dispute, anyone can execute a full buyer
/// refund after the 14-day arbiter SLA. There is no admin withdraw.
#[starknet::interface]
pub trait IOwnerzMarketplaceEscrow<TContractState> {
    fn pay(
        ref self: TContractState,
        order_hash: felt252,
        policy_id: u64,
        seller: ContractAddress,
        token: ContractAddress,
        amount: u256,
        expiry: u64,
    );
    /// Only the authorized STRK20 helper. The helper is payer of record
    /// (the real buyer is hidden inside the pool); `confirm_hash` is
    /// `poseidon('OWNERZ_MARKET_CONFIRM_V1', secret)` and lets the
    /// buyer session confirm or dispute by revealing the single-use
    /// secret. Knowledge of the secret proves "buyer session or
    /// backend" (the backend generated it), never buyer alone, and it
    /// is not an authorization credential for anything else.
    fn pay_from_helper(
        ref self: TContractState,
        order_commitment: felt252,
        policy_id: u64,
        seller: ContractAddress,
        token: ContractAddress,
        amount: u256,
        expiry: u64,
        confirm_hash: felt252,
    );
    /// Public orders: payer confirms delivery, waiving the remaining
    /// dispute window for release authorization.
    fn confirm_delivery(ref self: TContractState, order_hash: felt252);
    /// Private orders: confirm by revealing the commitment secret.
    fn confirm_with_secret(ref self: TContractState, order_hash: felt252, secret: felt252);
    /// Arbiter authorizes release. Requires buyer confirmation OR the
    /// dispute deadline to have passed.
    fn authorize_release(ref self: TContractState, order_hash: felt252);
    /// Anyone executes the authorized split to the bound seller and
    /// fee recipient, exactly once, atomically.
    fn execute_split(ref self: TContractState, order_hash: felt252);
    /// Payer or arbiter opens a dispute inside the dispute window.
    /// Freezes release and clears any authorization. Only an evidence
    /// hash goes on-chain, never evidence content.
    fn open_dispute(ref self: TContractState, order_hash: felt252, evidence_hash: felt252);
    /// Private orders: open a dispute by revealing the secret.
    fn open_dispute_with_secret(
        ref self: TContractState, order_hash: felt252, secret: felt252, evidence_hash: felt252,
    );
    /// Arbiter resolves a dispute immediately: `buyer_bps` of the gross
    /// amount refunds to the buyer; the policy fee is charged only on
    /// the part the seller actually keeps.
    fn resolve_dispute(ref self: TContractState, order_hash: felt252, buyer_bps: u16);
    /// Anyone: full buyer refund when the arbiter missed the 14-day
    /// dispute-resolution SLA.
    fn execute_default_refund(ref self: TContractState, order_hash: felt252);
    /// Anyone: full refund to the recorded payer at/after expiry for a
    /// non-disputed order, even if release was authorized.
    fn refund(ref self: TContractState, order_hash: felt252);
    fn get_order(self: @TContractState, order_hash: felt252) -> OrderView;
    fn get_policy(self: @TContractState, policy_id: u64) -> PolicyView;
    /// Pure preview: (seller_amount, fee_amount); rounding dust goes to
    /// the seller, the fee never rounds up.
    fn quote_split(self: @TContractState, amount: u256, fee_bps: u16) -> (u256, u256);
    fn owner(self: @TContractState) -> ContractAddress;
    fn arbiter(self: @TContractState) -> ContractAddress;
    fn helper(self: @TContractState) -> ContractAddress;
    fn fee_recipient(self: @TContractState) -> ContractAddress;
    fn is_paused(self: @TContractState) -> bool;
    fn is_token_allowed(self: @TContractState, token: ContractAddress) -> bool;
    fn set_policy(
        ref self: TContractState,
        policy_id: u64,
        fee_bps: u16,
        dispute_window_secs: u64,
        max_amount: u256,
        active: bool,
    );
    fn set_token_allowed(ref self: TContractState, token: ContractAddress, allowed: bool);
    fn set_arbiter(ref self: TContractState, new_arbiter: ContractAddress);
    fn set_helper(ref self: TContractState, new_helper: ContractAddress);
    fn set_fee_recipient(ref self: TContractState, new_fee_recipient: ContractAddress);
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
}

/// STRK20 helper for the marketplace escrow. Invoke calldata order is
/// `[secret, seller, token, amount, policy_id, openNoteId]` (six felts,
/// wallet open-note placeholder last). The helper derives the order
/// commitment on-chain, so a payment under an order's commitment can
/// only escrow the exact amount of the exact token to the exact seller
/// under the exact policy. Privacy honesty: token, amount, seller,
/// policy, and timing are public at the pool -> helper -> escrow edge;
/// only the payer identity inside the pool is hidden. Never claim an
/// "anonymous purchase".
#[starknet::interface]
pub trait IOwnerzMarketplaceHelper<TContractState> {
    fn privacy_invoke(
        ref self: TContractState,
        secret: felt252,
        seller: ContractAddress,
        token: ContractAddress,
        amount: u128,
        policy_id: u64,
        note_id: felt252,
    ) -> Span<OpenNoteDeposit>;
    fn derive_commitment(
        self: @TContractState,
        secret: felt252,
        seller: ContractAddress,
        token: ContractAddress,
        amount: u128,
        policy_id: u64,
    ) -> felt252;
    fn derive_confirm_hash(self: @TContractState, secret: felt252) -> felt252;
    fn market_tag(self: @TContractState) -> felt252;
    fn owner(self: @TContractState) -> ContractAddress;
    fn pool(self: @TContractState) -> ContractAddress;
    fn escrow(self: @TContractState) -> ContractAddress;
    fn expiry_window_secs(self: @TContractState) -> u64;
    fn is_claimed(self: @TContractState, order_commitment: felt252) -> bool;
    fn is_paused(self: @TContractState) -> bool;
    fn set_expiry_window(ref self: TContractState, window_secs: u64);
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
    fn rescue(
        ref self: TContractState, token: ContractAddress, amount: u256, recipient: ContractAddress,
    );
}

/// One trade portion as supplied to `create_trade`. Bounds mirror the
/// live trade room: 1-5 signers per side, 1-10 portions per side.
#[derive(Drop, Copy, Serde)]
pub struct PortionInput {
    pub side: u8, // 0 = a, 1 = b
    pub signer: ContractAddress,
    pub token: ContractAddress,
    pub amount: u256,
    pub mode: u8, // 0 public, 1 private (STRK20)
    pub recipient: ContractAddress,
}

/// Read model for one trade.
#[derive(Drop, Copy, Serde)]
pub struct TradeView {
    pub creator: ContractAddress,
    pub expiry: u64,
    pub status: u8,
    pub signer_count_a: u8,
    pub signer_count_b: u8,
    pub threshold_a: u8,
    pub threshold_b: u8,
    pub portion_count: u8,
    pub locked_count: u8,
    pub confirm_count_a: u8,
    pub confirm_count_b: u8,
    pub cancel_count: u8,
    pub terms_hash: felt252,
}

/// Read model for one trade portion. `depositor` is zero until locked
/// and is the trade helper for private portions (refunds return there).
#[derive(Drop, Copy, Serde)]
pub struct PortionView {
    pub side: u8,
    pub signer: ContractAddress,
    pub token: ContractAddress,
    pub amount: u256,
    pub mode: u8,
    pub recipient: ContractAddress,
    pub depositor: ContractAddress,
    pub locked: bool,
}

/// Ownerz trade escrow: conditional atomic swap with no operator
/// discretion. The owner can pause new trades/locks, manage the token
/// allowlist/caps, and set the helper — and nothing else. There is no
/// rescue, no admin withdraw, and no release function callable by
/// Ownerz. Outcomes are exactly two: atomic settle of every portion to
/// its bound recipient, or refund of every locked portion to its
/// depositor. Confirmations are only accepted once every portion is
/// locked, so nobody confirms over unlocked funds.
#[starknet::interface]
pub trait IOwnerzTradeEscrow<TContractState> {
    /// Creator must be in `signers_a`. Returns the contract-derived
    /// `trade_id` (poseidon over creator, nonce, and canonical terms);
    /// reusing a nonce with identical terms reverts.
    fn create_trade(
        ref self: TContractState,
        nonce: felt252,
        expiry: u64,
        signers_a: Span<ContractAddress>,
        signers_b: Span<ContractAddress>,
        threshold_a: u8,
        threshold_b: u8,
        portions: Span<PortionInput>,
    ) -> felt252;
    /// Public portion: the portion signer locks their own funds.
    fn lock_portion(ref self: TContractState, trade_id: felt252, portion_index: u8);
    /// Private portion: only the authorized STRK20 helper, after the
    /// pool withdrew shielded funds to it. Token/amount/recipient are
    /// read from the stored portion, never from calldata.
    fn lock_from_helper(
        ref self: TContractState, trade_id: felt252, portion_index: u8, commitment: felt252,
    );
    /// Round-2 confirmation by a signer, only over fully locked funds,
    /// once per signer, before expiry.
    fn confirm(ref self: TContractState, trade_id: felt252);
    /// Anyone settles once both side thresholds are met, up to 24h
    /// after expiry (settle grace). All portions pay out in one
    /// transaction or none do.
    fn settle(ref self: TContractState, trade_id: felt252);
    /// Anyone refunds every locked portion to its depositor: at/after
    /// expiry when thresholds are unmet, after the settle grace
    /// regardless, or immediately on unanimous cancel.
    fn refund(ref self: TContractState, trade_id: felt252);
    /// Signer requests cancellation; unanimous cancel unlocks an
    /// immediate refund. Thresholds do not apply to cancelling.
    fn request_cancel(ref self: TContractState, trade_id: felt252);
    /// Creator cancels a trade nobody has funded yet.
    fn cancel_unfunded(ref self: TContractState, trade_id: felt252);
    fn get_trade(self: @TContractState, trade_id: felt252) -> TradeView;
    fn get_portion(self: @TContractState, trade_id: felt252, portion_index: u8) -> PortionView;
    /// 0 = not a signer, 1 = side a, 2 = side b.
    fn signer_side(self: @TContractState, trade_id: felt252, signer: ContractAddress) -> u8;
    fn has_confirmed(self: @TContractState, trade_id: felt252, signer: ContractAddress) -> bool;
    fn owner(self: @TContractState) -> ContractAddress;
    fn helper(self: @TContractState) -> ContractAddress;
    fn pool(self: @TContractState) -> ContractAddress;
    fn is_paused(self: @TContractState) -> bool;
    /// Per-portion cap in atomic units; 0 means the token is not
    /// allowed. This doubles as the token allowlist.
    fn token_max_amount(self: @TContractState, token: ContractAddress) -> u256;
    fn set_token_max_amount(ref self: TContractState, token: ContractAddress, max_amount: u256);
    fn set_helper(ref self: TContractState, new_helper: ContractAddress);
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
}

/// STRK20 helper for private trade portions. Invoke calldata order is
/// `[secret, trade_id, portion_index, token, amount, openNoteId]` (six
/// felts). Private mode hides WHO funded a portion; token, amount,
/// recipient, timing, and the settle/refund transfers are public, and
/// the counterparty necessarily sees amounts. Claim only "payer hidden
/// on funding", never "private trade".
#[starknet::interface]
pub trait IOwnerzTradeHelper<TContractState> {
    fn privacy_invoke(
        ref self: TContractState,
        secret: felt252,
        trade_id: felt252,
        portion_index: u8,
        token: ContractAddress,
        amount: u128,
        note_id: felt252,
    ) -> Span<OpenNoteDeposit>;
    fn derive_commitment(
        self: @TContractState,
        secret: felt252,
        trade_id: felt252,
        portion_index: u8,
        token: ContractAddress,
        amount: u128,
    ) -> felt252;
    fn trade_tag(self: @TContractState) -> felt252;
    fn owner(self: @TContractState) -> ContractAddress;
    fn pool(self: @TContractState) -> ContractAddress;
    fn escrow(self: @TContractState) -> ContractAddress;
    fn is_claimed(self: @TContractState, commitment: felt252) -> bool;
    fn is_paused(self: @TContractState) -> bool;
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
    fn rescue(
        ref self: TContractState, token: ContractAddress, amount: u256, recipient: ContractAddress,
    );
}
