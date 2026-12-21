//! snforge tests for OwnerzCheckout + OwnerzStrk20Helper + MockERC20.
//! Run with `snforge test` (see README for toolchain versions).

use ownerz_checkout::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutDispatcher,
    IOwnerzCheckoutDispatcherTrait, IOwnerzStrk20HelperDispatcher,
    IOwnerzStrk20HelperDispatcherTrait, STATUS_HELD, STATUS_REFUNDED, STATUS_RELEASED,
};
use ownerz_checkout::mock_erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = 1_003_600;
const WINDOW: u64 = 86_400;
const AMOUNT: u256 = 5_000_000;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn owner() -> ContractAddress {
    addr('owner')
}

fn operator() -> ContractAddress {
    addr('operator')
}

fn payer() -> ContractAddress {
    addr('payer')
}

fn beneficiary() -> ContractAddress {
    addr('beneficiary')
}

fn pool() -> ContractAddress {
    addr('privacy_pool')
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

/// Deploys token + checkout + helper, authorizes the helper in the escrow,
/// and funds the payer. Returns (token, checkout, helper).
fn setup() -> (ContractAddress, ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![payer().into(), 1_000_000_000, 0]);
    let checkout = deploy("OwnerzCheckout", array![owner().into(), operator().into()]);
    let helper = deploy(
        "OwnerzStrk20Helper", array![owner().into(), pool().into(), checkout.into(), WINDOW.into()],
    );
    cheat_caller_address(checkout, owner(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.set_helper(helper);
    (token, checkout, helper)
}

fn approve_and_pay(token: ContractAddress, checkout: ContractAddress, intent: felt252) {
    cheat_caller_address(token, payer(), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.approve(checkout, AMOUNT);
    cheat_caller_address(checkout, payer(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.pay(intent, token, AMOUNT, EXPIRY);
}

fn balance(token: ContractAddress, account: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(account)
}

// --- Public escrow path -------------------------------------------------

#[test]
fn test_pay_holds_funds_and_records_payment() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    assert(balance(token, checkout) == AMOUNT, 'escrow not funded');
    let payment = IOwnerzCheckoutDispatcher { contract_address: checkout }.get_payment('intent_1');
    assert(payment.status == STATUS_HELD, 'not held');
    assert(payment.payer == payer(), 'wrong payer');
    assert(payment.amount == AMOUNT, 'wrong amount');
    assert(!payment.is_private, 'should be public');
}

#[test]
#[should_panic(expected: 'intent already used')]
fn test_pay_is_exactly_once() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    approve_and_pay(token, checkout, 'intent_1');
}

#[test]
#[should_panic(expected: 'expiry in past')]
fn test_pay_rejects_past_expiry() {
    let (token, checkout, _) = setup();
    cheat_caller_address(token, payer(), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.approve(checkout, AMOUNT);
    cheat_caller_address(checkout, payer(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }
        .pay('intent_old', token, AMOUNT, NOW - 1);
}

#[test]
fn test_operator_release_pays_beneficiary_once() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    cheat_caller_address(checkout, operator(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.release('intent_1', beneficiary());
    assert(balance(token, beneficiary()) == AMOUNT, 'beneficiary not paid');
    assert(balance(token, checkout) == 0, 'escrow not drained');
    let payment = IOwnerzCheckoutDispatcher { contract_address: checkout }.get_payment('intent_1');
    assert(payment.status == STATUS_RELEASED, 'not released');
}

#[test]
#[should_panic(expected: 'only operator')]
fn test_release_rejects_non_operator() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    cheat_caller_address(checkout, payer(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.release('intent_1', beneficiary());
}

#[test]
#[should_panic(expected: 'not held')]
fn test_release_after_release_panics() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    cheat_caller_address(checkout, operator(), CheatSpan::TargetCalls(2));
    let dispatcher = IOwnerzCheckoutDispatcher { contract_address: checkout };
    dispatcher.release('intent_1', beneficiary());
    dispatcher.release('intent_1', beneficiary());
}

#[test]
#[should_panic(expected: 'not expired')]
fn test_refund_before_expiry_panics() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    IOwnerzCheckoutDispatcher { contract_address: checkout }.refund('intent_1');
}

#[test]
fn test_refund_after_expiry_returns_to_payer() {
    let (token, checkout, _) = setup();
    let before = balance(token, payer());
    approve_and_pay(token, checkout, 'intent_1');
    start_cheat_block_timestamp_global(EXPIRY);
    // Permissionless trigger; funds can only return to the recorded payer.
    IOwnerzCheckoutDispatcher { contract_address: checkout }.refund('intent_1');
    assert(balance(token, payer()) == before, 'payer not refunded');
    let payment = IOwnerzCheckoutDispatcher { contract_address: checkout }.get_payment('intent_1');
    assert(payment.status == STATUS_REFUNDED, 'not refunded');
}

#[test]
#[should_panic(expected: 'paused')]
fn test_pause_blocks_pay_but_not_refund() {
    let (token, checkout, _) = setup();
    approve_and_pay(token, checkout, 'intent_1');
    cheat_caller_address(checkout, owner(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.pause();
    // Refund still works while paused (funds are never trapped).
    start_cheat_block_timestamp_global(EXPIRY);
    IOwnerzCheckoutDispatcher { contract_address: checkout }.refund('intent_1');
    // New payments are blocked.
    start_cheat_block_timestamp_global(NOW);
    approve_and_pay(token, checkout, 'intent_2');
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_set_operator_rejects_non_owner() {
    let (_, checkout, _) = setup();
    cheat_caller_address(checkout, operator(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.set_operator(payer());
}

#[test]
#[should_panic(expected: 'only helper')]
fn test_pay_from_helper_rejects_direct_caller() {
    let (token, checkout, _) = setup();
    cheat_caller_address(checkout, payer(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }
        .pay_from_helper('commitment_1', token, AMOUNT, EXPIRY);
}

// --- STRK20 helper path ---------------------------------------------------

/// Simulates the pool leg: mint (withdraw) AMOUNT + 1 dust to the helper,
/// then the pool calls privacy_invoke. Returns the returned span length.
fn pool_invoke(token: ContractAddress, helper: ContractAddress, commitment: felt252) -> usize {
    IMockERC20Dispatcher { contract_address: token }.mint(helper, AMOUNT + 1);
    cheat_caller_address(helper, pool(), CheatSpan::TargetCalls(1));
    let deposits = IOwnerzStrk20HelperDispatcher { contract_address: helper }
        .privacy_invoke(commitment, token, AMOUNT.try_into().unwrap(), 'note_1');
    deposits.len()
}

#[test]
fn test_privacy_invoke_escrows_and_fills_open_note_with_one_dust_unit() {
    let (token, checkout, helper) = setup();
    let returned = pool_invoke(token, helper, 'commitment_1');
    assert(returned == 1, 'one dust deposit expected');
    assert(balance(token, checkout) == AMOUNT, 'escrow not funded');
    // The pool pulls the 1-unit dust after privacy_invoke returns; in this
    // harness nothing pulls it, so exactly the dust remains on the helper.
    assert(balance(token, helper) == 1, 'helper must hold only dust');
    let payment = IOwnerzCheckoutDispatcher { contract_address: checkout }
        .get_payment('commitment_1');
    assert(payment.status == STATUS_HELD, 'not held');
    assert(payment.is_private, 'should be private');
    assert(payment.payer == helper, 'helper is payer of record');
    assert(payment.expiry == NOW + WINDOW, 'wrong expiry window');
    assert(
        IOwnerzStrk20HelperDispatcher { contract_address: helper }.is_claimed('commitment_1'),
        'not claimed',
    );
}

#[test]
#[should_panic(expected: 'only pool')]
fn test_privacy_invoke_rejects_non_pool_caller() {
    let (token, _, helper) = setup();
    IMockERC20Dispatcher { contract_address: token }.mint(helper, AMOUNT);
    cheat_caller_address(helper, payer(), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperDispatcher { contract_address: helper }
        .privacy_invoke('commitment_1', token, AMOUNT.try_into().unwrap(), 'note_1');
}

#[test]
#[should_panic(expected: 'commitment claimed')]
fn test_privacy_invoke_is_exactly_once_per_commitment() {
    let (token, _, helper) = setup();
    pool_invoke(token, helper, 'commitment_1');
    pool_invoke(token, helper, 'commitment_1');
}

#[test]
fn test_private_payment_release_and_refund_to_helper() {
    let (token, checkout, helper) = setup();
    pool_invoke(token, helper, 'commitment_1');
    pool_invoke(token, helper, 'commitment_2');
    // Release path: operator pays the beneficiary after off-chain checks.
    cheat_caller_address(checkout, operator(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }.release('commitment_1', beneficiary());
    assert(balance(token, beneficiary()) == AMOUNT, 'beneficiary not paid');
    // Refund path: after the window, funds return to the helper, and the
    // owner rescues them (the documented recovery path for private refunds).
    start_cheat_block_timestamp_global(NOW + WINDOW);
    IOwnerzCheckoutDispatcher { contract_address: checkout }.refund('commitment_2');
    // Refund plus the 1-unit dust from each of the two pool invokes.
    assert(balance(token, helper) == AMOUNT + 2, 'refund must land on helper');
    cheat_caller_address(helper, owner(), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperDispatcher { contract_address: helper }.rescue(token, AMOUNT, beneficiary());
    assert(balance(token, beneficiary()) == AMOUNT * 2, 'rescue failed');
}

#[test]
#[should_panic(expected: 'paused')]
fn test_helper_pause_blocks_privacy_invoke() {
    let (token, _, helper) = setup();
    cheat_caller_address(helper, owner(), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperDispatcher { contract_address: helper }.pause();
    pool_invoke(token, helper, 'commitment_1');
}

#[test]
#[should_panic(expected: 'expiry too far')]
fn test_pay_rejects_expiry_beyond_30_days() {
    let (token, checkout, _) = setup();
    cheat_caller_address(token, payer(), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.approve(checkout, AMOUNT);
    cheat_caller_address(checkout, payer(), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutDispatcher { contract_address: checkout }
        .pay('intent_far', token, AMOUNT, NOW + 2_592_001);
}

#[test]
#[should_panic(expected: 'window too large')]
fn test_helper_rejects_expiry_window_beyond_30_days() {
    let (_, checkout, helper) = setup();
    cheat_caller_address(helper, owner(), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperDispatcher { contract_address: helper }.set_expiry_window(2_592_001);
    // Silence unused warning for checkout in this harness.
    assert(checkout != helper, 'distinct contracts');
}
