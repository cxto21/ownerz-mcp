//! OwnerzStrk20HelperV2: STRK20 anonymizer (helper) contract that deposits
//! pool-withdrawn funds into the Ownerz checkout escrow.
//!
//! Pattern (atomic, one transaction, orchestrated by the privacy pool):
//!   pool withdraws input tokens to this helper
//!   -> pool calls `privacy_invoke(intent_commitment, token, amount, note_id)`
//!   -> helper approves the escrow and calls `pay_from_helper`
//!   -> helper returns one zero-amount `OpenNoteDeposit` for `note_id`
//!
//! The wallet pairs every invoke with an open note (the classic
//! withdraw + OPEN transfer + invoke shape); Ready rejects an invoke
//! without one as INVALID_REQUEST_PAYLOAD. The pool contract asserts
//! every open-note deposit amount is non-zero
//! (`_deposit_to_open_note`: `assert(amount.is_non_zero(), ZERO_AMOUNT)`
//! in starkware-libs/starknet-privacy), so a zero fill can never settle.
//! The withdraw therefore carries `amount + 1` atomic units: `amount`
//! goes to escrow and exactly 1 atomic unit returns to the payer's open
//! note as dust. Net cost to the payer is still `amount`. The amount
//! and token are public on this leg (the
//! pool -> helper -> escrow transfers are visible); only the payer's
//! identity inside the pool stays hidden. Do not market this as hiding the
//! amount, the timing, or the fact that a payment happened.
//!
//! Security notes:
//! - Only the pinned pool address from the constructor may call
//!   `privacy_invoke`. The pool and checkout addresses are immutable: if
//!   either changes, deploy a new helper and re-authorize it in the escrow
//!   with `set_helper`. Immutability removes a whole class of owner-key
//!   redirection attacks against in-flight private payments.
//! - `claimed[intent_commitment]` is set before any external call and is
//!   never cleared: one commitment can fund the escrow exactly once, even
//!   across pool retries or a second proof for the same intent. The escrow
//!   enforces the same exactly-once rule under the same key (defense in
//!   depth if the helper is ever replaced).
//! - The commitment is `poseidon(tag, secret)` derived off-chain; the
//!   secret never goes on-chain and this contract never sees it. Binding a
//!   commitment to a real Ownerz intent is an off-chain backend check the
//!   operator performs before releasing escrowed funds.
//! - The helper should hold no idle balance. `rescue` exists only to
//!   recover escrow refunds (which return to the helper as payer of
//!   record) and stray transfers; it is owner-only and therefore part of
//!   the same trust assumption as the escrow operator.

