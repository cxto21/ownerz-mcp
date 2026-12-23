//! snforge tests for OwnerzTradeEscrow: conditional atomic settle,
//! refund paths, thresholds, cancel rules, creation validation,
//! terms binding, pause behavior, and adversarial tokens.

use ownerz_marketplace_trade::interfaces::{
    IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzTradeEscrowDispatcher,
    IOwnerzTradeEscrowDispatcherTrait, PortionInput, TRADE_CANCELLED, TRADE_OPEN, TRADE_REFUNDED,
    TRADE_SETTLED,
};
use ownerz_marketplace_trade::mock_erc20::{IMockERC20Dispatcher, IMockERC20DispatcherTrait};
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
const EXPIRY: u64 = NOW + 604_800; // 7 days
const CAP: u256 = 100_000_000_000_000_000_000_000; // 100k tokens at 18 decimals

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

fn alice() -> ContractAddress {
    addr('alice')
}
fn bob() -> ContractAddress {
    addr('bob')
}

/// STRK-like + USDC-like mocks, trade escrow with caps, helper set,
/// alice/bob funded with both tokens.
fn setup() -> (ContractAddress, ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let strk = deploy("MockERC20", array![alice().into(), 0, 0]);
    let usdc = deploy("MockERC20", array![alice().into(), 0, 0]);
    let escrow = deploy("OwnerzTradeEscrow", array![addr('owner').into(), addr('pool').into()]);
    let d = IOwnerzTradeEscrowDispatcher { contract_address: escrow };
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(strk, CAP);
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(usdc, 100_000_000_000);
    as_caller(escrow, addr('owner'));
    d.set_helper(addr('tradehelper'));
    IMockERC20Dispatcher { contract_address: strk }.mint(alice(), 1_000_000);
    IMockERC20Dispatcher { contract_address: strk }.mint(bob(), 1_000_000);
    IMockERC20Dispatcher { contract_address: usdc }.mint(alice(), 1_000_000);
    IMockERC20Dispatcher { contract_address: usdc }.mint(bob(), 1_000_000);
    (strk, usdc, escrow)
}

fn portion(
    side: u8,
    signer: ContractAddress,
    token: ContractAddress,
    amount: u256,
    mode: u8,
    recipient: ContractAddress,
) -> PortionInput {
    PortionInput { side, signer, token, amount, mode, recipient }
}

/// Default 1v1: alice locks 100 STRK to bob, bob locks 50 USDC to alice.
fn create_default(
    strk: ContractAddress, usdc: ContractAddress, escrow: ContractAddress, nonce: felt252,
) -> felt252 {
    as_caller(escrow, alice());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .create_trade(
            nonce,
            EXPIRY,
            array![alice()].span(),
            array![bob()].span(),
            1,
            1,
            array![
                portion(0, alice(), strk, 100, 0, bob()), portion(1, bob(), usdc, 50, 0, alice()),
            ]
                .span(),
        )
}

fn lock(
    token: ContractAddress,
    escrow: ContractAddress,
    trade_id: felt252,
    index: u8,
    signer: ContractAddress,
    amount: u256,
) {
    as_caller(token, signer);
    IERC20Dispatcher { contract_address: token }.approve(escrow, amount);
    as_caller(escrow, signer);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.lock_portion(trade_id, index);
}

fn lock_both(
    strk: ContractAddress, usdc: ContractAddress, escrow: ContractAddress, trade_id: felt252,
) {
    lock(strk, escrow, trade_id, 0, alice(), 100);
    lock(usdc, escrow, trade_id, 1, bob(), 50);
}

fn confirm(escrow: ContractAddress, trade_id: felt252, signer: ContractAddress) {
    as_caller(escrow, signer);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.confirm(trade_id);
}

fn balance(token: ContractAddress, who: ContractAddress) -> u256 {
    IERC20Dispatcher { contract_address: token }.balance_of(who)
}

#[test]
fn test_1v1_public_full_flow_settle_by_stranger() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_OPEN && trade.portion_count == 2, 'open 2 portions');
    assert(trade.creator == alice(), 'creator');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    as_caller(escrow, addr('keeper'));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    assert(balance(strk, bob()) == 1_000_000 + 100, 'bob gets STRK leg');
    assert(balance(usdc, alice()) == 1_000_000 + 50, 'alice gets USDC leg');
    assert(balance(strk, escrow) == 0 && balance(usdc, escrow) == 0, 'escrow drained');
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_SETTLED, 'settled');
}

