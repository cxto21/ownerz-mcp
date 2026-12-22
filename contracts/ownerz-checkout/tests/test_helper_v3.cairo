//! snforge tests for OwnerzStrk20HelperV3 (beneficiary binding without
//! operator pre-registration). Rehearsal only: nothing here deploys to
//! Sepolia or mainnet, and no real wallet/pool is involved; the pool
//! caller is cheated and the pool withdraw leg is simulated by funding
//! the helper with `amount + 1` before the invoke.

use ownerz_checkout::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2Dispatcher,
    IOwnerzCheckoutV2DispatcherTrait, IOwnerzStrk20HelperV3Dispatcher,
    IOwnerzStrk20HelperV3DispatcherTrait, STATUS_HELD, STATUS_NONE,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const WINDOW: u64 = 604_800; // 7 days
const AMOUNT: u128 = 5_000_000;
const SECRET: felt252 = 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

/// Token + escrow v2 + helper v3, helper authorized in the escrow, and
/// the helper funded with `AMOUNT + 1` exactly as the pool withdraw leg
/// would leave it. No register_beneficiary call exists or is made.
fn setup() -> (ContractAddress, ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![addr('payer').into(), 1_000_000_000, 0]);
    let checkout = deploy(
        "OwnerzCheckoutV2", array![addr('owner').into(), addr('operator').into()],
    );
    let helper = deploy(
        "OwnerzStrk20HelperV3",
        array![addr('owner').into(), addr('pool').into(), checkout.into(), WINDOW.into()],
    );
    cheat_caller_address(checkout, addr('owner'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.set_helper(helper);
    fund_helper(token, helper, AMOUNT.into() + 1);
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
    IOwnerzStrk20HelperV3Dispatcher { contract_address: helper }
        .privacy_invoke(secret, beneficiary, token, amount, 'note_1')
}

fn balance(token: ContractAddress, account: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(account)
}

#[test]
fn test_commitment_known_answer_vector() {
    // Cross-implementation vector: starknet.js
    // hash.computePoseidonHashOnElements([tag, secret, beneficiary,
    // token, amount]) with tag felt for 'OWNERZ_INTENT_V3',
    // beneficiary 0xbeef, Sepolia USDC token, amount 5_000_000.
    // The backend must reproduce this exact value or payments will
    // never match their quotes.
    let (_, _, helper) = setup();
    let dispatcher = IOwnerzStrk20HelperV3Dispatcher { contract_address: helper };
    assert(dispatcher.intent_tag() == 'OWNERZ_INTENT_V3', 'tag mismatch');
    let token: ContractAddress =
        0x0512feac6339ff7889822cb5aa28a86c848e9d392bd2e237c008674feed8343_felt252
        .try_into()
        .unwrap();
    let commitment = dispatcher.derive_commitment(SECRET, addr(0xbeef), token, AMOUNT);
    assert(
        commitment == 0x536ab2707a64160699cb16ff6f815d75a1985f9a5d73f4e082e66381a0c9d2f,
        'KAT mismatch',
    );
}

#[test]
fn test_private_payment_binds_beneficiary_without_registration() {
    let (token, checkout, helper) = setup();
    let dispatcher = IOwnerzStrk20HelperV3Dispatcher { contract_address: helper };
    let commitment = dispatcher.derive_commitment(SECRET, addr('creator'), token, AMOUNT);
    assert(!dispatcher.is_claimed(commitment), 'claimed too early');

    let deposits = invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);

    // Open note filled with exactly 1 atomic unit of dust, pool approved
    // to pull it; escrow holds the real amount.
    assert(deposits.len() == 1, 'one deposit expected');
    let deposit = *deposits.at(0);
    assert(deposit.note_id == 'note_1', 'note id mismatch');
    assert(deposit.token == token, 'deposit token mismatch');
    assert(deposit.amount == 1, 'dust must be 1');
    assert(balance(token, helper) == 1, 'helper must hold only dust');
    assert(
        IERC20Dispatcher { contract_address: token }.allowance(helper, addr('pool')) == 1,
        'pool dust allowance missing',
    );
    assert(balance(token, checkout) == AMOUNT.into(), 'escrow not funded');
    assert(dispatcher.is_claimed(commitment), 'commitment not claimed');

    let payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment(commitment);
    assert(payment.status == STATUS_HELD, 'not held');
    assert(payment.payer == helper, 'payer of record must be helper');
    assert(payment.beneficiary == addr('creator'), 'beneficiary not bound');
    assert(payment.token == token, 'token mismatch');
    assert(payment.amount == AMOUNT.into(), 'amount mismatch');
    assert(payment.expiry == NOW + WINDOW, 'expiry mismatch');
    assert(payment.is_private, 'must be private');
    assert(!payment.release_authorized, 'authorized too early');
}

