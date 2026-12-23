//! snforge tests for OwnerzMarketplaceEscrow: policy split, dispute
//! freeze/resolve, arbiter SLA, expiry refund, validation matrix,
//! snapshots, and adversarial tokens. Rehearsal only.

use ownerz_marketplace_trade::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzMarketplaceEscrowDispatcher,
    IOwnerzMarketplaceEscrowDispatcherTrait, STATUS_DISPUTED, STATUS_HELD, STATUS_NONE,
    STATUS_REFUNDED, STATUS_RELEASED, STATUS_RESOLVED,
};
use ownerz_marketplace_trade::mocks::{
    IBlacklistMockDispatcher, IBlacklistMockDispatcherTrait, IReentrantMockDispatcher,
    IReentrantMockDispatcherTrait,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = NOW + 1_209_600; // 14 days
const FILE_DEADLINE: u64 = NOW + 172_800; // 48h
const CAP: u256 = 1_000_000_000_000;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

fn as_caller(contract: ContractAddress, who: felt252) {
    cheat_caller_address(contract, addr(who), CheatSpan::TargetCalls(1));
}

/// Token + escrow, policies 1 (file 210bps/48h), 2 (tool 2000/7d),
/// 3 (founding 1500/7d), token allowlisted, buyer funded.
fn setup() -> (ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![addr('buyer').into(), 1_000_000_000_000, 0]);
    let escrow = deploy(
        "OwnerzMarketplaceEscrow",
        array![addr('owner').into(), addr('arbiter').into(), addr('fees').into()],
    );
    let d = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow };
    as_caller(escrow, 'owner');
    d.set_token_allowed(token, true);
    as_caller(escrow, 'owner');
    d.set_policy(1, 210, 172_800, CAP, true);
    as_caller(escrow, 'owner');
    d.set_policy(2, 2000, 604_800, CAP, true);
    as_caller(escrow, 'owner');
    d.set_policy(3, 1500, 604_800, CAP, true);
    (token, escrow)
}

fn pay_order(
    token: ContractAddress, escrow: ContractAddress, hash: felt252, policy: u64, amount: u256,
) {
    as_caller(token, 'buyer');
    IERC20Dispatcher { contract_address: token }.approve(escrow, amount);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .pay(hash, policy, addr('seller'), token, amount, EXPIRY);
}

fn balance(token: ContractAddress, who: felt252) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(addr(who))
}

fn confirm_and_authorize(escrow: ContractAddress, hash: felt252) {
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.confirm_delivery(hash);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.authorize_release(hash);
}

#[test]
fn test_file_policy_split_97_9_2_1_exact() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 100_000_000); // 100 USDC
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_HELD, 'not held');
    assert(order.fee_bps == 210, 'fee snapshot');
    assert(order.dispute_deadline == FILE_DEADLINE, 'deadline');
    assert(order.fee_recipient == addr('fees'), 'fee recipient snapshot');
    confirm_and_authorize(escrow, 'order1');
    // Stranger executes; only bound parties are paid.
    as_caller(escrow, 'keeper');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('order1');
    assert(balance(token, 'seller') == 97_900_000, 'seller 97.9');
    assert(balance(token, 'fees') == 2_100_000, 'fee 2.1');
    assert(balance(token, 'keeper') == 0, 'keeper gets nothing');
    assert(IERC20Dispatcher { contract_address: token }.balance_of(escrow) == 0, 'drained');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_RELEASED, 'not released');
}

#[test]
fn test_tool_policy_80_20_and_founding_85_15() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'tool1', 2, 100_000_000);
    confirm_and_authorize(escrow, 'tool1');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('tool1');
    assert(balance(token, 'seller') == 80_000_000, 'creator 80');
    assert(balance(token, 'fees') == 20_000_000, 'ownerz 20');
    pay_order(token, escrow, 'tool2', 3, 100_000_000);
    confirm_and_authorize(escrow, 'tool2');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('tool2');
    assert(balance(token, 'seller') == 80_000_000 + 85_000_000, 'founding 85');
    assert(balance(token, 'fees') == 20_000_000 + 15_000_000, 'founding fee 15');
}

#[test]
fn test_rounding_dust_to_seller() {
    let (_, escrow) = setup();
    let d = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow };
    let (seller, fee) = d.quote_split(1, 210);
    assert(seller == 1 && fee == 0, 'amount 1');
    let (seller, fee) = d.quote_split(3, 2000);
    assert(seller == 3 && fee == 0, 'amount 3');
    let (seller, fee) = d.quote_split(999, 210);
    assert(seller == 979 && fee == 20, 'amount 999 file');
    let (seller, fee) = d.quote_split(999, 2000);
    assert(seller == 800 && fee == 199, 'amount 999 tool');
}