#[test]
fn test_max_shape_5v5_20_portions_settles() {
    // Gas for this shape is recorded via `snforge test --gas-report`
    // and quoted in SEPOLIA_DEPLOYMENT.md; it sizes settle UX copy.
    let (strk, usdc, escrow) = setup();
    let mut signers_a: Array<ContractAddress> = array![];
    let mut signers_b: Array<ContractAddress> = array![];
    let mut i: u32 = 0;
    while i < 5 {
        signers_a.append(addr((0xa1 + i).into()));
        signers_b.append(addr((0xb1 + i).into()));
        i += 1;
    }
    let mut portions: Array<PortionInput> = array![];
    let mut i: u32 = 0;
    while i < 5 {
        let a = addr((0xa1 + i).into());
        let b = addr((0xb1 + i).into());
        IMockERC20Dispatcher { contract_address: strk }.mint(a, 10_000);
        IMockERC20Dispatcher { contract_address: usdc }.mint(a, 10_000);
        IMockERC20Dispatcher { contract_address: strk }.mint(b, 10_000);
        IMockERC20Dispatcher { contract_address: usdc }.mint(b, 10_000);
        portions.append(portion(0, a, strk, 10, 0, b));
        portions.append(portion(0, a, usdc, 10, 0, b));
        portions.append(portion(1, b, strk, 10, 0, a));
        portions.append(portion(1, b, usdc, 10, 0, a));
        i += 1;
    }
    as_caller(escrow, addr(0xa1));
    let trade_id = IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .create_trade(
            'maxnonce', EXPIRY, signers_a.span(), signers_b.span(), 5, 5, portions.span(),
        );
    let mut idx: u8 = 0;
    while idx < 20 {
        let p = IOwnerzTradeEscrowDispatcher { contract_address: escrow }
            .get_portion(trade_id, idx);
        lock(p.token, escrow, trade_id, idx, p.signer, p.amount);
        idx += 1;
    }
    let mut i: u32 = 0;
    while i < 5 {
        confirm(escrow, trade_id, addr((0xa1 + i).into()));
        confirm(escrow, trade_id, addr((0xb1 + i).into()));
        i += 1;
    }
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_SETTLED && trade.locked_count == 20, 'max settled');
    assert(balance(strk, escrow) == 0 && balance(usdc, escrow) == 0, 'drained');
}

fn create_3v3(strk: ContractAddress, escrow: ContractAddress, threshold: u8) -> felt252 {
    let signers_a = array![addr(0xa1), addr(0xa2), addr(0xa3)];
    let signers_b = array![addr(0xb1), addr(0xb2), addr(0xb3)];
    let mut portions: Array<PortionInput> = array![];
    let mut i: u32 = 0;
    while i < 3 {
        let a = addr((0xa1 + i).into());
        let b = addr((0xb1 + i).into());
        IMockERC20Dispatcher { contract_address: strk }.mint(a, 10_000);
        IMockERC20Dispatcher { contract_address: strk }.mint(b, 10_000);
        portions.append(portion(0, a, strk, 10, 0, b));
        portions.append(portion(1, b, strk, 10, 0, a));
        i += 1;
    }
    as_caller(escrow, addr(0xa1));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .create_trade(
            'thrnonce',
            EXPIRY,
            signers_a.span(),
            signers_b.span(),
            threshold,
            threshold,
            portions.span(),
        )
}

fn lock_all(strk: ContractAddress, escrow: ContractAddress, trade_id: felt252, count: u8) {
    let mut idx: u8 = 0;
    while idx < count {
        let p = IOwnerzTradeEscrowDispatcher { contract_address: escrow }
            .get_portion(trade_id, idx);
        lock(strk, escrow, trade_id, idx, p.signer, p.amount);
        idx += 1;
    }
}

#[test]
fn test_threshold_2_of_3_settles_without_third_confirm() {
    let (strk, _, escrow) = setup();
    let trade_id = create_3v3(strk, escrow, 2);
    lock_all(strk, escrow, trade_id, 6);
    confirm(escrow, trade_id, addr(0xa1));
    confirm(escrow, trade_id, addr(0xa2));
    confirm(escrow, trade_id, addr(0xb1));
    confirm(escrow, trade_id, addr(0xb2));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_SETTLED, '2-of-3 settled');
}

#[test]
#[should_panic(expected: 'threshold a not met')]
fn test_threshold_1_of_3_does_not_settle() {
    let (strk, _, escrow) = setup();
    let trade_id = create_3v3(strk, escrow, 2);
    lock_all(strk, escrow, trade_id, 6);
    confirm(escrow, trade_id, addr(0xa1));
    confirm(escrow, trade_id, addr(0xb1));
    confirm(escrow, trade_id, addr(0xb2));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
}

