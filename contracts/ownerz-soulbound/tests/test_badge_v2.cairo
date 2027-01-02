//! snforge tests for OwnerzSoulboundBadgeV2 signed issuer terms.
//! Run with `snforge test` (see README for toolchain versions).

use core::poseidon::poseidon_hash_span;
use ownerz_soulbound::interfaces::{
    IOwnerzSoulboundBadgeV2Dispatcher, IOwnerzSoulboundBadgeV2DispatcherTrait,
    IOwnerzSoulboundBadgeV2SafeDispatcher, IOwnerzSoulboundBadgeV2SafeDispatcherTrait,
};
use snforge_std::{
    CheatSpan, ContractClassTrait, DeclareResultTrait, cheat_caller_address, declare,
    start_cheat_block_timestamp_global, start_cheat_chain_id_global,
};
use starknet::{ContractAddress, SyscallResultTrait};

const NOW: u64 = 1_000_000;
const EXPIRY: u64 = 1_003_600;
const METADATA: felt252 = 'metadata_hash';
const SALT: felt252 = 'badge_salt';
const ISSUER_SECRET: felt252 = 'issuer_test_secret';
const OTHER_SECRET: felt252 = 'other_test_secret';

fn addr(value: felt252) -> ContractAddress {
    value.try_into().unwrap()
}

fn alice() -> ContractAddress {
    addr('alice')
}

fn bob() -> ContractAddress {
    addr('bob')
}

fn deploy(name: ByteArray, calldata: Array<felt252>) -> ContractAddress {
    let contract = declare(name).unwrap_syscall().contract_class();
    let (contract_address, _) = contract.deploy(@calldata).unwrap_syscall();
    contract_address
}

/// Deploy the badge and the mock issuer account. The issuer address is
/// the mock account address.
fn setup() -> (IOwnerzSoulboundBadgeV2Dispatcher, ContractAddress) {
    start_cheat_block_timestamp_global(NOW);
    start_cheat_chain_id_global('SN_SEPOLIA');
    let badge_address = deploy("OwnerzSoulboundBadgeV2", array![]);
    let issuer = deploy("MockBadgeIssuerAccount", array![ISSUER_SECRET]);
    (IOwnerzSoulboundBadgeV2Dispatcher { contract_address: badge_address }, issuer)
}

/// Make a mock signature for a terms hash. Only a caller with the
/// secret can make this value.
fn sign(secret: felt252, terms_hash: felt252) -> Array<felt252> {
    array![poseidon_hash_span(array![secret, terms_hash].span())]
}

fn valid_signature(
    badge: IOwnerzSoulboundBadgeV2Dispatcher, issuer: ContractAddress, max_claims: u64,
) -> Array<felt252> {
    let terms_hash = badge.issuer_terms_hash(issuer, METADATA, max_claims, EXPIRY, SALT);
    sign(ISSUER_SECRET, terms_hash)
}

fn claim_as(
    badge: IOwnerzSoulboundBadgeV2Dispatcher,
    who: ContractAddress,
    issuer: ContractAddress,
    max_claims: u64,
    signature: Array<felt252>,
) -> u256 {
    cheat_caller_address(badge.contract_address, who, CheatSpan::TargetCalls(1));
    badge.claim(issuer, METADATA, max_claims, EXPIRY, SALT, signature.span())
}

fn claim_valid(
    badge: IOwnerzSoulboundBadgeV2Dispatcher,
    who: ContractAddress,
    issuer: ContractAddress,
    max_claims: u64,
) -> u256 {
    let signature = valid_signature(badge, issuer, max_claims);
    claim_as(badge, who, issuer, max_claims, signature)
}