#[starknet::contract]
pub mod OwnerzStrk20HelperV2 {
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2Dispatcher,
        IOwnerzCheckoutV2DispatcherTrait, IOwnerzStrk20HelperV2, OpenNoteDeposit,
    };

    #[storage]
    struct Storage {
        owner: ContractAddress,
        pool: ContractAddress,
        checkout: ContractAddress,
        expiry_window_secs: u64,
        paused: bool,
        claimed: Map<felt252, bool>,
        beneficiaries: Map<felt252, ContractAddress>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        PrivatePaymentReceived: PrivatePaymentReceived,
        ExpiryWindowUpdated: ExpiryWindowUpdated,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
        Rescued: Rescued,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PrivatePaymentReceived {
        #[key]
        pub intent_commitment: felt252,
        pub token: ContractAddress,
        pub amount: u128,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ExpiryWindowUpdated {
        pub old_window_secs: u64,
        pub new_window_secs: u64,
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
        checkout: ContractAddress,
        expiry_window_secs: u64,
    ) {
        assert_nonzero(owner, 'owner is zero');
        assert_nonzero(pool, 'pool is zero');
        assert_nonzero(checkout, 'checkout is zero');
        assert(expiry_window_secs > 0, 'window is zero');
        // Bounded window (30 days, matching the escrow expiry cap): the
        // refund path must open in bounded time, and timestamp + window
        // can never overflow.
        assert(expiry_window_secs <= 2_592_000, 'window too large');
        self.owner.write(owner);
        self.pool.write(pool);
        self.checkout.write(checkout);
        self.expiry_window_secs.write(expiry_window_secs);
        self.paused.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzStrk20HelperV2Impl of IOwnerzStrk20HelperV2<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            intent_commitment: felt252,
            token: ContractAddress,
            amount: u128,
            note_id: felt252,
        ) -> Span<OpenNoteDeposit> {
            // Pinned pool caller check: nobody else may drive this entry
            // point, not even the owner. A direct call from a user account
            // would otherwise let them fake a "private" payment record
            // with public funds under someone else's commitment.
            assert(get_caller_address() == self.pool.read(), 'only pool');
            assert(!self.paused.read(), 'paused');
            assert(intent_commitment != 0, 'commitment is zero');
            assert_nonzero(token, 'token is zero');
            assert(amount > 0, 'amount is zero');
            assert(!self.claimed.read(intent_commitment), 'commitment claimed');
            // Anti-double-claim: consume the commitment before touching
            // the token or the escrow. Any later failure reverts the whole
            // pool transaction, including this write.
            self.claimed.write(intent_commitment, true);

            let amount_u256: u256 = amount.into();
            let erc20 = IERC20Dispatcher { contract_address: token };
            // The pool withdrew `amount + 1` to this helper earlier in the
            // same transaction: `amount` for escrow plus 1 atomic unit of
            // dust that fills the open note (the pool rejects zero-amount
            // open-note deposits). Checking the balance guards against a
            // misconfigured pool/token pair silently escrowing less than
            // the commitment promises; idle pre-existing balance is an
            // operational error the owner drains with rescue.
            assert(
                erc20.balance_of(get_contract_address()) >= amount_u256 + 1, 'insufficient held',
            );
            let checkout = self.checkout.read();
            assert(erc20.approve(checkout, amount_u256), 'approve failed');
            let expiry = get_block_timestamp() + self.expiry_window_secs.read();
            let beneficiary = self.beneficiaries.read(intent_commitment);
            assert_nonzero(beneficiary, 'beneficiary not registered');
            IOwnerzCheckoutV2Dispatcher { contract_address: checkout }
                .pay_from_helper(intent_commitment, token, amount_u256, expiry, beneficiary);

            self.emit(PrivatePaymentReceived { intent_commitment, token, amount });

            // Fill the wallet-paired open note with exactly 1 atomic unit
            // of dust back to the payer and approve the pool to pull it:
            // the pool asserts open-note deposits are non-zero, and the
            // escrow holds the real `amount`.
            assert(erc20.approve(self.pool.read(), 1), 'approve pool failed');
            array![OpenNoteDeposit { note_id, token, amount: 1 }].span()
        }

        fn register_beneficiary(
            ref self: ContractState, intent_commitment: felt252, beneficiary: ContractAddress,
        ) {
            self.assert_owner();
            assert(intent_commitment != 0, 'commitment is zero');
            assert_nonzero(beneficiary, 'beneficiary is zero');
            assert(!self.claimed.read(intent_commitment), 'commitment claimed');
            let existing = self.beneficiaries.read(intent_commitment);
            assert(
                existing == zero_address() || existing == beneficiary, 'beneficiary already bound',
            );
            self.beneficiaries.write(intent_commitment, beneficiary);
        }

        fn beneficiary_of(self: @ContractState, intent_commitment: felt252) -> ContractAddress {
            self.beneficiaries.read(intent_commitment)
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn checkout(self: @ContractState) -> ContractAddress {
            self.checkout.read()
        }

        fn expiry_window_secs(self: @ContractState) -> u64 {
            self.expiry_window_secs.read()
        }

        fn is_claimed(self: @ContractState, intent_commitment: felt252) -> bool {
            self.claimed.read(intent_commitment)
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }

        fn set_expiry_window(ref self: ContractState, window_secs: u64) {
            self.assert_owner();
            assert(window_secs > 0, 'window is zero');
            assert(window_secs <= 2_592_000, 'window too large');
            let old_window_secs = self.expiry_window_secs.read();
            self.expiry_window_secs.write(window_secs);
            self.emit(ExpiryWindowUpdated { old_window_secs, new_window_secs: window_secs });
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

    fn zero_address() -> ContractAddress {
        0_felt252.try_into().unwrap()
    }

    fn assert_nonzero(address: ContractAddress, message: felt252) {
        assert(address != zero_address(), message);
    }
}