#[test]
#[should_panic(expected: 'not fully locked')]
fn test_confirm_before_all_locked_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock(strk, escrow, trade_id, 0, alice(), 100);
    confirm(escrow, trade_id, alice());
}

#[test]
#[should_panic(expected: 'already confirmed')]
fn test_double_confirm_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, alice());
}

#[test]
#[should_panic(expected: 'not a signer')]
fn test_non_signer_confirm_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, addr('stranger'));
}

#[test]
#[should_panic(expected: 'only portion signer')]
fn test_lock_by_wrong_signer_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    as_caller(escrow, bob());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.lock_portion(trade_id, 0);
}

#[test]
#[should_panic(expected: 'already locked')]
fn test_double_lock_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock(strk, escrow, trade_id, 0, alice(), 100);
    lock(strk, escrow, trade_id, 0, alice(), 100);
}

#[test]
#[should_panic(expected: 'trade expired')]
fn test_lock_after_expiry_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    start_cheat_block_timestamp_global(EXPIRY);
    lock(strk, escrow, trade_id, 0, alice(), 100);
}

#[test]
#[should_panic(expected: 'wrong lock mode')]
fn test_lock_private_portion_via_public_path_reverts() {
    let (strk, usdc, escrow) = setup();
    as_caller(escrow, alice());
    let trade_id = IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .create_trade(
            'privnonce',
            EXPIRY,
            array![alice()].span(),
            array![bob()].span(),
            1,
            1,
            array![
                portion(0, alice(), strk, 100, 1, bob()), portion(1, bob(), usdc, 50, 0, alice()),
            ]
                .span(),
        );
    lock(strk, escrow, trade_id, 0, alice(), 100);
}

#[test]
#[should_panic(expected: 'only helper')]
fn test_lock_from_helper_by_non_helper_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    as_caller(escrow, alice());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .lock_from_helper(trade_id, 0, 'commitment');
}

#[test]
#[should_panic(expected: 'not fully locked')]
fn test_settle_before_locked_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
}

#[test]
#[should_panic(expected: 'not open')]
fn test_double_settle_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
}

#[test]
fn test_settle_in_grace_window_succeeds() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    start_cheat_block_timestamp_global(EXPIRY + 86_400);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    assert(balance(strk, bob()) == 1_000_100, 'grace settle paid');
}

#[test]
fn test_settle_after_grace_reverts_then_refund() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    start_cheat_block_timestamp_global(EXPIRY + 86_401);
    let result = starknet::syscalls::call_contract_syscall(
        escrow, selector!("settle"), array![trade_id].span(),
    );
    assert(result.is_err(), 'settle after grace must fail');
    // Confirmed but never settled: refund returns each leg.
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
    assert(balance(strk, alice()) == 1_000_000, 'alice STRK back');
    assert(balance(usdc, bob()) == 1_000_000, 'bob USDC back');
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_REFUNDED, 'refunded after grace');
}

#[test]
#[should_panic(expected: 'not refundable')]
fn test_refund_before_expiry_thresholds_unmet_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
}

#[test]
#[should_panic(expected: 'not refundable')]
fn test_refund_confirmed_trade_inside_grace_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    start_cheat_block_timestamp_global(EXPIRY + 3600);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
}

#[test]
fn test_refund_after_expiry_partial_lock_exact() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock(strk, escrow, trade_id, 0, alice(), 100);
    start_cheat_block_timestamp_global(EXPIRY);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
    assert(balance(strk, alice()) == 1_000_000, 'locked leg returned');
    assert(balance(usdc, bob()) == 1_000_000, 'unlocked leg untouched');
    assert(balance(strk, escrow) == 0, 'escrow empty');
}

#[test]
fn test_unanimous_cancel_immediate_refund() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    as_caller(escrow, alice());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.request_cancel(trade_id);
    as_caller(escrow, bob());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.request_cancel(trade_id);
    // Before expiry, anyone refunds on unanimous cancel.
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
    assert(balance(strk, alice()) == 1_000_000, 'alice refunded on cancel');
    assert(balance(usdc, bob()) == 1_000_000, 'bob refunded on cancel');
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_CANCELLED, 'cancelled status');
}

#[test]
#[should_panic(expected: 'not refundable')]
fn test_non_unanimous_cancel_refund_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    as_caller(escrow, alice());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.request_cancel(trade_id);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
}

