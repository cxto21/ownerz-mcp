//! snforge tests for OwnerzMarketplaceHelper (STRK20 privacy_invoke
//! into the marketplace escrow). The pool caller is cheated and the
//! pool withdraw leg is simulated by funding the helper with
//! `amount + 1` before the invoke. No real wallet/pool involved.

use ownerz_marketplace_trade::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzMarketplaceEscrowDispatcher,
    IOwnerzMarketplaceEscrowDispatcherTrait, IOwnerzMarketplaceHelperDispatcher,
    IOwnerzMarketplaceHelperDispatcherTrait, STATUS_DISPUTED, STATUS_HELD, STATUS_NONE,
    STATUS_REFUNDED,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const WINDOW: u64 = 1_209_600; // 14 days
const AMOUNT: u128 = 100_000_000; // 100 USDC
const SECRET: felt252 = 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd;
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

/// Token + marketplace escrow (policy 1 file, policy 2 tool) + helper
/// authorized, helper funded with AMOUNT + 1 as the pool would leave it.
fn setup() -> (ContractAddress, ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy("MockERC20", array![addr('payer').into(), 1_000_000_000_000, 0]);
    let escrow = deploy(
        "OwnerzMarketplaceEscrow",
        array![addr('owner').into(), addr('arbiter').into(), addr('fees').into()],
    );
    let helper = deploy(
        "OwnerzMarketplaceHelper",
        array![addr('owner').into(), addr('pool').into(), escrow.into(), WINDOW.into()],
    );
    let d = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow };
    as_caller(escrow, 'owner');
    d.set_helper(helper);
    as_caller(escrow, 'owner');
    d.set_token_allowed(token, true);
    as_caller(escrow, 'owner');
    d.set_policy(1, 210, 172_800, CAP, true);
    as_caller(escrow, 'owner');
    d.set_policy(2, 2000, 604_800, CAP, true);
    fund_helper(token, helper, AMOUNT.into() + 1);
    (token, escrow, helper)
}

fn fund_helper(token: ContractAddress, helper: ContractAddress, amount: u256) {
    as_caller(token, 'payer');
    IERC20Dispatcher { contract_address: token }.transfer(helper, amount);
}

fn invoke_as_pool(
    helper: ContractAddress,
    secret: felt252,
    seller: ContractAddress,
    policy: u64,
    amount: u128,
    token: ContractAddress,
) -> Span<ownerz_marketplace_trade::interfaces::OpenNoteDeposit> {
    as_caller(helper, 'pool');
    IOwnerzMarketplaceHelperDispatcher { contract_address: helper }
        .privacy_invoke(secret, seller, token, amount, policy, 'note_1')
}

fn balance(token: ContractAddress, account: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(account)
}

#[test]
fn test_commitment_known_answer_vectors() {
    // Cross-implementation vectors: starknet.js
    // hash.computePoseidonHashOnElements with short-string tag felts,
    // seller 0xbeef, Sepolia USDC, amount 100_000_000, policy 1.
    let (_, _, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    assert(d.market_tag() == 'OWNERZ_MARKET_V1', 'tag mismatch');
    let token: ContractAddress =
        0x0512feac6339ff7889822cb5aa28a86c848e9d392bd2e237c008674feed8343_felt252
        .try_into()
        .unwrap();
    assert(
        d
            .derive_commitment(
                SECRET, addr(0xbeef), token, AMOUNT, 1,
            ) == 0x7c903228aa3d167ce688ee9f6ab500026db5e51752eb58bb3c8ad531b86454f,
        'commitment KAT mismatch',
    );
    assert(
        d
            .derive_confirm_hash(
                SECRET,
            ) == 0x28e31470c68c4cf47011157e1f137d67c9dc78ea5019aacc037e58c3db9e941,
        'confirm hash KAT mismatch',
    );
}

#[test]
fn test_private_order_escrows_with_policy_snapshot_and_dust() {
    let (token, escrow, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    let commitment = d.derive_commitment(SECRET, addr('seller'), token, AMOUNT, 1);
    let deposits = invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    assert(deposits.len() == 1, 'one deposit');
    let deposit = *deposits.at(0);
    assert(deposit.note_id == 'note_1' && deposit.token == token && deposit.amount == 1, 'dust');
    assert(balance(token, helper) == 1, 'helper holds only dust');
    assert(
        IERC20Dispatcher { contract_address: token }.allowance(helper, addr('pool')) == 1,
        'pool dust allowance',
    );
    assert(balance(token, escrow) == AMOUNT.into(), 'escrow funded');
    assert(d.is_claimed(commitment), 'claimed');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .get_order(commitment);
    assert(order.status == STATUS_HELD && order.is_private, 'held private');
    assert(order.payer == helper, 'payer of record is helper');
    assert(order.seller == addr('seller'), 'seller bound');
    assert(order.fee_bps == 210 && order.policy_id == 1, 'policy snapshot');
    assert(order.expiry == NOW + WINDOW, 'expiry window');
    assert(order.dispute_deadline == NOW + 172_800, 'dispute deadline');
}

#[test]
fn test_wrong_seller_or_policy_cannot_burn_order_commitment() {
    let (token, escrow, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    let commitment = d.derive_commitment(SECRET, addr('seller'), token, AMOUNT, 1);
    // Redirected seller derives a different commitment.
    invoke_as_pool(helper, SECRET, addr('attacker'), 1, AMOUNT, token);
    assert(!d.is_claimed(commitment), 'order commitment burned by redi');
    // Cheaper-policy repointing also derives a different commitment.
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 2, AMOUNT, token);
    assert(!d.is_claimed(commitment), 'order commitment burned by poli');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .get_order(commitment);
    assert(order.status == STATUS_NONE, 'quote order escrowed by mismatc');
    // Genuine payment still settles.
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    assert(d.is_claimed(commitment), 'genuine payment settles');
}

#[test]
#[should_panic(expected: 'commitment claimed')]
fn test_replay_reverts() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    fund_helper(token, helper, AMOUNT.into() + 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
}

#[test]
#[should_panic(expected: 'only pool')]
fn test_direct_invoke_reverts() {
    let (token, _, helper) = setup();
    as_caller(helper, 'payer');
    IOwnerzMarketplaceHelperDispatcher { contract_address: helper }
        .privacy_invoke(SECRET, addr('seller'), token, AMOUNT, 1, 'note_1');
}

#[test]
#[should_panic(expected: 'secret is zero')]
fn test_zero_secret_reverts() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, 0, addr('seller'), 1, AMOUNT, token);
}

