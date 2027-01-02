//! OwnerzStrk20HelperV4: STRK20 anonymizer (helper) contract that deposits
//! pool-withdrawn funds into the beneficiary-bound Ownerz checkout escrow
//! v2, binding the beneficiary without any operator pre-registration.
//!
//! Helper v4 adds an accounted idle balance. The helper records the
//! idle balance for each token. `privacy_invoke` checks the exact
//! settlement amount. The held balance equals the accounted idle
//! balance plus `amount` plus one. The pool contribution is `amount`
//! plus one in the same transaction. Idle funds stay separate from
//! the settlement amount. An escrow refund of a private payment
//! returns to the helper as payer of record. The refund then forms
//! part of the held idle balance. `sync_idle` records the held
//! balance. `sweep_idle` moves the held balance to the owner. See
//! "Idle accounting" below. Helper v3 stays unchanged so the deployed
//! class stays reproducible from source. Rotate with a new v4
//! deployment plus `set_helper` in the escrow.
//!
//! V4 keeps the v3 invoke calldata, the v3 commitment tag, and the v3
//! event shape. The Worker quote code and the receipt check do not
//! change for v4. Only the configured helper address changes.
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
//! under that commitment with exactly that beneficiary. A payment
//! with a different beneficiary, token, or amount derives a different
//! commitment. That payment does not settle the quote. The operator
//! never registers anything and holds no per-quote transaction.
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
//!   holding it before payment could settle the quote. That payment
//!   still pays the exact amount to the exact beneficiary. The
//!   backend would still have to record who paid. Treat the secret
//!   as payer-session material until the transaction settles.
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
//! Idle accounting (the v4 change):
//! - `accounted_idle[token]` is the idle balance the helper has on
//!   record for that token. It starts at 0. At v4 deployment the live
//!   helper idle balance is 0 for USDC and STRK on both networks, so
//!   0 is the true start value. If a future deployment starts with a
//!   non-zero idle balance, call `sync_idle` or `sweep_idle` for that
//!   token before the first payment.
//! - `privacy_invoke` asserts the exact equality
//!   `balance_of(helper) == accounted_idle[token] + amount + 1`.
//!   In a payment the pool withdraw leg adds `amount + 1` to the
//!   idle balance, so the equality holds and the escrow amount comes
//!   from the withdraw leg. The idle part stays in the helper.
//! - Accounting invariant. Let `I` be the held idle balance before
//!   the pool contribution. Let `C` be the accounted idle balance.
//!   Let `W` be the pool contribution in the invoke token. Let `A`
//!   be the escrow amount. The check is `I + W == C + A + 1`. The
//!   equation gives `A == W - 1 + (I - C)`. The payer net cost in
//!   the pool is `W - 1`. The 1 unit of dust returns in the open
//!   note. When `C == I`, the escrow amount equals the net cost
//!   exactly. The idle balance stays in the helper.
//! - `sync_idle(token)` is permissionless. It records the held
//!   balance in `accounted_idle[token]`. It emits `IdleSynced`. A
//!   refund return or another transfer changes the held balance. The
//!   next payment in that token then reverts. Any caller can run
//!   `sync_idle` or `sweep_idle` before that payment.
//! - `sweep_idle(token)` is permissionless. It sends the full current
//!   balance to the owner and sets `accounted_idle[token]` to the
//!   balance after the transfer. The recipient is always the owner.
//!   A sweep is a separate
//!   transaction from a pool payment, and a pool payment is atomic,
//!   so a sweep can only move idle funds. It cannot move the
//!   `amount + 1` of a payment in flight: ordered before the pool
//!   transaction it moves only idle funds and the payment still
//!   passes with `C == 0`; ordered after it, the dust is already
//!   pulled by the pool and only idle funds remain.
//! - `rescue` stays owner-only. After the transfer it sets
//!   `accounted_idle[token]` to the balance after the rescue, so the
//!   invariant `C == I` holds after a rescue of any size.
//! - Operations runbook. An ERC20 transfer to the helper runs no
//!   helper code. The accounted idle balance therefore updates only
//!   at `sync_idle`, `sweep_idle`, or `rescue`. Operations watch for
//!   escrow refunds to the helper. After a refund returns, operations
//!   call `sweep_idle` for that token. The sweep moves the held
//!   balance to the owner. `sync_idle` is the alternative when the
//!   funds must stay in the helper. Run the sweep or the sync before
//!   the next payment in that token. `sweep_idle` needs no owner key.
//!   A keeper can run the sweep.
//! - Small transfer bound. A transfer of 1 atomic unit makes
//!   `I == C + 1`. Payments in that token then revert until a sync
//!   or a sweep. Both calls are permissionless. A sweep moves the
//!   held balance to the owner.
//! - Fee-on-transfer tokens: if the withdraw leg nets less than
//!   `amount + 1`, the balance is below the exact sum and the invoke
//!   reverts. If the escrow leg nets less than `amount`, the escrow
//!   exact-delta check reverts. Do not configure such tokens.
//! - Overflow: `amount` is `u128`, so `amount + 1` fits in `u256`
//!   with room to spare. `accounted_idle + amount + 1` uses checked
//!   `u256` addition. An overflow panics and reverts the transaction.
//!   The sum cannot wrap to a small value.
//!
//! Security notes:
//! - Only the pinned pool address from the constructor may call
//!   `privacy_invoke`. Pool and checkout addresses are immutable: if
//!   either changes, deploy a new helper and re-authorize it in the
//!   escrow with `set_helper`. Switching the escrow helper orphans
//!   any unclaimed commitments on the old helper, so pending private
//!   intents must expire or settle before the switch. Receipt checks
//!   for old intents must keep the old helper address on record.
//! - `claimed[commitment]` is set before any external call and is never
//!   cleared: one commitment can fund the escrow exactly once. The escrow
//!   enforces the same exactly-once rule under the same key.
//! - A payment with a wrong secret/beneficiary/token/amount is not an
//!   error this contract can detect: it derives some other commitment
//!   and escrows under it, exactly like a public `pay` with an arbitrary
//!   intent hash. The backend simply never verifies or authorizes it,
//!   and the escrow refund path returns it to this helper after expiry.
//!   Operators must never authorize a release without a matching quote.
//! - The helper should hold no idle balance for long. `sweep_idle`
//!   recovers escrow refunds (which return to the helper as payer of
//!   record) and other transfers to the owner without an owner key.
//!   `rescue` stays owner-only for a partial amount or a recipient
//!   other than the owner, and is part of the same trust assumption
//!   as the escrow operator.
//! - Reentrancy: `claimed[commitment]` is set before the first
//!   external call. A token callback that reenters `privacy_invoke`
//!   fails the pool-only check, because the caller is the token. A
//!   callback that calls `sync_idle` mid-invoke sets the accounted
//!   idle to the full in-flight balance, so the exact check then
//!   fails and the whole transaction reverts. A callback that calls
//!   `sweep_idle` mid-invoke moves the balance to the owner, so the
//!   escrow leg then fails and the whole transaction reverts. Both
//!   paths fail closed and move no funds.
//! - Wallet acceptance of the five-felt invoke calldata and the pool
//!   screening policy for a new helper address must be proven on Sepolia
//!   with a real wallet before mainnet reliance.