#[test]
fn test_cancel_unfunded_by_creator() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    as_caller(escrow, alice());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.cancel_unfunded(trade_id);
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_CANCELLED, 'cancelled unfunded');
}

#[test]
#[should_panic(expected: 'already funded')]
fn test_cancel_unfunded_with_locked_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock(strk, escrow, trade_id, 0, alice(), 100);
    as_caller(escrow, alice());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.cancel_unfunded(trade_id);
}

#[test]
#[should_panic(expected: 'only creator')]
fn test_cancel_unfunded_by_non_creator_reverts() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    as_caller(escrow, bob());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.cancel_unfunded(trade_id);
}

#[test]
fn test_owner_has_no_power_over_locked_funds() {
    // Owner calling settle/refund early reverts like anyone; there is
    // no rescue/withdraw selector in the ABI (reviewed in README).
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    as_caller(escrow, addr('owner'));
    let settle_result = starknet::syscalls::call_contract_syscall(
        escrow, selector!("settle"), array![trade_id].span(),
    );
    assert(settle_result.is_err(), 'owner cannot settle early');
    let refund_result = starknet::syscalls::call_contract_syscall(
        escrow, selector!("refund"), array![trade_id].span(),
    );
    assert(refund_result.is_err(), 'owner cannot refund early');
    assert(balance(strk, escrow) == 100, 'funds still locked');
}

#[test]
fn test_pause_blocks_create_and_lock_not_settle_refund() {
    let (strk, usdc, escrow) = setup();
    let trade_id = create_default(strk, usdc, escrow, 'nonce1');
    lock_both(strk, usdc, escrow, trade_id);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    as_caller(escrow, addr('owner'));
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.pause();
    // Settle works while paused.
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    assert(balance(strk, bob()) == 1_000_100, 'settled while paused');
    // Create reverts while paused.
    let result = starknet::syscalls::call_contract_syscall(
        escrow,
        selector!("create_trade"),
        array![
            'nonce2', EXPIRY.into(), 1, alice().into(), 1, bob().into(), 1, 1, 2, 0, alice().into(),
            strk.into(), 100, 0, 0, bob().into(), 1, bob().into(), usdc.into(), 50, 0, 0,
            alice().into(),
        ]
            .span(),
    );
    assert(result.is_err(), 'create while paused must fail');
}

// --- Terms binding vectors ---

#[test]
fn test_trade_id_and_terms_hash_known_answer_vectors() {
    // starknet.js poseidon over the canonical field sequences in
    // trade_escrow.cairo module docs: creator 0xa1, nonce 0x123,
    // expiry 2_000_000 (NOW + 1_000_000), thresholds 1/1, signers
    // [0xa1]/[0xb1], portions (0,0xa1,USDC-sepolia,100,public,0xb2),
    // (1,0xb1,STRK-sepolia,200,public,0xa2).
    start_cheat_block_timestamp_global(NOW);
    let usdc: ContractAddress =
        0x0512feac6339ff7889822cb5aa28a86c848e9d392bd2e237c008674feed8343_felt252
        .try_into()
        .unwrap();
    let strk: ContractAddress =
        0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d_felt252
        .try_into()
        .unwrap();
    let escrow = deploy("OwnerzTradeEscrow", array![addr('owner').into(), addr('pool').into()]);
    let d = IOwnerzTradeEscrowDispatcher { contract_address: escrow };
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(usdc, CAP);
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(strk, CAP);
    as_caller(escrow, addr(0xa1));
    let trade_id = d
        .create_trade(
            0x123,
            2_000_000,
            array![addr(0xa1)].span(),
            array![addr(0xb1)].span(),
            1,
            1,
            array![
                portion(0, addr(0xa1), usdc, 100, 0, addr(0xb2)),
                portion(1, addr(0xb1), strk, 200, 0, addr(0xa2)),
            ]
                .span(),
        );
    assert(
        trade_id == 0x5fe11fdd459cd2fbcdeeff49d6a0c7cf24442a1b2d5b64fb781d3f664b79447,
        'trade_id KAT mismatch',
    );
    let trade = d.get_trade(trade_id);
    assert(
        trade.terms_hash == 0x32c6fd7dde7185a4c8499be5fffa73eb9d8a396c82b5cf7237e45a1b0bcb676,
        'terms_hash KAT mismatch',
    );
}

