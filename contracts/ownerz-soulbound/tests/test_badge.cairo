//! snforge tests for OwnerzSoulboundBadge.
//! Run with `snforge test` (see README for toolchain versions).

use ownerz_soulbound::interfaces::{
    IOwnerzSoulboundBadgeDispatcher, IOwnerzSoulboundBadgeDispatcherTrait,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = 1_003_600;
const METADATA: felt252 = 'metadata_hash';
const SALT: felt252 = 'badge_salt';

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn issuer() -> ContractAddress {
    addr('issuer')
}

fn alice() -> ContractAddress {
    addr('alice')
}

fn bob() -> ContractAddress {
    addr('bob')
}

fn setup() -> IOwnerzSoulboundBadgeDispatcher {
    start_cheat_block_timestamp_global(NOW);
    let contract = declare("OwnerzSoulboundBadge").unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@array![]).unwrap_syscall();
    IOwnerzSoulboundBadgeDispatcher { contract_address }
}

fn claim_as(
    badge: IOwnerzSoulboundBadgeDispatcher, who: ContractAddress, max_claims: u64,
) -> u256 {
    cheat_caller_address(badge.contract_address, who, CheatSpan::TargetCalls(1));
    badge.claim(issuer(), METADATA, max_claims, EXPIRY, SALT)
}

#[test]
fn claim_mints_once_per_wallet() {
    let badge = setup();
    let badge_id = badge.badge_id_of(issuer(), METADATA, 10, EXPIRY, SALT);
    assert(!badge.has_badge(alice(), badge_id), 'not claimed yet');
    let token_id = claim_as(badge, alice(), 10);
    assert(token_id == 1, 'first token id');
    assert(badge.owner_of(token_id) == alice(), 'owner is claimer');
    assert(badge.balance_of(alice()) == 1, 'balance');
    assert(badge.total_supply() == 1, 'supply');
    assert(badge.has_badge(alice(), badge_id), 'has badge');
    assert(badge.is_valid(token_id), 'valid');
    assert(badge.badge_claims(badge_id) == 1, 'count');
    assert(badge.token_issuer(token_id) == issuer(), 'issuer recorded');
}

#[test]
#[should_panic(expected: 'BADGE_ALREADY_CLAIMED')]
fn second_claim_same_wallet_reverts() {
    let badge = setup();
    claim_as(badge, alice(), 10);
    claim_as(badge, alice(), 10);
}

#[test]
#[should_panic(expected: 'BADGE_SOLD_OUT')]
fn max_claims_enforced() {
    let badge = setup();
    claim_as(badge, alice(), 1);
    claim_as(badge, bob(), 1);
}

#[test]
#[should_panic(expected: 'BADGE_CLAIM_EXPIRED')]
fn claim_after_expiry_reverts() {
    let badge = setup();
    start_cheat_block_timestamp_global(EXPIRY);
    claim_as(badge, alice(), 10);
}

#[test]
fn badge_stays_valid_after_claim_window() {
    let badge = setup();
    let token_id = claim_as(badge, alice(), 10);
    start_cheat_block_timestamp_global(EXPIRY + 86_400);
    assert(badge.is_valid(token_id), 'proof does not expire');
}

#[test]
#[should_panic(expected: "SOULBOUND: badge cannot be transferred")]
fn transfer_reverts() {
    let badge = setup();
    let token_id = claim_as(badge, alice(), 10);
    cheat_caller_address(badge.contract_address, alice(), CheatSpan::TargetCalls(1));
    badge.transfer_from(alice(), bob(), token_id);
}

#[test]
#[should_panic(expected: "SOULBOUND: badge cannot be approved")]
fn approve_reverts() {
    let badge = setup();
    let token_id = claim_as(badge, alice(), 10);
    cheat_caller_address(badge.contract_address, alice(), CheatSpan::TargetCalls(1));
    badge.approve(bob(), token_id);
}

#[test]
fn issuer_revokes_token() {
    let badge = setup();
    let badge_id = badge.badge_id_of(issuer(), METADATA, 10, EXPIRY, SALT);
    let token_id = claim_as(badge, alice(), 10);
    cheat_caller_address(badge.contract_address, issuer(), CheatSpan::TargetCalls(1));
    badge.revoke(token_id);
    assert(!badge.is_valid(token_id), 'revoked token invalid');
    assert(!badge.has_badge(alice(), badge_id), 'revoked badge not held');
    // Still soulbound in the wallet; revocation is not a burn/transfer.
    assert(badge.owner_of(token_id) == alice(), 'token stays with claimer');
}

#[test]
#[should_panic(expected: 'ONLY_ISSUER')]
fn non_issuer_cannot_revoke_token() {
    let badge = setup();
    let token_id = claim_as(badge, alice(), 10);
    cheat_caller_address(badge.contract_address, bob(), CheatSpan::TargetCalls(1));
    badge.revoke(token_id);
}

#[test]
fn issuer_revokes_whole_badge() {
    let badge = setup();
    let badge_id = badge.badge_id_of(issuer(), METADATA, 10, EXPIRY, SALT);
    let token_id = claim_as(badge, alice(), 10);
    cheat_caller_address(badge.contract_address, issuer(), CheatSpan::TargetCalls(1));
    badge.revoke_badge(METADATA, 10, EXPIRY, SALT);
    assert(!badge.is_valid(token_id), 'badge revoked invalidates token');
    assert(!badge.has_badge(alice(), badge_id), 'badge revoked not held');
}

#[test]
#[should_panic(expected: 'BADGE_REVOKED')]
fn claim_after_badge_revoke_reverts() {
    let badge = setup();
    cheat_caller_address(badge.contract_address, issuer(), CheatSpan::TargetCalls(1));
    badge.revoke_badge(METADATA, 10, EXPIRY, SALT);
    claim_as(badge, alice(), 10);
}

#[test]
fn tampered_terms_are_a_different_badge() {
    let badge = setup();
    let honest = badge.badge_id_of(issuer(), METADATA, 10, EXPIRY, SALT);
    let tampered = badge.badge_id_of(issuer(), METADATA, 1, EXPIRY, SALT);
    assert(honest != tampered, 'terms bound into badge id');
    // Claiming under tampered terms does not consume the honest badge.
    claim_as(badge, alice(), 1);
    assert(!badge.has_badge(alice(), honest), 'honest badge untouched');
    claim_as(badge, alice(), 10);
    assert(badge.has_badge(alice(), honest), 'honest badge claimable');
}

#[test]
#[should_panic(expected: 'BADGE_ISSUER_ZERO')]
fn claim_with_zero_issuer_reverts() {
    let badge = setup();
    let zero: ContractAddress = 0.try_into().unwrap();
    cheat_caller_address(badge.contract_address, alice(), CheatSpan::TargetCalls(1));
    badge.claim(zero, METADATA, 10, EXPIRY, SALT);
}
