//! snforge tests for OwnerzCheckoutV2 (beneficiary-bound escrow).
//! Rehearsal only: nothing here deploys to Sepolia or mainnet.

use ownerz_checkout::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2Dispatcher,
    IOwnerzCheckoutV2DispatcherTrait, STATUS_HELD, STATUS_REFUNDED, STATUS_RELEASED,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = 1_003_600;
const AMOUNT: u256 = 5_000_000;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

fn setup() -> (ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![addr('payer').into(), 1_000_000_000, 0]);
    let checkout = deploy(
        "OwnerzCheckoutV2", array![addr('owner').into(), addr('operator').into()],
    );
    cheat_caller_address(token, addr('payer'), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.approve(checkout, AMOUNT);
    cheat_caller_address(checkout, addr('payer'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .pay('intent_1', token, AMOUNT, EXPIRY, addr('beneficiary'));
    (token, checkout)
}

fn balance(token: ContractAddress, account: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(account)
}

#[test]
fn test_beneficiary_bound_at_payment() {
    let (_, checkout) = setup();
    let payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment('intent_1');
    assert(payment.status == STATUS_HELD, 'not held');
    assert(payment.beneficiary == addr('beneficiary'), 'beneficiary not bound');
    assert(!payment.release_authorized, 'authorized too early');
}

#[test]
#[should_panic(expected: 'not authorized')]
fn test_execute_before_authorize_panics() {
    let (_, checkout) = setup();
    // Even the beneficiary cannot pull funds before operator verification.
    cheat_caller_address(checkout, addr('beneficiary'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.execute_release('intent_1');
}

#[test]
#[should_panic(expected: 'only operator')]
fn test_authorize_rejects_non_operator() {
    let (_, checkout) = setup();
    cheat_caller_address(checkout, addr('payer'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.authorize_release('intent_1');
}

#[test]
fn test_permissionless_execute_pays_only_bound_beneficiary() {
    let (token, checkout) = setup();
    cheat_caller_address(checkout, addr('operator'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.authorize_release('intent_1');
    // A random keeper executes; funds can only reach the bound beneficiary.
    cheat_caller_address(checkout, addr('keeper'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.execute_release('intent_1');
    assert(balance(token, addr('beneficiary')) == AMOUNT, 'beneficiary not paid');
    assert(balance(token, addr('keeper')) == 0, 'keeper must get nothing');
    assert(balance(token, checkout) == 0, 'escrow not drained');
    let payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment('intent_1');
    assert(payment.status == STATUS_RELEASED, 'not released');
}

#[test]
#[should_panic(expected: 'not held')]
fn test_execute_is_exactly_once() {
    let (_, checkout) = setup();
    cheat_caller_address(checkout, addr('operator'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.authorize_release('intent_1');
    let dispatcher = IOwnerzCheckoutV2Dispatcher { contract_address: checkout };
    dispatcher.execute_release('intent_1');
    dispatcher.execute_release('intent_1');
}

#[test]
fn test_refund_after_expiry_even_if_authorized() {
    let (token, checkout) = setup();
    cheat_caller_address(checkout, addr('operator'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.authorize_release('intent_1');
    start_cheat_block_timestamp_global(EXPIRY);
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.refund('intent_1');
    assert(balance(token, addr('beneficiary')) == 0, 'beneficiary must not be paid');
    let payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment('intent_1');
    assert(payment.status == STATUS_REFUNDED, 'not refunded');
}

#[test]
#[should_panic(expected: 'beneficiary is zero')]
fn test_pay_rejects_zero_beneficiary() {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![addr('payer').into(), 1_000_000_000, 0]);
    let checkout = deploy(
        "OwnerzCheckoutV2", array![addr('owner').into(), addr('operator').into()],
    );
    cheat_caller_address(token, addr('payer'), CheatSpan::TargetCalls(1));
    IERC20Dispatcher { contract_address: token }.approve(checkout, AMOUNT);
    cheat_caller_address(checkout, addr('payer'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .pay('intent_1', token, AMOUNT, EXPIRY, addr(0));
}
