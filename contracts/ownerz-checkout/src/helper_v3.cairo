//! OwnerzStrk20HelperV3: STRK20 anonymizer (helper) contract that deposits
//! pool-withdrawn funds into the beneficiary-bound Ownerz checkout escrow
//! v2, binding the beneficiary without any operator pre-registration.
//!
//! Why v3 exists: helper v2 requires the helper owner (operator) to call
//! `register_beneficiary(intent_commitment, beneficiary)` before every
//! private payment. That is one operator transaction, with gas and
//! latency, per private quote, which does not scale to external-tool
//! payments where the beneficiary is the tool creator and differs per
//! quote. V3 removes the registration transaction entirely.
//!
//! Binding design (atomic preimage reveal):
//!   intent_commitment =
//!     poseidon('OWNERZ_INTENT_V3', secret, beneficiary, token, amount)
//! The backend generates a fresh single-use `secret` per intent/quote,
//! stores the commitment, and hands the payer wallet actions whose invoke
//! calldata is `[secret, beneficiary, token, amount, openNoteId]`. The
//! pool calls `privacy_invoke` in the same transaction that withdraws
//! `amount + 1` atomic units to this helper; the helper derives the
//! commitment on-chain from the revealed preimage and escrows `amount`
//! under that commitment with exactly that beneficiary. Nobody can pay
//! under a quote's commitment with a different beneficiary, token, or
//! amount: changing any of them derives a different, unrelated
//! commitment, so a redirected or reduced payment can neither steal the
//! payout nor cheaply burn (grief) the real quote. The operator never
//! registers anything and holds no per-quote transaction.
//!
//! Secret handling, stated plainly: the secret is revealed in invoke
//! calldata and becomes public in the settled transaction. That is safe
//! only under three rules, all enforced off-chain by the backend:
//! - The secret is a fresh random value per intent (at least 31 bytes,
//!   felt252-safe), never reused across intents, quotes, or networks.
//! - Knowledge of the secret is never an authorization credential. The
//!   backend must not issue credits, access tokens, or releases based on
//!   presenting the secret; verification stays receipt + escrow event +
//!   authenticated payer/quote matching, exactly as in v2.
//! - The secret travels only inside the authenticated payer's wallet
//!   actions. It must never appear in a shareable pay URL, because anyone
//!   holding it before payment could settle the quote themselves. Even
//!   then they could only pay the exact amount to the exact beneficiary
//!   (front-running a payment benefits the payer and creator; it cannot
//!   redirect or reduce it), but the backend would still have to sort out
//!   who paid, so treat the secret as payer-session material until the
//!   transaction settles.
//!
//! Pattern (atomic, one transaction, orchestrated by the privacy pool):
//!   pool withdraws `amount + 1` input tokens to this helper
//!   -> pool calls `privacy_invoke(secret, beneficiary, token, amount,
//!      note_id)`
//!   -> helper derives the commitment, approves the escrow, and calls
//!      `pay_from_helper(commitment, token, amount, expiry, beneficiary)`
//!   -> helper returns one 1-atomic-unit `OpenNoteDeposit` for `note_id`
//!      (the pool rejects zero-amount open-note deposits, so the extra
//!      atomic unit returns to the payer's open note as dust; net cost to
//!      the payer is still `amount`).
//!
//! Honest limits, unchanged from v2: token, amount, beneficiary, timing,
//! helper, checkout, and commitment on the pool -> helper -> escrow leg
//! are public. Only the payer's identity inside the pool stays hidden.
//! Do not market this as hiding the amount, the beneficiary, the timing,
//! or the fact that a payment happened. The beneficiary was already
//! public in v2 (escrow `PaymentReceived` event); v3 additionally puts it
//! in invoke calldata, which reveals nothing the escrow event did not.
//!
//! Security notes:
//! - Only the pinned pool address from the constructor may call
//!   `privacy_invoke`. Pool and checkout addresses are immutable: if
//!   either changes, deploy a new helper and re-authorize it in the
//!   escrow with `set_helper`. Switching the escrow helper from v2 to v3
//!   orphans any unclaimed v2 commitments, so pending private intents
//!   must expire or settle before the switch.
//! - `claimed[commitment]` is set before any external call and is never
//!   cleared: one commitment can fund the escrow exactly once. The escrow
//!   enforces the same exactly-once rule under the same key.
//! - A payment with a wrong secret/beneficiary/token/amount is not an
//!   error this contract can detect: it derives some other commitment
//!   and escrows under it, exactly like a public `pay` with an arbitrary
//!   intent hash. The backend simply never verifies or authorizes it,
//!   and the escrow refund path returns it to this helper after expiry.
//!   Operators must never authorize a release without a matching quote.
//! - The helper should hold no idle balance. `rescue` exists only to
//!   recover escrow refunds (which return to the helper as payer of
//!   record) and stray transfers; it is owner-only and therefore part of
//!   the same trust assumption as the escrow operator.
//! - Wallet acceptance of the five-felt invoke calldata and the pool
//!   screening policy for a new helper address must be proven on Sepolia
//!   with a real wallet before mainnet reliance. Unaudited.