#[test]
fn terms_hash_matches_snip12_formula() {
    let (badge, issuer) = setup();
    // Independent recomputation of the SNIP-12 formula. The type hash
    // values are Starknet keccak values of the type strings in
    // badge_v2.cairo. The TypeScript side builds the same typed data.
    let domain_hash = poseidon_hash_span(
        array![
            0x1ff2f602e42168014d405a94f75e8a93d640751d71d16311266e140d8b0a210, 'Ownerz Badge',
            '2', 'SN_SEPOLIA', '1',
        ]
            .span(),
    );
    let message_hash = poseidon_hash_span(
        array![
            0x11997bf5260d54f1d769d77bc112d92623d3f368678b834133385b022f89613,
            'OWNERZ_BADGE_V2', badge.contract_address.into(), issuer.into(), METADATA, 10,
            EXPIRY.into(), SALT,
        ]
            .span(),
    );
    let expected = poseidon_hash_span(
        array!['StarkNet Message', domain_hash, issuer.into(), message_hash].span(),
    );
    let actual = badge.issuer_terms_hash(issuer, METADATA, 10, EXPIRY, SALT);
    assert(actual == expected, 'terms hash formula');
    // The badge id binds the chain id and the contract address too.
    let expected_id = poseidon_hash_span(
        array![
            'OWNERZ_BADGE_V2', 'SN_SEPOLIA', badge.contract_address.into(), issuer.into(),
            METADATA, 10, EXPIRY.into(), SALT,
        ]
            .span(),
    );
    assert(badge.badge_id_of(issuer, METADATA, 10, EXPIRY, SALT) == expected_id, 'badge id');
}

#[test]
fn valid_issuer_signature_claims() {
    let (badge, issuer) = setup();
    let badge_id = badge.badge_id_of(issuer, METADATA, 10, EXPIRY, SALT);
    let token_id = claim_valid(badge, alice(), issuer, 10);
    assert(token_id == 1, 'first token id');
    assert(badge.owner_of(token_id) == alice(), 'owner is claimer');
    assert(badge.token_issuer(token_id) == issuer, 'issuer recorded');
    assert(badge.has_badge(alice(), badge_id), 'has badge');
    assert(badge.is_valid(token_id), 'valid');
    assert(badge.badge_claims(badge_id) == 1, 'count');
}

#[test]
#[should_panic(expected: 'BADGE_ISSUER_SIGNATURE_INVALID')]
fn claim_reverts_without_valid_issuer_signature() {
    // The claim gives an empty issuer signature. The claim reverts.
    let (badge, issuer) = setup();
    claim_as(badge, alice(), issuer, 10, array![]);
}

#[test]
#[should_panic(expected: 'BADGE_ISSUER_SIGNATURE_INVALID')]
fn claim_reverts_with_signature_from_other_secret() {
    let (badge, issuer) = setup();
    let terms_hash = badge.issuer_terms_hash(issuer, METADATA, 10, EXPIRY, SALT);
    let signature = sign(OTHER_SECRET, terms_hash);
    claim_as(badge, alice(), issuer, 10, signature);
}

#[test]
fn non_account_issuer_reverts() {
    // The issuer is a deployed contract with no SRC6 entrypoint. The
    // SRC6 call fails and the claim reverts. The safe dispatcher
    // returns the failure. An undeployed issuer address fails the
    // same call on Starknet. snforge cannot simulate that case.
    let (badge, _) = setup();
    let safe = IOwnerzSoulboundBadgeV2SafeDispatcher { contract_address: badge.contract_address };
    cheat_caller_address(badge.contract_address, alice(), CheatSpan::TargetCalls(1));
    let result = safe.claim(
        badge.contract_address, METADATA, 10, EXPIRY, SALT, array![12345].span(),
    );
    assert(result.is_err(), 'non-account issuer must revert');
    assert(badge.total_supply() == 0, 'no token minted');
}

#[test]
#[should_panic(expected: 'BADGE_ISSUER_SIGNATURE_INVALID')]
fn signature_for_other_terms_reverts() {
    let (badge, issuer) = setup();
    // The issuer signed a cap of 11. The claim uses a cap of 10.
    let signature = valid_signature(badge, issuer, 11);
    claim_as(badge, alice(), issuer, 10, signature);
}

