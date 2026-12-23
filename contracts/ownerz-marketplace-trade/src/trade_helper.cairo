//! OwnerzTradeHelper: STRK20 anonymizer (helper) that locks one
//! private OwnerzTradeEscrow portion from shielded funds.
//!
//! Binding design (atomic preimage reveal, helper v3 pattern):
//!   commitment =
//!     poseidon('OWNERZ_TRADE_V1', secret, trade_id, portion_index,
//!              token, amount)
//! The secret is generated per portion and delivered only inside that
//! signer's authenticated session / sign link. Invoke calldata order
//! is `[secret, trade_id, portion_index, token, amount, openNoteId]`.
//! Before approving anything, the helper reads the stored portion from
//! the escrow and asserts token, amount, private mode, and unlocked
//! state match the invoke, so a mismatched private payment reverts
//! (funds stay shielded) instead of locking wrong terms or spending
//! stray helper balance. The escrow independently reads token, amount,
//! and recipient from the stored portion, never from calldata.
//!
//! Pattern: pool withdraws `amount + 1` to this helper -> pool calls
//! `privacy_invoke` -> helper approves the escrow and calls
//! `lock_from_helper(trade_id, portion_index, commitment)` -> helper
//! returns one 1-atomic-unit `OpenNoteDeposit`. No expiry window is
//! needed here: the trade's own expiry governs, and `lock_from_helper`
//! reverts after it (the whole pool transaction reverts).
//!
//! Honest limits: private mode hides WHO funded a portion. Token,
//! amount, recipient, timing, and settle/refund transfers are public;
//! the counterparty necessarily sees amounts, and payout to a public
//! recipient is linkable to the lock. Claim only "payer hidden on
//! funding", never "private trade". Refunds of private portions return
//! to this helper as depositor of record; owner `rescue` plus manual
//! re-shield is the support path. Pool and escrow are immutable;
//! wallet acceptance of the six-felt invoke must be proven on Sepolia
//! with a real wallet. Unaudited.

