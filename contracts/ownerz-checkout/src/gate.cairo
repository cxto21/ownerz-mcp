//! OwnerzGateAnonymizer: STRK20 anonymizer (helper) contract that proves a
//! shielded-token threshold (the gate token is a constructor parameter:
//! one anonymizer instance per token, e.g. STRK and USDC) for token-gated private channels.
//!
//! Pattern (atomic, one transaction, orchestrated by the privacy pool):
//!   pool withdraws exactly `amount` of the gate token to this contract
//!   -> pool calls `privacy_invoke(challenge_felt, token, amount, note_id)`
//!   -> this contract emits `GateCleared` and approves the pool
//!   -> this contract returns one `OpenNoteDeposit` of the full `amount`
//!      for `note_id`, so the pool returns the threshold to a shielded note
//!
//! Capital mobilisation, not a balance proof: exactly the threshold leaves
//! the user's shielded notes, passes through this contract in public view,
//! and returns to a shielded note in the same transaction. It reveals the
//! threshold, the timing, and the challenge; never the total shielded
//! balance, the notes, or the wallet. Borrowed capital satisfies the gate,
//! and with immediate return the same capital can clear many challenges
//! sequentially: clearance is bearer, not subject-bound. The
//! `subject_pseudonym` field therefore carries the challenge itself until a
//! subject-bound clearing path (pool `ComputeAndInvoke`) reaches wallets.
//! Do not market this as hiding the threshold or the timing, and never ask
//! for a viewing key to strengthen it.
//!
//! Security notes:
//! - Only the pinned pool address from the constructor may call
//!   `privacy_invoke`. The owner, pool, and gate token addresses are
//!   immutable (no setters, no ownership transfer): if any of them changes,
//!   deploy a new anonymizer and reconfigure the verifier. Immutability
//!   removes owner-key redirection of in-flight clearances; the owner key
//!   can only pause new clearances and rescue stray funds.
//! - Only the gate token pinned at construction is accepted. A clearance in any other token
//!   can never emit `GateCleared`.
//! - `claimed[challenge]` is set before any external call and is never
//!   cleared: one challenge clears exactly once, even across pool retries or
//!   a second proof for the same challenge. The off-chain verifier also
//!   rejects a reused transaction hash (defense in depth).
//! - The held balance must equal `amount` exactly. Unlike the checkout
//!   helper there is no dust leg: the full amount returns to the open note,
//!   so any idle stray balance blocks clearance instead of silently
//!   inflating (or being swept into) a threshold proof. The owner drains
//!   stray funds with `rescue`; a blocked clearance is an operational
//!   signal, not a state to paper over. Note the pool withdraws to this
//!   contract earlier in the same transaction, so an exact balance is the
//!   only healthy state at invoke time.
//! - `challenge_felt` is derived off-chain (the backend binds channel,
//!   member seat, threshold, and a nonce into it); this contract never sees
//!   the channel, the member, or any secret. Binding a clearance to a real
//!   Ownerz challenge is an off-chain verifier check on the `GateCleared`
//!   event: keys `[selector, challenge]`, data
//!   `[threshold_low, threshold_high, subject_pseudonym]`.

#[starknet::contract]
pub mod OwnerzGateAnonymizer {
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzGateAnonymizer, OpenNoteDeposit,
    };

    #[storage]
    struct Storage {
        owner: ContractAddress,
        pool: ContractAddress,
        gate_token: ContractAddress,
        paused: bool,
        claimed: Map<felt252, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        GateCleared: GateCleared,
        Paused: Paused,
        Unpaused: Unpaused,
        Rescued: Rescued,
    }

    /// Clearance proof read by the off-chain verifier. Serializes as keys
    /// `[selector, challenge]` and data
    /// `[threshold_low, threshold_high, subject_pseudonym]`.
    /// `subject_pseudonym` equals `challenge` in this bearer version: it
    /// identifies the clearance, not a subject, and must not be treated as
    /// one-seat-per-person evidence.
    #[derive(Drop, starknet::Event)]
    pub struct GateCleared {
        #[key]
        pub challenge: felt252,
        pub threshold: u256,
        pub subject_pseudonym: felt252,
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
        gate_token: ContractAddress,
    ) {
        assert_nonzero(owner, 'owner is zero');
        assert_nonzero(pool, 'pool is zero');
        assert_nonzero(gate_token, 'token is zero');
        self.owner.write(owner);
        self.pool.write(pool);
        self.gate_token.write(gate_token);
        self.paused.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzGateAnonymizerImpl of IOwnerzGateAnonymizer<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            challenge_felt: felt252,
            token: ContractAddress,
            amount: u128,
            note_id: felt252,
        ) -> Span<OpenNoteDeposit> {
            // Pinned pool caller check: nobody else may drive this entry
            // point, not even the owner. A direct call from a user account
            // would otherwise let them fake a shielded-threshold clearance
            // with public funds under someone else's challenge.
            assert(get_caller_address() == self.pool.read(), 'only pool');
            assert(!self.paused.read(), 'paused');
            assert(challenge_felt != 0, 'challenge is zero');
            // Gate token pinned at construction (STRK instance, USDC instance,
            // ...): a threshold mobilised in any other token proves nothing
            // about this gate.
            assert(token == self.gate_token.read(), 'token not gate token');
            assert(amount > 0, 'amount is zero');
            assert(!self.claimed.read(challenge_felt), 'challenge claimed');
            // Anti-double-claim: consume the challenge before touching the
            // token. Any later failure reverts the whole pool transaction,
            // including this write.
            self.claimed.write(challenge_felt, true);

            let amount_u256: u256 = amount.into();
            let erc20 = IERC20Dispatcher { contract_address: token };
            // Exact held balance: the pool withdrew exactly `amount` to
            // this contract earlier in the same transaction and the full
            // amount returns to the open note, so the healthy balance is
            // `amount` and nothing else. Less means a misconfigured pool
            // leg; more means idle stray funds, which block clearance
            // until the owner rescues them rather than letting a proof
            // ride on funds that were already sitting here.
            assert(erc20.balance_of(get_contract_address()) == amount_u256, 'held not exact');

            self
                .emit(
                    GateCleared {
                        challenge: challenge_felt,
                        threshold: amount_u256,
                        // Bearer clearance: the pseudonym is the challenge
                        // itself, not a subject identifier.
                        subject_pseudonym: challenge_felt,
                    },
                );

            // Approve the pool to pull the full amount back into the
            // shielded open note. The pool asserts open-note deposits are
            // non-zero, which `amount > 0` already guarantees.
            assert(erc20.approve(self.pool.read(), amount_u256), 'approve pool failed');
            array![OpenNoteDeposit { note_id, token, amount }].span()
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn token(self: @ContractState) -> ContractAddress {
            self.gate_token.read()
        }

        fn is_claimed(self: @ContractState, challenge_felt: felt252) -> bool {
            self.claimed.read(challenge_felt)
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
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