#[test]
#[should_panic(expected: 'BADGE_ISSUER_SIGNATURE_INVALID')]
fn signature_for_other_contract_reverts() {
    let (badge, issuer) = setup();
    let other_address = deploy("OwnerzSoulboundBadgeV2", array![]);
    let other = IOwnerzSoulboundBadgeV2Dispatcher { contract_address: other_address };
    let signature = valid_signature(other, issuer, 10);
    claim_as(badge, alice(), issuer, 10, signature);
}

#[test]
#[should_panic(expected: 'BADGE_ISSUER_SIGNATURE_INVALID')]
fn signature_for_other_chain_reverts() {
    let (badge, issuer) = setup();
    start_cheat_chain_id_global('SN_MAIN');
    let signature = valid_signature(badge, issuer, 10);
    start_cheat_chain_id_global('SN_SEPOLIA');
    claim_as(badge, alice(), issuer, 10, signature);
}

#[test]
fn badge_id_differs_by_chain() {
    let (badge, issuer) = setup();
    let sepolia_id = badge.badge_id_of(issuer, METADATA, 10, EXPIRY, SALT);
    start_cheat_chain_id_global('SN_MAIN');
    let mainnet_id = badge.badge_id_of(issuer, METADATA, 10, EXPIRY, SALT);
    assert(sepolia_id != mainnet_id, 'chain bound into badge id');
}

#[test]
#[should_panic(expected: 'BADGE_ALREADY_CLAIMED')]
fn second_claim_same_wallet_reverts() {
    let (badge, issuer) = setup();
    claim_valid(badge, alice(), issuer, 10);
    claim_valid(badge, alice(), issuer, 10);
}

#[test]
#[should_panic(expected: 'BADGE_SOLD_OUT')]
fn max_claims_enforced() {
    let (badge, issuer) = setup();
    claim_valid(badge, alice(), issuer, 1);
    claim_valid(badge, bob(), issuer, 1);
}

#[test]
#[should_panic(expected: 'BADGE_CLAIM_EXPIRED')]
fn claim_after_expiry_reverts() {
    let (badge, issuer) = setup();
    let signature = valid_signature(badge, issuer, 10);
    start_cheat_block_timestamp_global(EXPIRY);
    claim_as(badge, alice(), issuer, 10, signature);
}

#[test]
fn issuer_revokes_token_and_badge() {
    let (badge, issuer) = setup();
    let badge_id = badge.badge_id_of(issuer, METADATA, 10, EXPIRY, SALT);
    let token_id = claim_valid(badge, alice(), issuer, 10);
    cheat_caller_address(badge.contract_address, issuer, CheatSpan::TargetCalls(1));
    badge.revoke(token_id);
    assert(!badge.is_valid(token_id), 'revoked token invalid');
    assert(!badge.has_badge(alice(), badge_id), 'revoked badge not held');
    cheat_caller_address(badge.contract_address, issuer, CheatSpan::TargetCalls(1));
    badge.revoke_badge(METADATA, 10, EXPIRY, SALT);
    assert(!badge.is_valid(token_id), 'badge revoked invalidates token');
}

#[test]
#[should_panic(expected: 'ONLY_ISSUER')]
fn non_issuer_cannot_revoke_token() {
    let (badge, issuer) = setup();
    let token_id = claim_valid(badge, alice(), issuer, 10);
    cheat_caller_address(badge.contract_address, bob(), CheatSpan::TargetCalls(1));
    badge.revoke(token_id);
}

#[test]
#[should_panic(expected: 'BADGE_REVOKED')]
fn claim_after_badge_revoke_reverts() {
    let (badge, issuer) = setup();
    cheat_caller_address(badge.contract_address, issuer, CheatSpan::TargetCalls(1));
    badge.revoke_badge(METADATA, 10, EXPIRY, SALT);
    claim_valid(badge, alice(), issuer, 10);
}

#[test]
#[should_panic(expected: "SOULBOUND: badge cannot be transferred")]
fn transfer_reverts() {
    let (badge, issuer) = setup();
    let token_id = claim_valid(badge, alice(), issuer, 10);
    cheat_caller_address(badge.contract_address, alice(), CheatSpan::TargetCalls(1));
    badge.transfer_from(alice(), bob(), token_id);
}