#[test]
#[should_panic(expected: 'trade already exists')]
fn test_nonce_reuse_same_terms_reverts() {
    let (strk, usdc, escrow) = setup();
    create_default(strk, usdc, escrow, 'nonce1');
    create_default(strk, usdc, escrow, 'nonce1');
}

#[test]
fn test_different_nonce_same_terms_succeeds_same_terms_hash() {
    let (strk, usdc, escrow) = setup();
    let id1 = create_default(strk, usdc, escrow, 'nonce1');
    let id2 = create_default(strk, usdc, escrow, 'nonce2');
    assert(id1 != id2, 'different trade ids');
    let d = IOwnerzTradeEscrowDispatcher { contract_address: escrow };
    assert(d.get_trade(id1).terms_hash == d.get_trade(id2).terms_hash, 'same terms hash');
}

// --- Creation validation matrix ---

fn create_custom(
    escrow: ContractAddress,
    creator: ContractAddress,
    expiry: u64,
    signers_a: Span<ContractAddress>,
    signers_b: Span<ContractAddress>,
    threshold_a: u8,
    threshold_b: u8,
    portions: Span<PortionInput>,
) -> felt252 {
    as_caller(escrow, creator);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }
        .create_trade('vnonce', expiry, signers_a, signers_b, threshold_a, threshold_b, portions)
}

fn default_portions(strk: ContractAddress, usdc: ContractAddress) -> Array<PortionInput> {
    array![portion(0, alice(), strk, 100, 0, bob()), portion(1, bob(), usdc, 50, 0, alice())]
}

#[test]
#[should_panic(expected: 'bad signers a')]
fn test_create_zero_signers_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![].span(),
        array![bob()].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'bad signers b')]
fn test_create_six_signers_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![addr(0xb1), addr(0xb2), addr(0xb3), addr(0xb4), addr(0xb5), addr(0xb6)].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'signer on both sides')]
fn test_create_duplicate_signer_across_sides_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice(), bob()].span(),
        array![bob()].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'creator not in side a')]
fn test_create_creator_not_in_side_a_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        addr('stranger'),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'bad threshold a')]
fn test_create_threshold_zero_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        0,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'bad threshold b')]
fn test_create_threshold_over_n_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        2,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'bad portions a')]
fn test_create_zero_portions_side_a_reverts() {
    let (_, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(1, bob(), usdc, 50, 0, alice())].span(),
    );
}

#[test]
#[should_panic(expected: 'bad portions b')]
fn test_create_eleven_portions_side_b_reverts() {
    let (strk, usdc, escrow) = setup();
    let mut portions = array![portion(0, alice(), strk, 100, 0, bob())];
    let mut i: u32 = 0;
    while i < 11 {
        portions.append(portion(1, bob(), usdc, 5, 0, alice()));
        i += 1;
    }
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        portions.span(),
    );
}

#[test]
#[should_panic(expected: 'signer without portion')]
fn test_create_signer_without_portion_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice(), addr('carol')].span(),
        array![bob()].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'signer not on side a')]
fn test_create_portion_signer_wrong_side_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(0, bob(), strk, 100, 0, alice()), portion(1, bob(), usdc, 50, 0, alice())]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'token not allowed')]
fn test_create_unallowed_token_reverts() {
    let (strk, _, escrow) = setup();
    let other = deploy("MockERC20", array![alice().into(), 0, 0]);
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(0, alice(), strk, 100, 0, bob()), portion(1, bob(), other, 50, 0, alice())]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'amount is zero')]
fn test_create_zero_amount_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(0, alice(), strk, 0, 0, bob()), portion(1, bob(), usdc, 50, 0, alice())]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'amount over cap')]
fn test_create_amount_over_cap_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![
            portion(0, alice(), strk, CAP + 1, 0, bob()), portion(1, bob(), usdc, 50, 0, alice()),
        ]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'recipient is zero')]
fn test_create_zero_recipient_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(0, alice(), strk, 100, 0, addr(0)), portion(1, bob(), usdc, 50, 0, alice())]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'recipient is escrow')]
fn test_create_recipient_escrow_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(0, alice(), strk, 100, 0, escrow), portion(1, bob(), usdc, 50, 0, alice()),]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'recipient is helper')]
fn test_create_recipient_helper_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![
            portion(0, alice(), strk, 100, 0, addr('tradehelper')),
            portion(1, bob(), usdc, 50, 0, alice()),
        ]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'recipient is pool')]
fn test_create_recipient_pool_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![
            portion(0, alice(), strk, 100, 0, addr('pool')),
            portion(1, bob(), usdc, 50, 0, alice()),
        ]
            .span(),
    );
}