#[starknet::contract]
pub mod OwnerzStrk20HelperV4 {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2Dispatcher,
        IOwnerzCheckoutV2DispatcherTrait, IOwnerzStrk20HelperV4, OWNERZ_INTENT_V3_TAG,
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
        // Idle balance on record per token. A missing entry reads as
        // 0, which is the true idle balance at deployment. See the
        // idle accounting notes at the top of this file.
        accounted_idle: Map<ContractAddress, u256>,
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
        IdleSynced: IdleSynced,
        IdleSwept: IdleSwept,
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

    #[derive(Drop, starknet::Event)]
    pub struct IdleSynced {
        #[key]
        pub token: ContractAddress,
        pub accounted_idle: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct IdleSwept {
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
    impl OwnerzStrk20HelperV4Impl of IOwnerzStrk20HelperV4<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            secret: felt252,
            beneficiary: ContractAddress,
            token: ContractAddress,
            amount: u128,
            note_id: felt252,
        ) -> Span<OpenNoteDeposit> {
            // Pinned pool caller check: nobody else may drive this entry
            // point, not even the owner. A direct call from a user
            // account could record a private payment with public
            // funds under a quote commitment.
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
            // Exact held balance. The pool withdrew `amount + 1` to
            // this helper earlier in the same transaction: `amount`
            // for escrow plus 1 atomic unit of dust that fills the
            // open note (the pool rejects zero-amount open-note
            // deposits). The balance must equal the accounted idle
            // balance plus `amount + 1`, with no slack in either
            // direction. A held balance above the sum means the
            // record does not match the held balance. A held balance
            // below the sum means the pool contribution netted less
            // than `amount + 1`, as a fee-on-transfer token does.
            // Both cases revert. See the
            // idle accounting notes at the top of this file.
            // `amount` is u128, so `amount + 1` cannot overflow u256.
            // The full sum uses checked u256 addition and panics on
            // overflow instead of wrapping.
            let accounted_idle = self.accounted_idle.read(token);
            assert(
                erc20.balance_of(get_contract_address()) == accounted_idle + amount_u256 + 1,
                'held not exact',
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

        fn accounted_idle(self: @ContractState, token: ContractAddress) -> u256 {
            self.accounted_idle.read(token)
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

        fn sync_idle(ref self: ContractState, token: ContractAddress) {
            // Permissionless by design. The call records the held
            // balance in the accounted idle balance. Call it after a
            // refund returns or another transfer arrives. Call it
            // before the next payment in that token.
            assert_nonzero(token, 'token is zero');
            let balance = IERC20Dispatcher { contract_address: token }
                .balance_of(get_contract_address());
            self.accounted_idle.write(token, balance);
            self.emit(IdleSynced { token, accounted_idle: balance });
        }

        fn sweep_idle(ref self: ContractState, token: ContractAddress) {
            // Permissionless by design. The full held balance goes
            // to the owner. No owner key is needed for the sweep
            // after a refund returns. A sweep is a separate
            // transaction from a pool
            // payment, so it can only move idle funds. See the idle
            // accounting notes at the top of this file.
            assert_nonzero(token, 'token is zero');
            let erc20 = IERC20Dispatcher { contract_address: token };
            let balance = erc20.balance_of(get_contract_address());
            let recipient = self.owner.read();
            if balance > 0 {
                let ok = erc20.transfer(recipient, balance);
                assert(ok, 'transfer failed');
            }
            // Record the balance after the transfer, not zero by
            // assumption. A fee-on-transfer token debits the full
            // amount, so the result is 0. A token that debits less
            // leaves a remainder that stays on record.
            let balance_after = erc20.balance_of(get_contract_address());
            self.accounted_idle.write(token, balance_after);
            self.emit(IdleSwept { token, recipient, amount: balance });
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
            let erc20 = IERC20Dispatcher { contract_address: token };
            let ok = erc20.transfer(recipient, amount);
            assert(ok, 'transfer failed');
            // Keep the invariant after a rescue of any size. Record
            // the balance after the transfer. A checked subtract of
            // the rescued amount from the old record would be wrong
            // when the record was stale before the rescue.
            let balance_after = erc20.balance_of(get_contract_address());
            self.accounted_idle.write(token, balance_after);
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
