//! OwnerzTradeEscrow: conditional atomic swap escrow, Sepolia pilot.
//!
//! Settlement rule, implemented literally: both legs locked before
//! final confirmation; one atomic swap, or timeout refund; never
//! sequential or operator release. There is no operator, no arbiter,
//! no rescue, and no admin withdraw. The owner can only pause new
//! trades/locks, manage token caps, and set the helper. Pause can
//! never trap locked funds: confirm, settle, refund, and cancel
//! always work while paused. If Ownerz disappears mid-trade, expiry
//! refund still works permissionlessly.
//!
//! Data model matches the live trade room bounds exactly: sides a/b,
//! 1-5 signers per side, 1-10 portions per side (at most 20 total),
//! creator is a signer on side a, every signer has at least one
//! portion, expiry 1h-30d. Confirmation thresholds are stored per side
//! (the backend passes n-of-n, unanimous, matching the current
//! product; m-of-n is expressible without a redeploy).
//!
//! Canonical hashing (field order is part of the protocol; amounts as
//! low/high felts, counts and thresholds as single felts):
//!   trade_id = poseidon(['OWNERZ_TRADE_ID_V1', creator, nonce,
//!     expiry, threshold_a, threshold_b, signer_count_a, signers_a...,
//!     signer_count_b, signers_b..., portion_count,
//!     per portion: side, signer, token, amount.low, amount.high,
//!     mode, recipient])
//!   terms_hash = poseidon(['OWNERZ_TRADE_TERMS_V1', expiry,
//!     threshold_a, threshold_b, signer_count_a, signers_a...,
//!     signer_count_b, signers_b..., portion_count, portions...])
//! Contract-derived ids mean the backend cannot register terms the
//! contract did not hash. Round-1 "accept" stays off-chain and gates
//! creation in the backend; locking a portion on-chain is implicit
//! acceptance of the exact stored terms; `confirm` is round 2 over
//! locked funds. If a creator creates different terms than accepted,
//! counterparties simply never lock and expiry refunds the creator's
//! own locked portions: creation alone moves nobody else's money.
//!
//! Confirmation is caller-authenticated by the account transaction
//! itself; there is no `is_valid_signature` relaying in v1 (relayed
//! SNIP-12 gasless confirm is a v2 decision with its own replay
//! domain). Settle transfers per portion without aggregation: bounded
//! at 20, simpler to audit. Any transfer failure reverts the whole
//! settle, so no partial swap can ever happen; a recipient blacklisted
//! by a token issuer can force the expiry-refund outcome instead,
//! which must be stated in trade terms.
//!
//! Sepolia lab, unaudited. Mainnet additionally needs the OTC /
//! intermediation legal read; Sepolia trade does not imply mainnet
//! trade.