#[starknet::contract]
pub mod OwnerzTradeHelper {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzTradeEscrowDispatcher,
        IOwnerzTradeEscrowDispatcherTrait, IOwnerzTradeHelper, MODE_PRIVATE, OWNERZ_TRADE_V1_TAG,
        OpenNoteDeposit,
    };

    #[storage]
    struct Storage {
        owner: ContractAddress,
        pool: ContractAddress,
        escrow: ContractAddress,
        paused: bool,
        claimed: Map<felt252, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        PrivatePortionLocked: PrivatePortionLocked,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
        Rescued: Rescued,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PrivatePortionLocked {
        #[key]
        pub commitment: felt252,
        #[key]
        pub trade_id: felt252,
        pub portion_index: u8,
        pub token: ContractAddress,
        pub amount: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct OwnershipTransferred {
        pub old_owner: ContractAddress,
        pub new_owner: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Paused {
        pub by: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Unpaused {
        pub by: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Rescued {
        #[key]
        pub token: ContractAddress,
        #[key]
        pub recipient: ContractAddress,
        pub amount: u256,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        pool: ContractAddress,
        escrow: ContractAddress,
    ) {
        assert_nonzero(owner, 'owner is zero');
        assert_nonzero(pool, 'pool is zero');
        assert_nonzero(escrow, 'escrow is zero');
        self.owner.write(owner);
        self.pool.write(pool);
        self.escrow.write(escrow);
        self.paused.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzTradeHelperImpl of IOwnerzTradeHelper<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            secret: felt252,
            trade_id: felt252,
            portion_index: u8,
            token: ContractAddress,
            amount: u128,
            note_id: felt252,
        ) -> Span<OpenNoteDeposit> {
            assert(get_caller_address() == self.pool.read(), 'only pool');
            assert(!self.paused.read(), 'paused');
            assert(secret != 0, 'secret is zero');
            assert(trade_id != 0, 'trade is zero');
            assert_nonzero(token, 'token is zero');
            assert(amount > 0, 'amount is zero');

            let commitment = derive_commitment(secret, trade_id, portion_index, token, amount);
            assert(!self.claimed.read(commitment), 'commitment claimed');
            self.claimed.write(commitment, true);

            // Verify against the stored portion before touching funds:
            // the invoke must fund exactly the portion it names.
            let escrow = self.escrow.read();
            let escrow_dispatcher = IOwnerzTradeEscrowDispatcher { contract_address: escrow };
            let portion = escrow_dispatcher.get_portion(trade_id, portion_index);
            assert(portion.mode == MODE_PRIVATE, 'portion not private');
            assert(!portion.locked, 'already locked');
            assert(portion.token == token, 'token mismatch');
            let amount_u256: u256 = amount.into();
            assert(portion.amount == amount_u256, 'amount mismatch');

            let erc20 = IERC20Dispatcher { contract_address: token };
            assert(
                erc20.balance_of(get_contract_address()) >= amount_u256 + 1, 'insufficient held',
            );
            assert(erc20.approve(escrow, amount_u256), 'approve failed');
            escrow_dispatcher.lock_from_helper(trade_id, portion_index, commitment);

            self.emit(PrivatePortionLocked { commitment, trade_id, portion_index, token, amount });

            assert(erc20.approve(self.pool.read(), 1), 'approve pool failed');
            array![OpenNoteDeposit { note_id, token, amount: 1 }].span()
        }

        fn derive_commitment(
            self: @ContractState,
            secret: felt252,
            trade_id: felt252,
            portion_index: u8,
            token: ContractAddress,
            amount: u128,
        ) -> felt252 {
            derive_commitment(secret, trade_id, portion_index, token, amount)
        }

        fn trade_tag(self: @ContractState) -> felt252 {
            OWNERZ_TRADE_V1_TAG
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn escrow(self: @ContractState) -> ContractAddress {
            self.escrow.read()
        }

        fn is_claimed(self: @ContractState, commitment: felt252) -> bool {
            self.claimed.read(commitment)
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }

        fn transfer_ownership(ref self: ContractState, new_owner: ContractAddress) {
            self.assert_owner();
            assert_nonzero(new_owner, 'owner is zero');
            let old_owner = self.owner.read();
            self.owner.write(new_owner);
            self.emit(OwnershipTransferred { old_owner, new_owner });
        }

        fn pause(ref self: ContractState) {
            self.assert_owner();
            self.paused.write(true);
            self.emit(Paused { by: get_caller_address() });
        }

        fn unpause(ref self: ContractState) {
            self.assert_owner();
            self.paused.write(false);
            self.emit(Unpaused { by: get_caller_address() });
        }

        fn rescue(
            ref self: ContractState,
            token: ContractAddress,
            amount: u256,
            recipient: ContractAddress,
        ) {
            self.assert_owner();
            assert_nonzero(token, 'token is zero');
            assert_nonzero(recipient, 'recipient is zero');
            assert(amount > 0, 'amount is zero');
            let ok = IERC20Dispatcher { contract_address: token }.transfer(recipient, amount);
            assert(ok, 'transfer failed');
            self.emit(Rescued { token, recipient, amount });
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn assert_owner(self: @ContractState) {
            assert(get_caller_address() == self.owner.read(), 'only owner');
        }
    }

    /// Canonical commitment: `poseidon([tag, secret, trade_id,
    /// portion_index, token, amount])`, amount as one u128 felt.
    fn derive_commitment(
        secret: felt252, trade_id: felt252, portion_index: u8, token: ContractAddress, amount: u128,
    ) -> felt252 {
        poseidon_hash_span(
            array![
                OWNERZ_TRADE_V1_TAG, secret, trade_id, portion_index.into(), token.into(),
                amount.into(),
            ]
                .span(),
        )
    }

    fn zero_address() -> ContractAddress {
        0_felt252.try_into().unwrap()
    }

    fn assert_nonzero(address: ContractAddress, message: felt252) {
        assert(address != zero_address(), message);
    }
}