#[test]
#[fuzzer]
fn test_quote_split_fuzz(amount: u64, fee_bps: u16) {
    if fee_bps > 10000 {
        return;
    }
    let (_, escrow) = setup();
    let amount: u256 = amount.into();
    let (seller, fee) = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .quote_split(amount, fee_bps);
    assert(seller + fee == amount, 'sum invariant');
    assert(fee <= amount, 'fee bounded');
    assert(fee == amount * fee_bps.into() / 10000, 'fee floors');
}

#[test]
#[should_panic(expected: 'dispute window open')]
fn test_authorize_inside_window_without_confirm_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.authorize_release('order1');
}

#[test]
fn test_authorize_after_window_without_confirm() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    start_cheat_block_timestamp_global(FILE_DEADLINE + 1);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.authorize_release('order1');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('order1');
    assert(balance(token, 'seller') == 97_900_000, 'seller paid after window');
}

#[test]
#[should_panic(expected: 'not authorized')]
fn test_execute_before_authorize_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('order1');
}

#[test]
#[should_panic(expected: 'not held')]
fn test_double_execute_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    confirm_and_authorize(escrow, 'order1');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('order1');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('order1');
}

#[test]
fn test_dispute_freezes_and_clears_authorization() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    confirm_and_authorize(escrow, 'order1');
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .open_dispute('order1', 'evidence1');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_DISPUTED, 'not disputed');
    assert(!order.release_authorized, 'authorization not cleared');
    assert(order.evidence_hash == 'evidence1', 'evidence hash');
    assert(order.dispute_opened_at == NOW, 'opened at');
    // Execute now reverts (caught via syscall so the test continues).
    let result = starknet::syscalls::call_contract_syscall(
        escrow, selector!("execute_split"), array!['order1'].span(),
    );
    assert(result.is_err(), 'execute must fail while dispute');
    assert(balance(token, 'seller') == 0, 'seller unpaid while frozen');
}

#[test]
#[should_panic(expected: 'only payer/arbiter')]
fn test_dispute_by_stranger_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    as_caller(escrow, 'stranger');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .open_dispute('order1', 'evidence1');
}

#[test]
#[should_panic(expected: 'dispute window closed')]
fn test_dispute_after_deadline_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    start_cheat_block_timestamp_global(FILE_DEADLINE + 1);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .open_dispute('order1', 'evidence1');
}

#[test]
fn test_arbiter_can_open_dispute_for_private_report() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .open_dispute('order1', 'evidence1');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_DISPUTED, 'arbiter dispute');
}

fn disputed_order(token: ContractAddress, escrow: ContractAddress, hash: felt252, amount: u256) {
    pay_order(token, escrow, hash, 1, amount);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.open_dispute(hash, 'ev');
}

#[test]
fn test_resolve_half_exact_math_fee_on_kept_part() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 100_000_000);
    let buyer_before = balance(token, 'buyer');
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.resolve_dispute('order1', 5000);
    // Buyer 50, gross seller 50, fee 2.1% of 50 = 1.05, seller 48.95.
    assert(balance(token, 'buyer') == buyer_before + 50_000_000, 'buyer half');
    assert(balance(token, 'seller') == 48_950_000, 'seller kept minus fee');
    assert(balance(token, 'fees') == 1_050_000, 'fee on kept part only');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_RESOLVED, 'not resolved');
}

#[test]
fn test_resolve_zero_and_full_buyer_bps() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 100_000_000);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.resolve_dispute('order1', 0);
    assert(balance(token, 'seller') == 97_900_000, 'zero buyer bps = full split');
    assert(balance(token, 'fees') == 2_100_000, 'full fee');
    disputed_order(token, escrow, 'order2', 100_000_000);
    let buyer_before = balance(token, 'buyer');
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .resolve_dispute('order2', 10000);
    assert(balance(token, 'buyer') == buyer_before + 100_000_000, 'full refund');
    assert(balance(token, 'fees') == 2_100_000, 'no fee on full refund');
}

#[test]
#[should_panic(expected: 'only arbiter')]
fn test_resolve_by_non_arbiter_reverts() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 1000);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.resolve_dispute('order1', 5000);
}

#[test]
#[should_panic(expected: 'buyer bps too large')]
fn test_resolve_bps_over_10000_reverts() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 1000);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .resolve_dispute('order1', 10001);
}

#[test]
#[should_panic(expected: 'not disputed')]
fn test_double_resolve_reverts() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 1000);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.resolve_dispute('order1', 5000);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.resolve_dispute('order1', 5000);
}

#[test]
#[should_panic(expected: 'arbiter sla not missed')]
fn test_default_refund_before_14d_reverts() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 1000);
    start_cheat_block_timestamp_global(NOW + 1_209_600);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .execute_default_refund('order1');
}