#[test]
fn test_redirected_beneficiary_cannot_burn_quote_commitment() {
    // A payer (or anyone holding the secret) who swaps the beneficiary
    // derives a different commitment: the quote commitment stays
    // unclaimed and unescrowed, so the real payment can still settle.
    // The redirected funds sit under an unrelated commitment the
    // operator must never authorize.
    let (token, checkout, helper) = setup();
    let dispatcher = IOwnerzStrk20HelperV3Dispatcher { contract_address: helper };
    let quote_commitment = dispatcher.derive_commitment(SECRET, addr('creator'), token, AMOUNT);

    invoke_as_pool(helper, SECRET, addr('attacker'), token, AMOUNT);

    assert(!dispatcher.is_claimed(quote_commitment), 'quote commitment burned');
    let quote_payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment(quote_commitment);
    assert(quote_payment.status == STATUS_NONE, 'quote escrowed by redirect');

    // The genuine payment still settles afterwards.
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
    assert(dispatcher.is_claimed(quote_commitment), 'quote not settled');
    let payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment(quote_commitment);
    assert(payment.beneficiary == addr('creator'), 'beneficiary not bound');
}

#[test]
fn test_reduced_amount_cannot_burn_quote_commitment() {
    // Paying 1 atomic unit under the quote secret derives a different
    // commitment (amount is in the preimage), so cheap griefing cannot
    // consume the quote.
    let (token, checkout, helper) = setup();
    let dispatcher = IOwnerzStrk20HelperV3Dispatcher { contract_address: helper };
    let quote_commitment = dispatcher.derive_commitment(SECRET, addr('creator'), token, AMOUNT);

    invoke_as_pool(helper, SECRET, addr('creator'), token, 1);

    assert(!dispatcher.is_claimed(quote_commitment), 'quote commitment burned');
    let quote_payment = IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
        .get_payment(quote_commitment);
    assert(quote_payment.status == STATUS_NONE, 'quote escrowed by dust payment');
}

#[test]
#[should_panic(expected: 'commitment claimed')]
fn test_replay_same_preimage_panics() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
}

#[test]
#[should_panic(expected: 'only pool')]
fn test_direct_invoke_rejected() {
    let (token, _, helper) = setup();
    cheat_caller_address(helper, addr('payer'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV3Dispatcher { contract_address: helper }
        .privacy_invoke(SECRET, addr('creator'), token, AMOUNT, 'note_1');
}

#[test]
#[should_panic(expected: 'secret is zero')]
fn test_zero_secret_rejected() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, 0, addr('creator'), token, AMOUNT);
}

#[test]
#[should_panic(expected: 'beneficiary is zero')]
fn test_zero_beneficiary_rejected() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr(0), token, AMOUNT);
}

#[test]
#[should_panic(expected: 'beneficiary is helper')]
fn test_beneficiary_helper_rejected() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, helper, token, AMOUNT);
}

#[test]
#[should_panic(expected: 'beneficiary is checkout')]
fn test_beneficiary_checkout_rejected() {
    let (token, checkout, helper) = setup();
    invoke_as_pool(helper, SECRET, checkout, token, AMOUNT);
}

#[test]
#[should_panic(expected: 'beneficiary is pool')]
fn test_beneficiary_pool_rejected() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr('pool'), token, AMOUNT);
}

#[test]
#[should_panic(expected: 'amount is zero')]
fn test_zero_amount_rejected() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr('creator'), token, 0);
}

#[test]
#[should_panic(expected: 'insufficient held')]
fn test_insufficient_held_rejected() {
    // Helper funded with AMOUNT + 1 in setup; asking to escrow more
    // than held minus dust must fail instead of escrowing short.
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT + 1);
}

#[test]
#[should_panic(expected: 'paused')]
fn test_paused_blocks_invoke() {
    let (token, _, helper) = setup();
    cheat_caller_address(helper, addr('owner'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV3Dispatcher { contract_address: helper }.pause();
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);
}

#[test]
fn test_release_pays_only_bound_creator() {
    // End to end with escrow v2: operator authorizes, a random keeper
    // executes, only the creator bound at payment time is paid.
    let (token, checkout, helper) = setup();
    let dispatcher = IOwnerzStrk20HelperV3Dispatcher { contract_address: helper };
    let commitment = dispatcher.derive_commitment(SECRET, addr('creator'), token, AMOUNT);
    invoke_as_pool(helper, SECRET, addr('creator'), token, AMOUNT);

    cheat_caller_address(checkout, addr('operator'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.authorize_release(commitment);
    cheat_caller_address(checkout, addr('keeper'), CheatSpan::TargetCalls(1));
    IOwnerzCheckoutV2Dispatcher { contract_address: checkout }.execute_release(commitment);

    assert(balance(token, addr('creator')) == AMOUNT.into(), 'creator not paid');
    assert(balance(token, addr('keeper')) == 0, 'keeper must get nothing');
    assert(balance(token, checkout) == 0, 'escrow not drained');
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_rescue_rejects_non_owner() {
    let (token, _, helper) = setup();
    cheat_caller_address(helper, addr('payer'), CheatSpan::TargetCalls(1));
    IOwnerzStrk20HelperV3Dispatcher { contract_address: helper }.rescue(token, 1, addr('payer'));
}