#[test]
#[should_panic(expected: 'seller is escrow')]
fn test_seller_escrow_reverts() {
    let (token, escrow, helper) = setup();
    invoke_as_pool(helper, SECRET, escrow, 1, AMOUNT, token);
}

#[test]
#[should_panic(expected: 'insufficient held')]
fn test_insufficient_held_reverts() {
    let (token, _, helper) = setup();
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT + 1, token);
}

#[test]
#[should_panic(expected: 'paused')]
fn test_paused_blocks_invoke() {
    let (token, _, helper) = setup();
    as_caller(helper, 'owner');
    IOwnerzMarketplaceHelperDispatcher { contract_address: helper }.pause();
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
}

#[test]
fn test_private_buyer_confirms_with_secret_then_split() {
    let (token, escrow, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    let commitment = d.derive_commitment(SECRET, addr('seller'), token, AMOUNT, 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    // Buyer session confirms inside the window with the secret; no
    // arbiter attestation needed.
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .confirm_with_secret(commitment, SECRET);
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.authorize_release(commitment);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.execute_split(commitment);
    assert(balance(token, addr('seller')) == 97_900_000, 'seller 97.9 private');
    assert(balance(token, addr('fees')) == 2_100_000, 'fee 2.1 private');
}

#[test]
#[should_panic(expected: 'bad secret')]
fn test_confirm_with_wrong_secret_reverts() {
    let (token, escrow, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    let commitment = d.derive_commitment(SECRET, addr('seller'), token, AMOUNT, 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .confirm_with_secret(commitment, 'wrongsecret');
}

#[test]
fn test_private_buyer_disputes_with_secret_and_refund_to_helper() {
    let (token, escrow, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    let commitment = d.derive_commitment(SECRET, addr('seller'), token, AMOUNT, 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .open_dispute_with_secret(commitment, SECRET, 'evidence1');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .get_order(commitment);
    assert(order.status == STATUS_DISPUTED, 'disputed via secret');
    as_caller(escrow, 'arbiter');
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .resolve_dispute(commitment, 10000);
    // Full refund returns to the helper (payer of record) plus dust.
    assert(balance(token, helper) == AMOUNT.into() + 1, 'refund to helper');
    assert(balance(token, addr('seller')) == 0, 'seller unpaid');
}

#[test]
fn test_private_expiry_refund_returns_to_helper() {
    let (token, escrow, helper) = setup();
    let d = IOwnerzMarketplaceHelperDispatcher { contract_address: helper };
    let commitment = d.derive_commitment(SECRET, addr('seller'), token, AMOUNT, 1);
    invoke_as_pool(helper, SECRET, addr('seller'), 1, AMOUNT, token);
    start_cheat_block_timestamp_global(NOW + WINDOW);
    IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }.refund(commitment);
    assert(balance(token, helper) == AMOUNT.into() + 1, 'expiry refund to helper');
    let order = IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
        .get_order(commitment);
    assert(order.status == STATUS_REFUNDED, 'refunded');
}

#[test]
#[should_panic(expected: 'only owner')]
fn test_rescue_non_owner_reverts() {
    let (token, _, helper) = setup();
    as_caller(helper, 'payer');
    IOwnerzMarketplaceHelperDispatcher { contract_address: helper }.rescue(token, 1, addr('payer'));
}

#[test]
#[should_panic(expected: 'window too small')]
fn test_window_must_exceed_max_dispute_window() {
    start_cheat_block_timestamp_global(NOW);
    deploy(
        "OwnerzMarketplaceHelper",
        array![addr('owner').into(), addr('pool').into(), addr('escrow').into(), 604_800],
    );
}
