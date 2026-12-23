//! snforge tests for OwnerzTradeHelper (STRK20 privacy_invoke locking
//! a private trade portion). Pool caller cheated; pool withdraw leg
//! simulated by funding the helper with `amount + 1`.

use ownerz_marketplace_trade::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzTradeEscrowDispatcher,
    IOwnerzTradeEscrowDispatcherTrait, IOwnerzTradeHelperDispatcher,
    IOwnerzTradeHelperDispatcherTrait, PortionInput, TRADE_SETTLED,
};
use ownerz_marketplace_trade::mock_erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = NOW + 604_800;
const SECRET: felt252 = 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd;
const CAP: u256 = 100_000_000_000_000_000_000_000;

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

fn as_caller(contract: ContractAddress, who: ContractAddress) {
    cheat_caller_address(contract, who, CheatSpan::TargetCalls(1));
}

/// Trade: alice private portion 100 STRK -> bob; bob public 50 USDC
/// -> alice. Helper authorized and funded with 101 STRK.
fn setup() -> (ContractAddress, ContractAddress, ContractAddress, ContractAddress, felt252) {
    start_cheat_block_timestamp_global(NOW);
    let strk = deploy("MockERC20", array![addr('alice').into(), 0, 0]);
    let usdc = deploy("MockERC20", array![addr('alice').into(), 0, 0]);
    let escrow = deploy("OwnerzTradeEscrow", array![addr('owner').into(), addr('pool').into()]);
    let helper = deploy(
        "OwnerzTradeHelper", array![addr('owner').into(), addr('pool').into(), escrow.into()],
    );
    let d = IOwnerzTradeEscrowDispatcher { contract_address: escrow };
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(strk, CAP);
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(usdc, CAP);
    as_caller(escrow, addr('owner'));
    d.set_helper(helper);
    IMockERC20Dispatcher { contract_address: strk }.mint(helper, 101);
    IMockERC20Dispatcher { contract_address: usdc }.mint(addr('bob'), 1_000_000);
    as_caller(escrow, addr('alice'));
    let trade_id = d
        .create_trade(
            'privnonce',
            EXPIRY,
            array![addr('alice')].span(),
            array![addr('bob')].span(),
            1,
            1,
            array![
                PortionInput {
                    side: 0,
                    signer: addr('alice'),
                    token: strk,
                    amount: 100,
                    mode: 1,
                    recipient: addr('bob'),
                },
                PortionInput {
                    side: 1,
                    signer: addr('bob'),
                    token: usdc,
                    amount: 50,
                    mode: 0,
                    recipient: addr('alice'),
                },
            ]
                .span(),
        );
    (strk, usdc, escrow, helper, trade_id)
}

fn invoke_as_pool(
    helper: ContractAddress, trade_id: felt252, index: u8, token: ContractAddress, amount: u128,
) -> Span<ownerz_marketplace_trade::interfaces::OpenNoteDeposit> {
    as_caller(helper, addr('pool'));
    IOwnerzTradeHelperDispatcher { contract_address: helper }
        .privacy_invoke(SECRET, trade_id, index, token, amount, 'note_1')
}

fn balance(token: ContractAddress, who: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(who)
}

#[test]
fn test_commitment_known_answer_vector() {
    // starknet.js poseidon(['OWNERZ_TRADE_V1', secret, 0xabc, 1,
    // USDC-sepolia, 5_000_000]).
    let (_, _, _, helper, _) = setup();
    let d = IOwnerzTradeHelperDispatcher { contract_address: helper };
    assert(d.trade_tag() == 'OWNERZ_TRADE_V1', 'tag mismatch');
    let token: ContractAddress =
        0x0512feac6339ff7889822cb5aa28a86c848e9d392bd2e237c008674feed8343_felt252
        .try_into()
        .unwrap();
    assert(
        d
            .derive_commitment(
                SECRET, 0xabc, 1, token, 5_000_000,
            ) == 0x47bc125de35de2f5401764ad0e7219e8f309d3bb4d5143a4616bb60dd2f13b9,
        'commitment KAT mismatch',
    );
}

