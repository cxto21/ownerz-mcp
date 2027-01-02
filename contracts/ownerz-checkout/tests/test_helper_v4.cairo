//! snforge tests for OwnerzStrk20HelperV4 idle accounting. The pool
//! caller is cheated. A transfer to the helper before the invoke
//! models the pool contribution, as in test_helper_v3.cairo. The
//! tests cover the exact settlement amount. The held balance equals
//! the accounted idle balance plus `amount` plus one.

use ownerz_checkout::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2Dispatcher,
    IOwnerzCheckoutV2DispatcherTrait, IOwnerzStrk20HelperV4Dispatcher,
    IOwnerzStrk20HelperV4DispatcherTrait, STATUS_HELD,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const WINDOW: u64 = 604_800; // 7 days
const AMOUNT: u128 = 5_000_000;
const IDLE: u128 = 10_000_000;
const SECRET: felt252 = 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd;
const SECRET_2: felt252 = 0x2234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

/// Payment token + escrow v2 + helper v4, helper authorized in the
/// escrow. The helper starts with zero idle balance and zero
/// accounted idle, as at deployment. Each test funds the helper to
/// model the pool contribution, a refund, or another transfer.
fn setup() -> (ContractAddress, ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![addr('payer').into(), 1_000_000_000, 0]);
    let checkout = deploy(
        "OwnerzCheckoutV2", array![addr('owner').into(), addr('operator').into()],
    );
    let helper = deploy(
        "OwnerzStrk20HelperV4",
        array![addr('owner').into(), addr('pool').into(), checkout.into(), WINDOW.into()],
    );
    cheat_caller_address(checkout, addr('owner'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.set_helper(helper);
    (token, checkout, helper)
}

fn fund_helper(token: ContractAddress, helper: ContractAddress, amount: u256) {
    cheat_caller_address(token, addr('payer'), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.transfer(helper, amount);
}

fn invoke_as_pool(
    helper: ContractAddress,
    secret: felt252,
    beneficiary: ContractAddress,
    token: ContractAddress,
    amount: u128,
) -> Span<ownerz_checkout::interfaces::OpenNoteDeposit> {
    cheat_caller_address(helper, addr('pool'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }
        .privacy_invoke(secret, beneficiary, token, amount, 'note_1')
}

/// The pool pulls the 1 unit dust back after a true invoke. Model
/// that pull so the helper balance returns to the idle balance.
fn pool_pulls_dust(token: ContractAddress, helper: ContractAddress) {
    cheat_caller_address(token, addr('pool'), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.transfer_from(helper, addr('pool'), 1);
}

fn balance(token: ContractAddress, account: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(account)
}

fn accounted(helper: ContractAddress, token: ContractAddress) -> u256 {
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.accounted_idle(token)
}

#[test]
fn test_payment_with_zero_idle() {
    let (token, checkout, helper) = setup();
    assert(accounted(helper, token) == 0, 'accounted must start at 0');
    fund_helper(token, helper, AMOUNT.into() + 1);

    let deposits = invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);

    assert(deposits.len() == 1, 'one deposit expected');
    assert(*deposits.at(0).amount == 1, 'dust must be 1');
    assert(balance(token, checkout) == AMOUNT.into(), 'escrow not funded');
    assert(balance(token, helper) == 1, 'helper must hold only dust');
    let dispatcher = IOwnerzStrk20HelperV4Dispatcher { contract_address: helper };
    let commitment = dispatcher.derive_commitment(SECRET, addr('creator'), token, AMOUNT);
    let payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment(commitment);
    assert(payment.status == STATUS_HELD, 'not held');
    assert(payment.beneficiary == addr('creator'), 'beneficiary not bound');
    // A second payment works after the pool pulls the dust.
    pool_pulls_dust(token, helper);
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET_2, addr('creator'), token, AMOUNT);
    assert(balance(token, checkout) == (2 * AMOUNT).into(), 'second escrow missing');
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_invoke_reverts_when_held_balance_differs_from_accounted_idle_plus_amount() {
    // The idle balance is on record. The pool contribution arrives
    // in another token. The invoke names the payment token. The held
    // balance in the payment token equals the idle balance. The
    // exact check needs idle + amount + 1. The invoke reverts.
    let (token, _, helper) = setup();
    let other_token = deploy("MockERC20", array![addr('payer').into(), 1_000_000_000, 0]);
    fund_helper(token, helper, IDLE.into());
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.sync_idle(token);
    assert(accounted(helper, token) == IDLE.into(), 'idle not on record');
    // Pool contribution in the other token: amount + 1 units.
    fund_helper(other_token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_invoke_reverts_when_amount_differs_from_pool_contribution() {
    // The accounted idle balance equals the held idle balance. The
    // amount is idle - 1. The exact check then needs a held balance
    // of idle + (idle - 1) + 1. The held balance is idle plus a
    // pool contribution of 2. The invoke reverts.
    let (token, _, helper) = setup();
    fund_helper(token, helper, IDLE.into());
    cheat_caller_address(helper, addr('keeper'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.sync_idle(token);
    // Small pool contribution in the same token.
    fund_helper(token, helper, 2);
    invoke_as_pool(helper, SECRET, addr('creator'), token, IDLE - 1);
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_invoke_before_sync_reverts() {
    // A refund returns to the helper. No sync runs yet. The held
    // balance is idle + amount + 1. The check needs 0 + amount + 1.
    // The payment reverts until a sync or a sweep.
    let (token, _, helper) = setup();
    fund_helper(token, helper, IDLE.into());
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
}

#[test]
fn test_payment_after_refund_and_sync() {
    // Full refund path. A payment escrows and expiry passes. The
    // escrow refunds to the helper as payer of record. A keeper
    // syncs. The next payment settles with the refund idle
    // balance untouched in the helper.
    let (token, checkout, helper) = setup();
    let dispatcher = IOwnerzStrk20HelperV4Dispatcher { contract_address: helper };
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
    pool_pulls_dust(token, helper);
    assert(balance(token, helper) == 0, 'helper must be empty');

    let commitment = dispatcher.derive_commitment(SECRET, addr('creator'), token, AMOUNT);
    start_cheat_block_timestamp_global(NOW + WINDOW);
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.refund(commitment);
    assert(balance(token, helper) == AMOUNT.into(), 'refund must land in helper');
    assert(accounted(helper, token) == 0, 'refund is not on record yet');

    cheat_caller_address(helper, addr('keeper'), CheatSpan::TargetCalls(1));
    dispatcher.sync_idle(token);
    assert(accounted(helper, token) == AMOUNT.into(), 'sync must record refund');

    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET_2, addr('creator'), token, AMOUNT);
    assert(balance(token, checkout) == AMOUNT.into(), 'escrow not funded');
    assert(balance(token, helper) == AMOUNT.into() + 1, 'idle plus dust must stay');
    pool_pulls_dust(token, helper);
    assert(balance(token, helper) == AMOUNT.into(), 'idle refund must stay');
    assert(accounted(helper, token) == AMOUNT.into(), 'record must not drift');
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_small_transfer_of_one_unit_blocks_until_sync() {
    // Small transfer bound. A transfer of 1 unit makes the payment
    // revert. The next test shows the permissionless sync.
    let (token, _, helper) = setup();
    fund_helper(token, helper, 1);
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
}

#[test]
fn test_small_transfer_then_sync_then_payment() {
    let (token, checkout, helper) = setup();
    fund_helper(token, helper, 1);
    // Any caller can sync. The transfer stays in the helper.
    cheat_caller_address(helper, addr('keeper'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.sync_idle(token);
    assert(accounted(helper, token) == 1, 'transfer not on record');
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
    assert(balance(token, checkout) == AMOUNT.into(), 'escrow not funded');
    pool_pulls_dust(token, helper);
    assert(balance(token, helper) == 1, 'transfer must stay as idle');
}

#[test]
fn test_sweep_idle_permissionless_moves_balance_to_owner() {
    // A refund returns and no sync runs. Any caller sweeps the full
    // held balance to the owner. The record returns to 0. The next
    // payment then settles.
    let (token, checkout, helper) = setup();
    fund_helper(token, helper, IDLE.into());
    cheat_caller_address(helper, addr('keeper'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.sweep_idle(token);
    assert(balance(token, addr('owner')) == IDLE.into(), 'owner must get idle');
    assert(balance(token, addr('keeper')) == 0, 'keeper balance must stay 0');
    assert(balance(token, helper) == 0, 'helper must be empty');
    assert(accounted(helper, token) == 0, 'record must reset');
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
    assert(balance(token, checkout) == AMOUNT.into(), 'escrow not funded');
    // A sweep of an empty helper is a no-op, not an error.
    pool_pulls_dust(token, helper);
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.sweep_idle(token);
    assert(accounted(helper, token) == 0, 'record must stay 0');
}

#[test]
fn test_rescue_keeps_invariant() {
    // Partial rescue from a stale record: idle is not on record, the
    // owner rescues part of it, and the record must equal the
    // balance after the rescue. A payment then settles.
    let (token, checkout, helper) = setup();
    fund_helper(token, helper, IDLE.into());
    cheat_caller_address(helper, addr('owner'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }
        .rescue(token, 4_000_000, addr('treasury'));
    assert(balance(token, addr('treasury')) == 4_000_000, 'rescue not paid');
    assert(balance(token, helper) == 6_000_000, 'remainder must stay');
    assert(accounted(helper, token) == 6_000_000, 'record must match balance');
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
    assert(balance(token, checkout) == AMOUNT.into(), 'escrow not funded');
    pool_pulls_dust(token, helper);
    assert(balance(token, helper) == 6_000_000, 'idle remainder must stay');
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_rescue_rejects_non_owner() {
    let (token, _, helper) = setup();
    fund_helper(token, helper, IDLE.into());
    cheat_caller_address(helper, addr('caller'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV4Dispatcher { contract_address: helper }.rescue(token, 1, addr('caller'));
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_withdraw_net_below_amount_plus_one_reverts() {
    // Fee-on-transfer form. The pool contribution nets `amount`,
    // not `amount + 1`. The held balance is below the exact sum.
    // The invoke reverts.
    let (token, _, helper) = setup();
    fund_helper(token, helper, AMOUNT.into());
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
}

#[test]
fn test_max_u128_amount_payment() {
    // `amount` at the u128 maximum: `amount + 1` fits in u256, the
    // exact sum does not overflow, and the escrow holds the amount.
    start_cheat_block_timestamp_global(NOW);
    // Supply 2^128, as u256 calldata limbs [low, high] = [0, 1].
    let token = deploy("MockERC20", array![addr('payer').into(), 0, 1]);
    let checkout = deploy(
        "OwnerzCheckoutV2", array![addr('owner').into(), addr('operator').into()],
    );
    let helper = deploy(
        "OwnerzStrk20HelperV4",
        array![addr('owner').into(), addr('pool').into(), checkout.into(), WINDOW.into()],
    );
    cheat_caller_address(checkout, addr('owner'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.set_helper(helper);
    let max_amount: u128 = 340282366920938463463374607431768211455;
    let max_u256: u256 = max_amount.into();
    fund_helper(token, helper, max_u256 + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, max_amount);
    assert(balance(token, checkout) == max_u256, 'escrow must hold max amount');
    assert(balance(token, helper) == 1, 'helper must hold only dust');
}