#[test]
fn test_default_refund_after_14d_full_amount() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 100_000_000);
    let buyer_before = balance(token, 'buyer');
    start_cheat_block_timestamp_global(NOW + 1_209_601);
    as_caller(escrow, 'keeper');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .execute_default_refund('order1');
    assert(balance(token, 'buyer') == buyer_before + 100_000_000, 'full default refund');
    assert(balance(token, 'seller') == 0 && balance(token, 'fees') == 0, 'no split legs');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_REFUNDED, 'not refunded');
}

#[test]
#[should_panic(expected: 'not expired')]
fn test_expiry_refund_before_expiry_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.refund('order1');
}

#[test]
fn test_expiry_refund_even_if_authorized() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    confirm_and_authorize(escrow, 'order1');
    let buyer_before = balance(token, 'buyer');
    start_cheat_block_timestamp_global(EXPIRY);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.refund('order1');
    assert(balance(token, 'buyer') == buyer_before + 100_000_000, 'expiry refund full');
    assert(balance(token, 'seller') == 0, 'seller unpaid');
}

#[test]
#[should_panic(expected: 'not held')]
fn test_disputed_order_expiry_refund_reverts() {
    let (token, escrow) = setup();
    disputed_order(token, escrow, 'order1', 1000);
    start_cheat_block_timestamp_global(EXPIRY + 1);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.refund('order1');
}

// --- Pay validation matrix ---

#[test]
#[should_panic(expected: 'order is zero')]
fn test_pay_zero_order_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 0, 1, 1000);
}

#[test]
#[should_panic(expected: 'order already used')]
fn test_pay_duplicate_order_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    pay_order(token, escrow, 'order1', 1, 1000);
}

#[test]
#[should_panic(expected: 'policy not active')]
fn test_pay_inactive_policy_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 99, 1000);
}

#[test]
#[should_panic(expected: 'token not allowed')]
fn test_pay_unallowed_token_reverts() {
    let (_, escrow) = setup();
    let other = deploy("MockERC20", array![addr('buyer').into(), 1_000_000, 0]);
    pay_order(other, escrow, 'order1', 1, 1000);
}

#[test]
#[should_panic(expected: 'seller is zero')]
fn test_pay_zero_seller_reverts() {
    let (token, escrow) = setup();
    as_caller(token, 'buyer');
    IERC20Dispatcher { contract_address: token }.approve(escrow, 1000);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .pay('order1', 1, addr(0), token, 1000, EXPIRY);
}

#[test]
#[should_panic(expected: 'seller is escrow')]
fn test_pay_seller_escrow_reverts() {
    let (token, escrow) = setup();
    as_caller(token, 'buyer');
    IERC20Dispatcher { contract_address: token }.approve(escrow, 1000);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .pay('order1', 1, escrow, token, 1000, EXPIRY);
}

#[test]
#[should_panic(expected: 'amount is zero')]
fn test_pay_zero_amount_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 0);
}

#[test]
#[should_panic(expected: 'amount over cap')]
fn test_pay_over_cap_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, CAP + 1);
}

#[test]
#[should_panic(expected: 'expiry before dispute end')]
fn test_pay_expiry_before_dispute_end_reverts() {
    let (token, escrow) = setup();
    as_caller(token, 'buyer');
    IERC20Dispatcher { contract_address: token }.approve(escrow, 1000);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .pay('order1', 1, addr('seller'), token, 1000, FILE_DEADLINE);
}

#[test]
#[should_panic(expected: 'expiry too far')]
fn test_pay_expiry_over_30d_reverts() {
    let (token, escrow) = setup();
    as_caller(token, 'buyer');
    IERC20Dispatcher { contract_address: token }.approve(escrow, 1000);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .pay('order1', 1, addr('seller'), token, 1000, NOW + 2_592_001);
}

#[test]
#[should_panic(expected: 'paused')]
fn test_pay_paused_reverts() {
    let (token, escrow) = setup();
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.pause();
    pay_order(token, escrow, 'order1', 1, 1000);
}

#[test]
fn test_pause_blocks_only_new_money() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.pause();
    // Dispute, resolve still work while paused.
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.open_dispute('order1', 'ev');
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .resolve_dispute('order1', 10000);
    assert(balance(token, 'seller') == 0, 'resolved while paused');
}

// --- Policy snapshot and admin bounds ---

#[test]
fn test_policy_and_fee_recipient_snapshot() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    // Change fee and rotate recipient after payment: held order is
    // unaffected.
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_policy(1, 3000, 172_800, CAP, true);
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_fee_recipient(addr('newfees'));
    confirm_and_authorize(escrow, 'order1');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split('order1');
    assert(balance(token, 'seller') == 97_900_000, 'old fee applies');
    assert(balance(token, 'fees') == 2_100_000, 'old recipient paid');
    assert(balance(token, 'newfees') == 0, 'new recipient not paid for old ');
}