#[starknet::contract]
pub mod OwnerzStrk20HelperV3 {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2Dispatcher,
        IOwnerzCheckoutV2DispatcherTrait, IOwnerzStrk20HelperV3, OWNERZ_INTENT_V3_TAG,
        OpenNoteDeposit,
    };

    #[storage]
    struct Storage {
        owner: ContractAddress,
        pool: ContractAddress,
        checkout: ContractAddress,
        expiry_window_secs: u64,
        paused: bool,
        claimed: Map<felt252, bool>,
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

    /// Same shape as helper v1/v2 so existing receipt verification parses
    /// it unchanged: keys `[selector, intent_commitment]`, data
    /// `[token, amount]`. The beneficiary is in the escrow event.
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
    impl OwnerzStrk20HelperV3Impl of IOwnerzStrk20HelperV3<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            secret: felt252,
            beneficiary: ContractAddress,
            token: ContractAddress,
            amount: u128,
            note_id: felt252,
        ) -> Span<OpenNoteDeposit> {
            // Pinned pool caller check: nobody else may drive this entry
            // point, not even the owner. A direct call from a user account
            // would otherwise let them fake a "private" payment record
            // with public funds under a real quote's commitment.
            assert(get_caller_address() == self.pool.read(), 'only pool');
            assert(!self.paused.read(), 'paused');
            assert(secret != 0, 'secret is zero');
            assert_nonzero(beneficiary, 'beneficiary is zero');
            assert_nonzero(token, 'token is zero');
            assert(amount > 0, 'amount is zero');
            // A beneficiary of the helper, escrow, or pool would trap the
            // payout inside the payment machinery (release would pay the
            // machinery, recoverable only by owner rescue). Reject it at
            // payment time instead of discovering it at release time.
            assert(beneficiary != get_contract_address(), 'beneficiary is helper');
            assert(beneficiary != self.checkout.read(), 'beneficiary is checkout');
            assert(beneficiary != self.pool.read(), 'beneficiary is pool');

            let intent_commitment = derive_commitment(secret, beneficiary, token, amount);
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

        fn derive_commitment(
            self: @ContractState,
            secret: felt252,
            beneficiary: ContractAddress,
            token: ContractAddress,
            amount: u128,
        ) -> felt252 {
            derive_commitment(secret, beneficiary, token, amount)
        }

        fn intent_tag(self: @ContractState) -> felt252 {
            OWNERZ_INTENT_V3_TAG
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

    /// Canonical v3 commitment. Field order is part of the protocol: the
    /// backend must compute `poseidon([tag, secret, beneficiary, token,
    /// amount])` with exactly these felts (amount as one u128 felt).
    fn derive_commitment(
        secret: felt252, beneficiary: ContractAddress, token: ContractAddress, amount: u128,
    ) -> felt252 {
        poseidon_hash_span(
            array![OWNERZ_INTENT_V3_TAG, secret, beneficiary.into(), token.into(), amount.into(),]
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