#[starknet::contract]
pub mod OwnerzTradeEscrow {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzTradeEscrow, MODE_PRIVATE, MODE_PUBLIC,
        OWNERZ_TRADE_ID_V1_TAG, OWNERZ_TRADE_TERMS_V1_TAG, PortionInput, PortionView,
        TRADE_CANCELLED, TRADE_NONE, TRADE_OPEN, TRADE_REFUNDED, TRADE_SETTLED, TradeView,
    };

    const MAX_SIGNERS_PER_SIDE: u32 = 5;
    const MAX_PORTIONS_PER_SIDE: u32 = 10;
    const MIN_EXPIRY_SECS: u64 = 3_600; // 1 hour
    const MAX_EXPIRY_SECS: u64 = 2_592_000; // 30 days
    /// Settle stays possible this long after expiry when thresholds
    /// were met in time, closing the race where expiry passes between
    /// final confirm and settle and a griefer refunds a confirmed
    /// trade.
    const SETTLE_GRACE_SECS: u64 = 86_400; // 24 hours

    #[derive(Drop, Copy, starknet::Store)]
    pub struct Trade {
        creator: ContractAddress,
        expiry: u64,
        status: u8,
        signer_count_a: u8,
        signer_count_b: u8,
        threshold_a: u8,
        threshold_b: u8,
        portion_count: u8,
        locked_count: u8,
        confirm_count_a: u8,
        confirm_count_b: u8,
        cancel_count: u8,
        terms_hash: felt252,
    }

    #[derive(Drop, Copy, starknet::Store)]
    pub struct Portion {
        side: u8,
        signer: ContractAddress,
        token: ContractAddress,
        amount: u256,
        mode: u8,
        recipient: ContractAddress,
        depositor: ContractAddress,
        locked: bool,
    }

    #[storage]
    struct Storage {
        owner: ContractAddress,
        helper: ContractAddress,
        pool: ContractAddress,
        paused: bool,
        locked: bool,
        trades: Map<felt252, Trade>,
        portions: Map<(felt252, u8), Portion>,
        /// (trade_id, signer) -> 0 none, 1 side a, 2 side b.
        signer_sides: Map<(felt252, ContractAddress), u8>,
        confirmed: Map<(felt252, ContractAddress), bool>,
        cancel_requested: Map<(felt252, ContractAddress), bool>,
        /// Token allowlist + per-portion cap in atomic units; 0 = not
        /// allowed. The backend cap is decimal-string based, this cap
        /// is atomic; both must be set, the contract is authoritative.
        token_max_amounts: Map<ContractAddress, u256>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        TradeCreated: TradeCreated,
        PortionLocked: PortionLocked,
        TradeConfirmed: TradeConfirmed,
        TradeSettled: TradeSettled,
        TradeRefunded: TradeRefunded,
        CancelRequested: CancelRequested,
        TokenMaxAmountUpdated: TokenMaxAmountUpdated,
        HelperUpdated: HelperUpdated,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TradeCreated {
        #[key]
        pub trade_id: felt252,
        #[key]
        pub creator: ContractAddress,
        pub terms_hash: felt252,
        pub expiry: u64,
        pub signer_count_a: u8,
        pub signer_count_b: u8,
        pub threshold_a: u8,
        pub threshold_b: u8,
        pub portion_count: u8,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PortionLocked {
        #[key]
        pub trade_id: felt252,
        pub portion_index: u8,
        pub signer: ContractAddress,
        pub token: ContractAddress,
        pub amount: u256,
        pub mode: u8,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TradeConfirmed {
        #[key]
        pub trade_id: felt252,
        #[key]
        pub signer: ContractAddress,
        pub side: u8,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TradeSettled {
        #[key]
        pub trade_id: felt252,
        pub portion_count: u8,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TradeRefunded {
        #[key]
        pub trade_id: felt252,
        pub locked_count: u8,
        /// 0 = expiry, 1 = settle grace expired, 2 = unanimous cancel
        /// or cancel_unfunded.
        pub reason: u8,
    }

    #[derive(Drop, starknet::Event)]
    pub struct CancelRequested {
        #[key]
        pub trade_id: felt252,
        #[key]
        pub signer: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TokenMaxAmountUpdated {
        #[key]
        pub token: ContractAddress,
        pub max_amount: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct HelperUpdated {
        pub old_helper: ContractAddress,
        pub new_helper: ContractAddress,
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

    #[constructor]
    fn constructor(ref self: ContractState, owner: ContractAddress, pool: ContractAddress) {
        assert_nonzero(owner, 'owner is zero');
        // Pool is stored only so portions cannot name it as recipient
        // (funds paid to the pool outside a note would be trapped).
        assert_nonzero(pool, 'pool is zero');
        self.owner.write(owner);
        self.pool.write(pool);
        self.helper.write(zero_address());
        self.paused.write(false);
        self.locked.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzTradeEscrowImpl of IOwnerzTradeEscrow<ContractState> {
        fn create_trade(
            ref self: ContractState,
            nonce: felt252,
            expiry: u64,
            signers_a: Span<ContractAddress>,
            signers_b: Span<ContractAddress>,
            threshold_a: u8,
            threshold_b: u8,
            portions: Span<PortionInput>,
        ) -> felt252 {
            assert(!self.paused.read(), 'paused');
            let creator = get_caller_address();
            let now = get_block_timestamp();
            assert(expiry >= now + MIN_EXPIRY_SECS, 'expiry too soon');
            assert(expiry <= now + MAX_EXPIRY_SECS, 'expiry too far');
            assert(
                signers_a.len() >= 1 && signers_a.len() <= MAX_SIGNERS_PER_SIDE, 'bad signers a',
            );
            assert(
                signers_b.len() >= 1 && signers_b.len() <= MAX_SIGNERS_PER_SIDE, 'bad signers b',
            );
            assert(threshold_a >= 1 && threshold_a.into() <= signers_a.len(), 'bad threshold a');
            assert(threshold_b >= 1 && threshold_b.into() <= signers_b.len(), 'bad threshold b');
            assert(contains(signers_a, creator), 'creator not in side a');
            assert_no_duplicates(signers_a, signers_b);

            // Portion validation (in memory; nothing written yet).
            let mut count_a: u32 = 0;
            let mut count_b: u32 = 0;
            let mut i: u32 = 0;
            while i < portions.len() {
                let portion = *portions.at(i);
                assert(portion.side == 0 || portion.side == 1, 'bad side');
                assert(portion.mode == MODE_PUBLIC || portion.mode == MODE_PRIVATE, 'bad mode');
                if portion.side == 0 {
                    assert(contains(signers_a, portion.signer), 'signer not on side a');
                    count_a += 1;
                } else {
                    assert(contains(signers_b, portion.signer), 'signer not on side b');
                    count_b += 1;
                }
                let cap = self.token_max_amounts.read(portion.token);
                assert(cap > 0, 'token not allowed');
                assert(portion.amount > 0, 'amount is zero');
                assert(portion.amount <= cap, 'amount over cap');
                assert_nonzero(portion.recipient, 'recipient is zero');
                assert(portion.recipient != get_contract_address(), 'recipient is escrow');
                assert(portion.recipient != self.helper.read(), 'recipient is helper');
                assert(portion.recipient != self.pool.read(), 'recipient is pool');
                i += 1;
            }
            assert(count_a >= 1 && count_a <= MAX_PORTIONS_PER_SIDE, 'bad portions a');
            assert(count_b >= 1 && count_b <= MAX_PORTIONS_PER_SIDE, 'bad portions b');
            assert_every_signer_has_portion(signers_a, portions);
            assert_every_signer_has_portion(signers_b, portions);

            let trade_id = hash_trade(
                OWNERZ_TRADE_ID_V1_TAG,
                creator,
                nonce,
                expiry,
                signers_a,
                signers_b,
                threshold_a,
                threshold_b,
                portions,
                true,
            );
            let existing = self.trades.read(trade_id);
            assert(existing.status == TRADE_NONE, 'trade already exists');
            let terms_hash = hash_trade(
                OWNERZ_TRADE_TERMS_V1_TAG,
                creator,
                nonce,
                expiry,
                signers_a,
                signers_b,
                threshold_a,
                threshold_b,
                portions,
                false,
            );

            let signer_count_a: u8 = signers_a.len().try_into().unwrap();
            let signer_count_b: u8 = signers_b.len().try_into().unwrap();
            let portion_count: u8 = portions.len().try_into().unwrap();
            self
                .trades
                .write(
                    trade_id,
                    Trade {
                        creator,
                        expiry,
                        status: TRADE_OPEN,
                        signer_count_a,
                        signer_count_b,
                        threshold_a,
                        threshold_b,
                        portion_count,
                        locked_count: 0,
                        confirm_count_a: 0,
                        confirm_count_b: 0,
                        cancel_count: 0,
                        terms_hash,
                    },
                );
            let mut s: u32 = 0;
            while s < signers_a.len() {
                self.signer_sides.write((trade_id, *signers_a.at(s)), 1);
                s += 1;
            }
            let mut s: u32 = 0;
            while s < signers_b.len() {
                self.signer_sides.write((trade_id, *signers_b.at(s)), 2);
                s += 1;
            }
            let mut p: u32 = 0;
            while p < portions.len() {
                let portion = *portions.at(p);
                let index: u8 = p.try_into().unwrap();
                self
                    .portions
                    .write(
                        (trade_id, index),
                        Portion {
                            side: portion.side,
                            signer: portion.signer,
                            token: portion.token,
                            amount: portion.amount,
                            mode: portion.mode,
                            recipient: portion.recipient,
                            depositor: zero_address(),
                            locked: false,
                        },
                    );
                p += 1;
            }
            self
                .emit(
                    TradeCreated {
                        trade_id,
                        creator,
                        terms_hash,
                        expiry,
                        signer_count_a,
                        signer_count_b,
                        threshold_a,
                        threshold_b,
                        portion_count,
                    },
                );
            trade_id
        }

        fn lock_portion(ref self: ContractState, trade_id: felt252, portion_index: u8) {
            let caller = get_caller_address();
            let portion = self.portions.read((trade_id, portion_index));
            assert(caller == portion.signer, 'only portion signer');
            self.lock_internal(trade_id, portion_index, caller, MODE_PUBLIC);
        }

        fn lock_from_helper(
            ref self: ContractState, trade_id: felt252, portion_index: u8, commitment: felt252,
        ) {
            let caller = get_caller_address();
            let authorized = self.helper.read();
            assert(authorized != zero_address(), 'helper not set');
            assert(caller == authorized, 'only helper');
            assert(commitment != 0, 'commitment is zero');
            // Token/amount/recipient come from the stored portion,
            // never calldata, so a mismatched private payment reverts
            // instead of locking wrong terms. The commitment is the
            // helper's exactly-once key; it is not re-derived here
            // (the secret never reaches the escrow).
            self.lock_internal(trade_id, portion_index, caller, MODE_PRIVATE);
        }

        fn confirm(ref self: ContractState, trade_id: felt252) {
            let caller = get_caller_address();
            let mut trade = self.trades.read(trade_id);
            assert(trade.status == TRADE_OPEN, 'not open');
            let side = self.signer_sides.read((trade_id, caller));
            assert(side != 0, 'not a signer');
            // The core rule: confirming over unlocked funds is
            // impossible.
            assert(trade.locked_count == trade.portion_count, 'not fully locked');
            assert(get_block_timestamp() < trade.expiry, 'trade expired');
            assert(!self.confirmed.read((trade_id, caller)), 'already confirmed');
            self.confirmed.write((trade_id, caller), true);
            if side == 1 {
                trade.confirm_count_a += 1;
            } else {
                trade.confirm_count_b += 1;
            }
            self.trades.write(trade_id, trade);
            self.emit(TradeConfirmed { trade_id, signer: caller, side: side - 1 });
        }

        fn settle(ref self: ContractState, trade_id: felt252) {
            // Permissionless: recipients were bound at creation and
            // thresholds are on-chain facts. Anyone (a signer, keeper,
            // relayer) can trigger the one atomic outcome.
            let mut trade = self.trades.read(trade_id);
            assert(trade.status == TRADE_OPEN, 'not open');
            assert(trade.locked_count == trade.portion_count, 'not fully locked');
            assert(trade.confirm_count_a >= trade.threshold_a, 'threshold a not met');
            assert(trade.confirm_count_b >= trade.threshold_b, 'threshold b not met');
            assert(get_block_timestamp() <= trade.expiry + SETTLE_GRACE_SECS, 'settle grace over');
            trade.status = TRADE_SETTLED;
            self.trades.write(trade_id, trade);
            self.enter_lock();
            let mut i: u8 = 0;
            while i < trade.portion_count {
                let portion = self.portions.read((trade_id, i));
                let ok = IERC20Dispatcher { contract_address: portion.token }
                    .transfer(portion.recipient, portion.amount);
                assert(ok, 'transfer failed');
                i += 1;
            }
            self.exit_lock();
            self.emit(TradeSettled { trade_id, portion_count: trade.portion_count });
        }

        fn refund(ref self: ContractState, trade_id: felt252) {
            // Permissionless trigger; each locked portion can only
            // return to its recorded depositor (the helper for
            // private portions).
            let mut trade = self.trades.read(trade_id);
            assert(trade.status == TRADE_OPEN, 'not open');
            let now = get_block_timestamp();
            let total_signers = trade.signer_count_a + trade.signer_count_b;
            let thresholds_met = trade.locked_count == trade.portion_count
                && trade.confirm_count_a >= trade.threshold_a
                && trade.confirm_count_b >= trade.threshold_b;
            let reason: u8 = if trade.cancel_count == total_signers {
                2 // unanimous cancel: immediate, thresholds do not apply
            } else if now > trade.expiry + SETTLE_GRACE_SECS {
                1 // confirmed but never settled; grace expired
            } else if now >= trade.expiry && !thresholds_met {
                0
            } else {
                assert(false, 'not refundable');
                0
            };
            trade.status = if reason == 2 {
                TRADE_CANCELLED
            } else {
                TRADE_REFUNDED
            };
            self.trades.write(trade_id, trade);
            self.enter_lock();
            let mut i: u8 = 0;
            while i < trade.portion_count {
                let portion = self.portions.read((trade_id, i));
                if portion.locked {
                    let ok = IERC20Dispatcher { contract_address: portion.token }
                        .transfer(portion.depositor, portion.amount);
                    assert(ok, 'transfer failed');
                }
                i += 1;
            }
            self.exit_lock();
            self.emit(TradeRefunded { trade_id, locked_count: trade.locked_count, reason });
        }

        fn request_cancel(ref self: ContractState, trade_id: felt252) {
            let caller = get_caller_address();
            let mut trade = self.trades.read(trade_id);
            assert(trade.status == TRADE_OPEN, 'not open');
            assert(self.signer_sides.read((trade_id, caller)) != 0, 'not a signer');
            assert(!self.cancel_requested.read((trade_id, caller)), 'already requested');
            self.cancel_requested.write((trade_id, caller), true);
            trade.cancel_count += 1;
            self.trades.write(trade_id, trade);
            self.emit(CancelRequested { trade_id, signer: caller });
        }

        fn cancel_unfunded(ref self: ContractState, trade_id: felt252) {
            let mut trade = self.trades.read(trade_id);
            assert(trade.status == TRADE_OPEN, 'not open');
            assert(get_caller_address() == trade.creator, 'only creator');
            assert(trade.locked_count == 0, 'already funded');
            trade.status = TRADE_CANCELLED;
            self.trades.write(trade_id, trade);
            self.emit(TradeRefunded { trade_id, locked_count: 0, reason: 2 });
        }

        fn get_trade(self: @ContractState, trade_id: felt252) -> TradeView {
            let trade = self.trades.read(trade_id);
            TradeView {
                creator: trade.creator,
                expiry: trade.expiry,
                status: trade.status,
                signer_count_a: trade.signer_count_a,
                signer_count_b: trade.signer_count_b,
                threshold_a: trade.threshold_a,
                threshold_b: trade.threshold_b,
                portion_count: trade.portion_count,
                locked_count: trade.locked_count,
                confirm_count_a: trade.confirm_count_a,
                confirm_count_b: trade.confirm_count_b,
                cancel_count: trade.cancel_count,
                terms_hash: trade.terms_hash,
            }
        }

        fn get_portion(self: @ContractState, trade_id: felt252, portion_index: u8) -> PortionView {
            let portion = self.portions.read((trade_id, portion_index));
            PortionView {
                side: portion.side,
                signer: portion.signer,
                token: portion.token,
                amount: portion.amount,
                mode: portion.mode,
                recipient: portion.recipient,
                depositor: portion.depositor,
                locked: portion.locked,
            }
        }

        fn signer_side(self: @ContractState, trade_id: felt252, signer: ContractAddress) -> u8 {
            self.signer_sides.read((trade_id, signer))
        }

        fn has_confirmed(self: @ContractState, trade_id: felt252, signer: ContractAddress) -> bool {
            self.confirmed.read((trade_id, signer))
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn helper(self: @ContractState) -> ContractAddress {
            self.helper.read()
        }

        fn pool(self: @ContractState) -> ContractAddress {
            self.pool.read()
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }

        fn token_max_amount(self: @ContractState, token: ContractAddress) -> u256 {
            self.token_max_amounts.read(token)
        }

        fn set_token_max_amount(ref self: ContractState, token: ContractAddress, max_amount: u256) {
            self.assert_owner();
            assert_nonzero(token, 'token is zero');
            // 0 disables the token for future trades; existing trades
            // keep their stored portions either way.
            self.token_max_amounts.write(token, max_amount);
            self.emit(TokenMaxAmountUpdated { token, max_amount });
        }

        fn set_helper(ref self: ContractState, new_helper: ContractAddress) {
            self.assert_owner();
            let old_helper = self.helper.read();
            self.helper.write(new_helper);
            self.emit(HelperUpdated { old_helper, new_helper });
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
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn lock_internal(
            ref self: ContractState,
            trade_id: felt252,
            portion_index: u8,
            depositor: ContractAddress,
            expected_mode: u8,
        ) {
            assert(!self.paused.read(), 'paused');
            let mut trade = self.trades.read(trade_id);
            assert(trade.status == TRADE_OPEN, 'not open');
            assert(portion_index < trade.portion_count, 'bad portion index');
            assert(get_block_timestamp() < trade.expiry, 'trade expired');
            let mut portion = self.portions.read((trade_id, portion_index));
            assert(portion.mode == expected_mode, 'wrong lock mode');
            assert(!portion.locked, 'already locked');
            // Effects before interactions.
            portion.locked = true;
            portion.depositor = depositor;
            self.portions.write((trade_id, portion_index), portion);
            trade.locked_count += 1;
            self.trades.write(trade_id, trade);
            let erc20 = IERC20Dispatcher { contract_address: portion.token };
            let balance_before = erc20.balance_of(get_contract_address());
            self.enter_lock();
            let ok = erc20.transfer_from(depositor, get_contract_address(), portion.amount);
            self.exit_lock();
            assert(ok, 'transfer_from failed');
            assert(
                erc20.balance_of(get_contract_address()) == balance_before + portion.amount,
                'received amount mismatch',
            );
            self
                .emit(
                    PortionLocked {
                        trade_id,
                        portion_index,
                        signer: portion.signer,
                        token: portion.token,
                        amount: portion.amount,
                        mode: portion.mode,
                    },
                );
        }

        fn assert_owner(self: @ContractState) {
            assert(get_caller_address() == self.owner.read(), 'only owner');
        }

        fn enter_lock(ref self: ContractState) {
            assert(!self.locked.read(), 'reentrant call');
            self.locked.write(true);
        }

        fn exit_lock(ref self: ContractState) {
            self.locked.write(false);
        }
    }

    fn contains(signers: Span<ContractAddress>, who: ContractAddress) -> bool {
        let mut i: u32 = 0;
        let mut found = false;
        while i < signers.len() {
            if *signers.at(i) == who {
                found = true;
            }
            i += 1;
        }
        found
    }

    fn assert_no_duplicates(signers_a: Span<ContractAddress>, signers_b: Span<ContractAddress>) {
        let mut i: u32 = 0;
        while i < signers_a.len() {
            let signer = *signers_a.at(i);
            assert_nonzero(signer, 'signer is zero');
            assert(!contains(signers_b, signer), 'signer on both sides');
            let mut j: u32 = i + 1;
            while j < signers_a.len() {
                assert(*signers_a.at(j) != signer, 'duplicate signer');
                j += 1;
            }
            i += 1;
        }
        let mut i: u32 = 0;
        while i < signers_b.len() {
            let signer = *signers_b.at(i);
            assert_nonzero(signer, 'signer is zero');
            let mut j: u32 = i + 1;
            while j < signers_b.len() {
                assert(*signers_b.at(j) != signer, 'duplicate signer');
                j += 1;
            }
            i += 1;
        }
    }

    fn assert_every_signer_has_portion(
        signers: Span<ContractAddress>, portions: Span<PortionInput>,
    ) {
        let mut i: u32 = 0;
        while i < signers.len() {
            let signer = *signers.at(i);
            let mut found = false;
            let mut j: u32 = 0;
            while j < portions.len() {
                if (*portions.at(j)).signer == signer {
                    found = true;
                }
                j += 1;
            }
            assert(found, 'signer without portion');
            i += 1;
        }
    }

    /// Canonical trade hashing. With `include_identity`, the field
    /// sequence is the trade_id sequence (creator + nonce included);
    /// without it, the terms_hash sequence. See module docs.
    fn hash_trade(
        tag: felt252,
        creator: ContractAddress,
        nonce: felt252,
        expiry: u64,
        signers_a: Span<ContractAddress>,
        signers_b: Span<ContractAddress>,
        threshold_a: u8,
        threshold_b: u8,
        portions: Span<PortionInput>,
        include_identity: bool,
    ) -> felt252 {
        let mut fields: Array<felt252> = array![tag];
        if include_identity {
            fields.append(creator.into());
            fields.append(nonce);
        }
        fields.append(expiry.into());
        fields.append(threshold_a.into());
        fields.append(threshold_b.into());
        fields.append(signers_a.len().into());
        let mut i: u32 = 0;
        while i < signers_a.len() {
            fields.append((*signers_a.at(i)).into());
            i += 1;
        }
        fields.append(signers_b.len().into());
        let mut i: u32 = 0;
        while i < signers_b.len() {
            fields.append((*signers_b.at(i)).into());
            i += 1;
        }
        fields.append(portions.len().into());
        let mut i: u32 = 0;
        while i < portions.len() {
            let portion = *portions.at(i);
            fields.append(portion.side.into());
            fields.append(portion.signer.into());
            fields.append(portion.token.into());
            fields.append(portion.amount.low.into());
            fields.append(portion.amount.high.into());
            fields.append(portion.mode.into());
            fields.append(portion.recipient.into());
            i += 1;
        }
        poseidon_hash_span(fields.span())
    }

    fn zero_address() -> ContractAddress {
        0_felt252.try_into().unwrap()
    }

    fn assert_nonzero(address: ContractAddress, message: felt252) {
        assert(address != zero_address(), message);
    }
}