#[test]
fn test_private_portion_locks_and_settles_publicly() {
    let (strk, usdc, escrow, helper, trade_id) = setup();
    let deposits = invoke_as_pool(helper, trade_id, 0, strk, 100);
    assert(deposits.len() == 1 && (*deposits.at(0)).amount == 1, 'dust deposit');
    assert(balance(strk, helper) == 1, 'helper holds dust');
    assert(balance(strk, escrow) == 100, 'escrow holds portion');
    let portion = IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .get_portion(trade_id, 0);
    assert(portion.locked && portion.depositor == helper, 'depositor is helper');
    // Bob locks public leg, both confirm, stranger settles.
    as_caller(usdc, addr('bob'));
    IERC20Dispatcher { contract_address: usdc }.approve(escrow, 50);
    as_caller(escrow, addr('bob'));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.lock_portion(trade_id, 1);
    as_caller(escrow, addr('alice'));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.confirm(trade_id);
    as_caller(escrow, addr('bob'));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.confirm(trade_id);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    assert(balance(strk, addr('bob')) == 100, 'recipient paid publicly');
    assert(balance(usdc, addr('alice')) == 50, 'alice paid');
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_SETTLED, 'settled');
}

#[test]
#[should_panic(expected: 'commitment claimed')]
fn test_replay_reverts() {
    let (strk, _, _, helper, trade_id) = setup();
    invoke_as_pool(helper, trade_id, 0, strk, 100);
    IMockERC20Dispatcher { contract_address: strk }.mint(helper, 101);
    invoke_as_pool(helper, trade_id, 0, strk, 100);
}

#[test]
#[should_panic(expected: 'only pool')]
fn test_direct_invoke_reverts() {
    let (strk, _, _, helper, trade_id) = setup();
    as_caller(helper, addr('alice'));
    IOwnerzTradeHelperDispatcher { contract_address: helper }
        .privacy_invoke(SECRET, trade_id, 0, strk, 100, 'note_1');
}

#[test]
#[should_panic(expected: 'amount mismatch')]
fn test_wrong_amount_reverts() {
    let (strk, _, _, helper, trade_id) = setup();
    invoke_as_pool(helper, trade_id, 0, strk, 99);
}

#[test]
#[should_panic(expected: 'token mismatch')]
fn test_wrong_token_reverts() {
    let (_, usdc, _, helper, trade_id) = setup();
    invoke_as_pool(helper, trade_id, 0, usdc, 100);
}

#[test]
#[should_panic(expected: 'portion not private')]
fn test_public_portion_via_helper_reverts() {
    let (_, usdc, _, helper, trade_id) = setup();
    invoke_as_pool(helper, trade_id, 1, usdc, 50);
}

#[test]
#[should_panic(expected: 'trade expired')]
fn test_lock_after_trade_expiry_reverts() {
    let (strk, _, _, helper, trade_id) = setup();
    start_cheat_block_timestamp_global(EXPIRY);
    invoke_as_pool(helper, trade_id, 0, strk, 100);
}

#[test]
fn test_private_portion_refund_returns_to_helper() {
    let (strk, _, escrow, helper, trade_id) = setup();
    invoke_as_pool(helper, trade_id, 0, strk, 100);
    start_cheat_block_timestamp_global(EXPIRY);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
    assert(balance(strk, helper) == 101, 'refund to helper incl dust');
    assert(balance(strk, escrow) == 0, 'escrow empty');
}

#[test]
#[should_panic(expected: 'paused')]
fn test_paused_blocks_invoke() {
    let (strk, _, _, helper, trade_id) = setup();
    as_caller(helper, addr('owner'));
    IOwnerzTradeHelperDispatcher { contract_address: helper }.pause();
    invoke_as_pool(helper, trade_id, 0, strk, 100);
}
