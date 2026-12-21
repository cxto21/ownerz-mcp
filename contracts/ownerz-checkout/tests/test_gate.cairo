//! snforge tests for OwnerzGateAnonymizer + MockERC20.
//! Run with `snforge test` (see README for toolchain versions).

use ownerz_checkout::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzGateAnonymizerDispatcher,
    IOwnerzGateAnonymizerDispatcherTrait,
};
use ownerz_checkout::mock_erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, EventSpyTrait, EventsFilterTrait,
    cheat_caller_address, declare, spy_events,
};
use starknet::{ContractAddress, SyscallResultTrait};

/// Threshold in atomic units (mock gate token): the exact amount the pool leg
/// withdraws to the gate and expects back into the open note.
const THRESHOLD: u256 = 200_000_000_000_000_000_000;
const CHALLENGE: felt252 = 'challenge_1';

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn owner() -> ContractAddress {
    addr('owner')
}

fn user() -> ContractAddress {
    addr('user')
}

fn pool() -> ContractAddress {
    addr('privacy_pool')
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

/// Deploys mock gate token + gate pinned to it. Returns (token, gate).
fn setup() -> (ContractAddress, ContractAddress) {
    let token = deploy("MockERC20", array![user().into(), 1_000_000_000, 0]);
    let gate = deploy("OwnerzGateAnonymizer", array![owner().into(), pool().into(), token.into()]);
    (token, gate)
}

fn gate_dispatcher(gate: ContractAddress) -> IOwnerzGateAnonymizerDispatcher {
    IOwnerzGateAnonymizerDispatcher { contract_address: gate }
}

fn balance(token: ContractAddress, account: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(account)
}

/// Simulates the pool leg: mint (withdraw) `held` to the gate, then the
/// pool calls privacy_invoke for `amount`. Returns the deposit span.
fn pool_invoke(
    token: ContractAddress,
    gate: ContractAddress,
    challenge: felt252,
    invoke_token: ContractAddress,
    held: u256,
    amount: u128,
) -> Span<ownerz_checkout::interfaces::OpenNoteDeposit> {
    if held > 0 {
        IMockERC20Dispatcher { contract_address: token }.mint(gate, held);
    }
    cheat_caller_address(gate, pool(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).privacy_invoke(challenge, invoke_token, amount, 'note_1')
}

fn threshold_u128() -> u128 {
    THRESHOLD.try_into().unwrap()
}

#[test]
fn test_constructor_pins_owner_pool_and_token() {
    let (token, gate) = setup();
    let dispatcher = gate_dispatcher(gate);
    assert(dispatcher.owner() == owner(), 'wrong owner');
    assert(dispatcher.pool() == pool(), 'wrong pool');
    assert(dispatcher.token() == token, 'wrong token');
    assert(!dispatcher.is_paused(), 'starts unpaused');
    assert(!dispatcher.is_claimed(CHALLENGE), 'starts unclaimed');
}

#[test]
fn test_privacy_invoke_clears_and_returns_full_amount_to_open_note() {
    let (token, gate) = setup();
    let mut spy = spy_events();
    let deposits = pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());

    // One open-note deposit of the full threshold back to the pool leg.
    assert(deposits.len() == 1, 'one deposit expected');
    let deposit = *deposits.at(0);
    assert(deposit.note_id == 'note_1', 'wrong note id');
    assert(deposit.token == token, 'wrong deposit token');
    assert(deposit.amount == threshold_u128(), 'full amount must return');
    // Pool is approved to pull exactly the threshold; nothing is kept as a
    // fee here (the pool pull itself happens after privacy_invoke returns,
    // outside this harness, so the balance still sits on the gate).
    let allowance = IERC20Dispatcher { contract_address: token }.allowance(gate, pool());
    assert(allowance == THRESHOLD, 'pool allowance must be exact');
    assert(gate_dispatcher(gate).is_claimed(CHALLENGE), 'not claimed');

    // GateCleared raw layout is the verifier contract: keys
    // [selector, challenge], data [threshold_low, threshold_high,
    // subject_pseudonym] with the bearer pseudonym equal to the challenge.
    let events = spy.get_events().emitted_by(gate);
    assert(events.events.len() == 1, 'one gate event expected');
    let (_, event) = events.events.at(0);
    assert(event.keys.len() == 2, 'keys: selector + challenge');
    assert(*event.keys.at(1) == CHALLENGE, 'challenge must be key 1');
    assert(event.data.len() == 3, 'data: low, high, pseudonym');
    assert(*event.data.at(0) == THRESHOLD.low.into(), 'threshold low mismatch');
    assert(*event.data.at(1) == THRESHOLD.high.into(), 'threshold high mismatch');
    assert(*event.data.at(2) == CHALLENGE, 'bearer pseudonym is challenge');
}

#[test]
#[should_panic(expected: 'only pool')]
fn test_privacy_invoke_rejects_non_pool_caller() {
    let (token, gate) = setup();
    IMockERC20Dispatcher { contract_address: token }.mint(gate, THRESHOLD);
    cheat_caller_address(gate, user(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).privacy_invoke(CHALLENGE, token, threshold_u128(), 'note_1');
}

#[test]
#[should_panic(expected: 'challenge claimed')]
fn test_privacy_invoke_is_exactly_once_per_challenge() {
    let (token, gate) = setup();
    pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());
    // Second mobilisation for the same challenge, even fully funded again,
    // must not clear twice. The first amount still sits on the gate in
    // this harness (no pool pull), so drain it first to isolate the
    // claimed check from the exact-balance check.
    cheat_caller_address(gate, owner(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).rescue(token, THRESHOLD, user());
    pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());
}

#[test]
#[should_panic(expected: 'token not gate token')]
fn test_privacy_invoke_rejects_non_gate_token() {
    let (token, gate) = setup();
    let other_token = deploy("MockERC20", array![user().into(), 1_000_000_000, 0]);
    pool_invoke(token, gate, CHALLENGE, other_token, THRESHOLD, threshold_u128());
}

#[test]
#[should_panic(expected: 'amount is zero')]
fn test_privacy_invoke_rejects_zero_amount() {
    let (token, gate) = setup();
    pool_invoke(token, gate, CHALLENGE, token, 0, 0);
}

#[test]
#[should_panic(expected: 'challenge is zero')]
fn test_privacy_invoke_rejects_zero_challenge() {
    let (token, gate) = setup();
    pool_invoke(token, gate, 0, token, THRESHOLD, threshold_u128());
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_privacy_invoke_rejects_short_held_balance() {
    let (token, gate) = setup();
    pool_invoke(token, gate, CHALLENGE, token, THRESHOLD - 1, threshold_u128());
}

#[test]
#[should_panic(expected: 'held not exact')]
fn test_idle_stray_balance_blocks_clearance_until_rescued() {
    let (token, gate) = setup();
    // One stray atomic unit already sitting on the gate: the pool leg
    // withdraws the exact threshold on top, so held = threshold + 1 and
    // clearance must block rather than ride on the stray funds.
    IMockERC20Dispatcher { contract_address: token }.mint(gate, 1);
    pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());
}

#[test]
fn test_rescue_drains_stray_then_clearance_succeeds() {
    let (token, gate) = setup();
    IMockERC20Dispatcher { contract_address: token }.mint(gate, 7);
    cheat_caller_address(gate, owner(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).rescue(token, 7, user());
    assert(balance(token, gate) == 0, 'stray not drained');
    let deposits = pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());
    assert(deposits.len() == 1, 'clearance after rescue');
    assert(gate_dispatcher(gate).is_claimed(CHALLENGE), 'not claimed');
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_rescue_rejects_non_owner() {
    let (token, gate) = setup();
    IMockERC20Dispatcher { contract_address: token }.mint(gate, 7);
    cheat_caller_address(gate, user(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).rescue(token, 7, user());
}

#[test]
#[should_panic(expected: 'paused')]
fn test_pause_blocks_privacy_invoke() {
    let (token, gate) = setup();
    cheat_caller_address(gate, owner(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).pause();
    assert(gate_dispatcher(gate).is_paused(), 'not paused');
    pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());
}

#[test]
fn test_unpause_restores_clearance() {
    let (token, gate) = setup();
    cheat_caller_address(gate, owner(), CheatSpan::TargetCalls(2));
    gate_dispatcher(gate).pause();
    gate_dispatcher(gate).unpause();
    assert(!gate_dispatcher(gate).is_paused(), 'still paused');
    let deposits = pool_invoke(token, gate, CHALLENGE, token, THRESHOLD, threshold_u128());
    assert(deposits.len() == 1, 'clearance after unpause');
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_pause_rejects_non_owner() {
    let (_, gate) = setup();
    cheat_caller_address(gate, user(), CheatSpan::TargetCalls(1));
    gate_dispatcher(gate).pause();
}