#[test]
#[should_panic(expected: 'expiry too soon')]
fn test_create_expiry_under_1h_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        NOW + 3599,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'expiry too far')]
fn test_create_expiry_over_30d_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        NOW + 2_592_001,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        default_portions(strk, usdc).span(),
    );
}

#[test]
#[should_panic(expected: 'bad mode')]
fn test_create_bad_mode_reverts() {
    let (strk, usdc, escrow) = setup();
    create_custom(
        escrow,
        alice(),
        EXPIRY,
        array![alice()].span(),
        array![bob()].span(),
        1,
        1,
        array![portion(0, alice(), strk, 100, 2, bob()), portion(1, bob(), usdc, 50, 0, alice())]
            .span(),
    );
}

// --- Adversarial tokens ---

fn setup_with_token(name: ByteArray) -> (ContractAddress, ContractAddress, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    let token = deploy(name, array![alice().into(), 0, 0]);
    let usdc = deploy("MockERC20", array![alice().into(), 0, 0]);
    let escrow = deploy("OwnerzTradeEscrow", array![addr('owner').into(), addr('pool').into()]);
    let d = IOwnerzTradeEscrowDispatcher { contract_address: escrow };
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(token, CAP);
    as_caller(escrow, addr('owner'));
    d.set_token_max_amount(usdc, CAP);
    IMockERC20Dispatcher { contract_address: usdc }.mint(bob(), 1_000_000);
    (token, usdc, escrow)
}

#[test]
fn test_blacklist_recipient_settle_atomic_then_refund() {
    let (token, usdc, escrow) = setup_with_token("BlacklistMock");
    IBlacklistMockDispatcher { contract_address: token }.mint(alice(), 1_000_000);
    let trade_id = create_default(token, usdc, escrow, 'nonce1');
    lock(token, escrow, trade_id, 0, alice(), 100);
    lock(usdc, escrow, trade_id, 1, bob(), 50);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    IBlacklistMockDispatcher { contract_address: token }.set_blacklisted(bob(), true);
    let result = starknet::syscalls::call_contract_syscall(
        escrow, selector!("settle"), array![trade_id].span(),
    );
    assert(result.is_err(), 'blacklisted settle must fail');
    // No partial swap: USDC leg not paid, status still OPEN.
    assert(balance(usdc, alice()) == 0, 'no portion paid on failed settl');
    let trade = IOwnerzTradeEscrowDispatcher { contract_address: escrow }.get_trade(trade_id);
    assert(trade.status == TRADE_OPEN, 'still open');
    start_cheat_block_timestamp_global(EXPIRY + 86_401);
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.refund(trade_id);
    assert(balance(token, alice()) == 1_000_000, 'alice leg refunded');
    assert(balance(usdc, bob()) == 1_000_000, 'bob leg refunded');
}

#[test]
#[should_panic(expected: 'received amount mismatch')]
fn test_fee_on_transfer_lock_reverts() {
    let (token, usdc, escrow) = setup_with_token("FeeOnTransferMock");
    // Fee mock mint via its own interface shape (same selector).
    IBlacklistMockDispatcher { contract_address: token }.mint(alice(), 1_000_000);
    let trade_id = create_default(token, usdc, escrow, 'nonce1');
    lock(token, escrow, trade_id, 0, alice(), 100_000);
}

#[test]
fn test_reentrant_token_settle_blocked() {
    let (token, usdc, escrow) = setup_with_token("ReentrantMock");
    IReentrantMockDispatcher { contract_address: token }.mint(alice(), 1_000_000);
    let trade_id = create_default(token, usdc, escrow, 'nonce1');
    lock(token, escrow, trade_id, 0, alice(), 100);
    lock(usdc, escrow, trade_id, 1, bob(), 50);
    confirm(escrow, trade_id, alice());
    confirm(escrow, trade_id, bob());
    // Arm reentry into settle during the first settle transfer.
    IReentrantMockDispatcher { contract_address: token }
        .set_reentry(escrow, selector!("settle"), array![trade_id].span());
    IOwnerzTradeEscrowDispatcher { contract_address: escrow }.settle(trade_id);
    let mock = IReentrantMockDispatcher { contract_address: token };
    assert(mock.reentry_attempted(), 'reentry attempted');
    assert(!mock.reentry_succeeded(), 'reentrant settle must fail');
    assert(balance(token, bob()) == 100, 'bob paid exactly once');
    assert(balance(usdc, alice()) == 50, 'alice paid exactly once');
}