#[test]
#[should_panic(expected: 'fee bps too large')]
fn test_set_policy_fee_over_cap_reverts() {
    let (_, escrow) = setup();
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_policy(9, 3001, 172_800, CAP, true);
}

#[test]
#[should_panic(expected: 'window too large')]
fn test_set_policy_window_over_7d_reverts() {
    let (_, escrow) = setup();
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_policy(9, 210, 604_801, CAP, true);
}

#[test]
#[should_panic(expected: 'cap is zero')]
fn test_set_policy_zero_cap_reverts() {
    let (_, escrow) = setup();
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_policy(9, 210, 172_800, 0, true);
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_set_policy_non_owner_reverts() {
    let (_, escrow) = setup();
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_policy(9, 210, 172_800, CAP, true);
}

#[test]
#[should_panic(expected: 'only payer')]
fn test_confirm_by_non_payer_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    as_caller(escrow, 'seller');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.confirm_delivery('order1');
}

#[test]
#[should_panic(expected: 'only arbiter')]
fn test_authorize_by_non_arbiter_reverts() {
    let (token, escrow) = setup();
    pay_order(token, escrow, 'order1', 1, 1000);
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.confirm_delivery('order1');
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.authorize_release('order1');
}

#[test]
#[should_panic(expected: 'only helper')]
fn test_pay_from_helper_by_non_helper_reverts() {
    let (token, escrow) = setup();
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.set_helper(addr('helper'));
    as_caller(escrow, 'buyer');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .pay_from_helper('order1', 1, addr('seller'), token, 1000, EXPIRY, 'confirmhash');
}

// --- Adversarial tokens ---

fn setup_with_token(name: ByteArray) -> (ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy(name, array![addr('buyer').into(), 1_000_000_000_000, 0]);
    let escrow = deploy(
        "OwnerzMarketplaceEscrow",
        array![addr('owner').into(), addr('arbiter').into(), addr('fees').into()],
    );
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.set_token_allowed(token, true);
    as_caller(escrow, 'owner');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .set_policy(1, 210, 172_800, CAP, true);
    (token, escrow)
}

#[test]
fn test_blacklist_seller_execute_atomic_then_refund() {
    let (token, escrow) = setup_with_token("BlacklistMock");
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    confirm_and_authorize(escrow, 'order1');
    IBlacklistMockDispatcher { contract_address: token }.set_blacklisted(addr('seller'), true);
    let result = starknet::syscalls::call_contract_syscall(
        escrow, selector!("execute_split"), array!['order1'].span(),
    );
    assert(result.is_err(), 'blacklisted execute must fail');
    // No half-split: fee recipient unpaid, order still HELD+authorized.
    assert(balance(token, 'fees') == 0, 'fee must not be paid on failed ');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.get_order('order1');
    assert(order.status == STATUS_HELD, 'order stays held');
    assert(order.release_authorized, 'authorization kept');
    // Expiry refund path still works.
    let buyer_before = balance(token, 'buyer');
    start_cheat_block_timestamp_global(EXPIRY);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.refund('order1');
    assert(balance(token, 'buyer') == buyer_before + 100_000_000, 'refund after blacklist');
}

#[test]
#[should_panic(expected: 'received amount mismatch')]
fn test_fee_on_transfer_pay_reverts() {
    let (token, escrow) = setup_with_token("FeeOnTransferMock");
    pay_order(token, escrow, 'order1', 1, 100_000_000);
}

#[test]
fn test_reentrant_token_blocked_by_lock() {
    let (token, escrow) = setup_with_token("ReentrantMock");
    // Fund the token contract itself and approve the escrow from it,
    // so the armed reentrant pay would succeed if the lock failed.
    IReentrantMockDispatcher { contract_address: token }.mint(token, 1_000_000);
    cheat_caller_address(token, token, CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.approve(escrow, 1000);
    IReentrantMockDispatcher { contract_address: token }
        .set_reentry(
            escrow,
            selector!("pay"),
            array!['order2', 1, addr('seller').into(), token.into(), 1000, 0, EXPIRY.into(),]
                .span(),
        );
    pay_order(token, escrow, 'order1', 1, 100_000_000);
    let mock = IReentrantMockDispatcher { contract_address: token };
    assert(mock.reentry_attempted(), 'reentry attempted');
    assert(!mock.reentry_succeeded(), 'reentry must fail');
    let order2 = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .get_order('order2');
    assert(order2.status == STATUS_NONE, 'reentrant order not created');
    assert(
        IERC20Dispatcher { contract_address: token }.balance_of(escrow) == 100_000_000,
        'escrow holds exactly order1',
    );
}
