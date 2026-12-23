//! OwnerzMarketplaceEscrow: policy-bound split escrow with a
//! contract-enforced dispute window.
//!
//! Economics are owner-registered policies, never payer-supplied fee
//! terms: a payment snapshots `fee_bps`, the dispute window, and the
//! fee recipient, so later policy or treasury changes only affect
//! future orders. Intended Sepolia policies: file unlock 210 bps
//! (97.9% seller / 2.1% Ownerz, 48h dispute) and contributed tools
//! 2000 bps (80/20, 7d dispute), 1500 bps founding (85/15). Policies
//! are token-agnostic, so per-token policy ids keep `max_amount` caps
//! meaningful across decimals (see SEPOLIA_DEPLOYMENT.md).
//!
//! A payer choosing the wrong `policy_id` produces an order the
//! backend does not recognize and the arbiter never authorizes; the
//! seller delivers only against a backend-verified order (policy,
//! seller, token, amount all checked), so a wrong-policy payment can
//! only sit until expiry refund. It can never auto-settle at the wrong
//! rate, because release requires arbiter authorization (gated by
//! buyer confirmation or the dispute deadline) — never timeout alone.
//!
//! Invariants inherited from checkout escrow v2: checks-effects-
//! interactions, reentrancy lock around every token call, exact
//! balance-delta check on every pull, pause blocks new money in only
//! (never dispute, resolve, execute, or refund), exactly-once terminal
//! transitions, no upgrade key, no admin withdraw. New vs v2: token
//! allowlist, split, dispute state.
//!
//! Sepolia lab, unaudited. Mainnet requires the per-rail owner
//! approval plus legal/audit gates in docs/mainnet-rails-checklist.md.

#[starknet::contract]
pub mod OwnerzMarketplaceEscrow {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzMarketplaceEscrow,
        OWNERZ_MARKET_CONFIRM_V1_TAG, OrderView, PolicyView, STATUS_DISPUTED, STATUS_HELD,
        STATUS_NONE, STATUS_REFUNDED, STATUS_RELEASED, STATUS_RESOLVED,
    };

    /// Fat-finger cap on any policy fee (30%); both live regimes
    /// (2.1% file, 20% tools) fit well under it.
    const MAX_FEE_BPS: u16 = 3000;
    /// Longest dispute window a policy may set (7 days).
    const MAX_DISPUTE_WINDOW_SECS: u64 = 604_800;
    /// Arbiter dispute-resolution SLA: after this, anyone can execute
    /// a full buyer refund, so a lost arbiter key cannot trap disputed
    /// funds forever.
    const ARBITER_SLA_SECS: u64 = 1_209_600; // 14 days
    /// Expiry cap, same as checkout escrow v2 (30 days).
    const MAX_EXPIRY_SECS: u64 = 2_592_000;

    #[derive(Drop, Copy, starknet::Store)]
    pub struct Policy {
        fee_bps: u16,
        dispute_window_secs: u64,
        max_amount: u256,
        active: bool,
    }

    #[derive(Drop, Copy, starknet::Store)]
    pub struct Order {
        payer: ContractAddress,
        seller: ContractAddress,
        fee_recipient: ContractAddress,
        token: ContractAddress,
        amount: u256,
        fee_bps: u16,
        policy_id: u64,
        dispute_deadline: u64,
        expiry: u64,
        status: u8,
        is_private: bool,
        release_authorized: bool,
        buyer_confirmed: bool,
        dispute_opened_at: u64,
        evidence_hash: felt252,
        confirm_hash: felt252,
    }

    #[storage]
    struct Storage {
        owner: ContractAddress,
        arbiter: ContractAddress,
        helper: ContractAddress,
        fee_recipient: ContractAddress,
        paused: bool,
        locked: bool,
        policies: Map<u64, Policy>,
        allowed_tokens: Map<ContractAddress, bool>,
        orders: Map<felt252, Order>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        OrderPaid: OrderPaid,
        DeliveryConfirmed: DeliveryConfirmed,
        ReleaseAuthorized: ReleaseAuthorized,
        SplitExecuted: SplitExecuted,
        DisputeOpened: DisputeOpened,
        DisputeResolved: DisputeResolved,
        OrderRefunded: OrderRefunded,
        PolicyUpdated: PolicyUpdated,
        TokenAllowedUpdated: TokenAllowedUpdated,
        ArbiterUpdated: ArbiterUpdated,
        HelperUpdated: HelperUpdated,
        FeeRecipientUpdated: FeeRecipientUpdated,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
    }

    #[derive(Drop, starknet::Event)]
    pub struct OrderPaid {
        #[key]
        pub order_hash: felt252,
        #[key]
        pub payer: ContractAddress,
        pub seller: ContractAddress,
        pub token: ContractAddress,
        pub amount: u256,
        pub fee_bps: u16,
        pub policy_id: u64,
        pub dispute_deadline: u64,
        pub expiry: u64,
        pub is_private: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct DeliveryConfirmed {
        #[key]
        pub order_hash: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ReleaseAuthorized {
        #[key]
        pub order_hash: felt252,
        #[key]
        pub seller: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct SplitExecuted {
        #[key]
        pub order_hash: felt252,
        #[key]
        pub seller: ContractAddress,
        pub token: ContractAddress,
        pub seller_amount: u256,
        pub fee_amount: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct DisputeOpened {
        #[key]
        pub order_hash: felt252,
        pub opened_by: ContractAddress,
        pub evidence_hash: felt252,
    }

    #[derive(Drop, starknet::Event)]
    pub struct DisputeResolved {
        #[key]
        pub order_hash: felt252,
        pub buyer_bps: u16,
        pub buyer_amount: u256,
        pub seller_amount: u256,
        pub fee_amount: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct OrderRefunded {
        #[key]
        pub order_hash: felt252,
        #[key]
        pub payer: ContractAddress,
        pub token: ContractAddress,
        pub amount: u256,
        /// 0 = expiry, 1 = arbiter SLA default.
        pub reason: u8,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PolicyUpdated {
        #[key]
        pub policy_id: u64,
        pub fee_bps: u16,
        pub dispute_window_secs: u64,
        pub max_amount: u256,
        pub active: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct TokenAllowedUpdated {
        #[key]
        pub token: ContractAddress,
        pub allowed: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ArbiterUpdated {
        pub old_arbiter: ContractAddress,
        pub new_arbiter: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct HelperUpdated {
        pub old_helper: ContractAddress,
        pub new_helper: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct FeeRecipientUpdated {
        pub old_fee_recipient: ContractAddress,
        pub new_fee_recipient: ContractAddress,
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
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        arbiter: ContractAddress,
        fee_recipient: ContractAddress,
    ) {
        assert_nonzero(owner, 'owner is zero');
        assert_nonzero(arbiter, 'arbiter is zero');
        assert_nonzero(fee_recipient, 'fee recipient is zero');
        self.owner.write(owner);
        self.arbiter.write(arbiter);
        self.fee_recipient.write(fee_recipient);
        // Helper starts unset (zero): the private path is disabled
        // until the owner authorizes the deployed helper.
        self.helper.write(zero_address());
        self.paused.write(false);
        self.locked.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzMarketplaceEscrowImpl of IOwnerzMarketplaceEscrow<ContractState> {
        fn pay(
            ref self: ContractState,
            order_hash: felt252,
            policy_id: u64,
            seller: ContractAddress,
            token: ContractAddress,
            amount: u256,
            expiry: u64,
        ) {
            let payer = get_caller_address();
            self
                .record_order(
                    order_hash, payer, policy_id, seller, token, amount, expiry, false, 0,
                );
        }

        fn pay_from_helper(
            ref self: ContractState,
            order_commitment: felt252,
            policy_id: u64,
            seller: ContractAddress,
            token: ContractAddress,
            amount: u256,
            expiry: u64,
            confirm_hash: felt252,
        ) {
            let caller = get_caller_address();
            let authorized = self.helper.read();
            assert(authorized != zero_address(), 'helper not set');
            assert(caller == authorized, 'only helper');
            assert(confirm_hash != 0, 'confirm hash is zero');
            // The helper is payer of record: the real buyer is hidden
            // inside the STRK20 pool. Refunds return to the helper;
            // the buyer session confirms/disputes with the secret.
            self
                .record_order(
                    order_commitment,
                    caller,
                    policy_id,
                    seller,
                    token,
                    amount,
                    expiry,
                    true,
                    confirm_hash,
                );
        }

        fn confirm_delivery(ref self: ContractState, order_hash: felt252) {
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_HELD, 'not held');
            assert(get_caller_address() == order.payer, 'only payer');
            assert(!order.buyer_confirmed, 'already confirmed');
            order.buyer_confirmed = true;
            self.orders.write(order_hash, order);
            self.emit(DeliveryConfirmed { order_hash });
        }

        fn confirm_with_secret(ref self: ContractState, order_hash: felt252, secret: felt252) {
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_HELD, 'not held');
            self.assert_secret(order, secret);
            assert(!order.buyer_confirmed, 'already confirmed');
            order.buyer_confirmed = true;
            self.orders.write(order_hash, order);
            self.emit(DeliveryConfirmed { order_hash });
        }

        fn authorize_release(ref self: ContractState, order_hash: felt252) {
            assert(get_caller_address() == self.arbiter.read(), 'only arbiter');
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_HELD, 'not held');
            assert(!order.release_authorized, 'already authorized');
            // The rule that makes the dispute window real: the
            // arbiter cannot authorize inside the window on its own
            // say-so. Buyer confirmation waives the remaining window
            // (instant tool delivery case).
            assert(
                order.buyer_confirmed || get_block_timestamp() > order.dispute_deadline,
                'dispute window open',
            );
            order.release_authorized = true;
            self.orders.write(order_hash, order);
            self.emit(ReleaseAuthorized { order_hash, seller: order.seller });
        }

        fn execute_split(ref self: ContractState, order_hash: felt252) {
            // Permissionless: destinations and fee were bound at
            // payment time and the arbiter already authorized. The
            // caller can only trigger the correct split, exactly once.
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_HELD, 'not held');
            assert(order.release_authorized, 'not authorized');
            let (seller_amount, fee_amount) = split_amounts(order.amount, order.fee_bps);
            order.status = STATUS_RELEASED;
            self.orders.write(order_hash, order);
            // Both transfers in one transaction under the lock; any
            // failure reverts everything, so a blacklisted seller or
            // fee recipient cannot cause a half-split: the order stays
            // HELD and the dispute/expiry paths remain. (A seller
            // blacklisted by the token issuer after payment can force
            // an expiry refund; preferable to trapped funds, and it
            // must be in seller terms.)
            self.enter_lock();
            self.pay_out(order.token, order.seller, seller_amount);
            self.pay_out(order.token, order.fee_recipient, fee_amount);
            self.exit_lock();
            self
                .emit(
                    SplitExecuted {
                        order_hash,
                        seller: order.seller,
                        token: order.token,
                        seller_amount,
                        fee_amount,
                    },
                );
        }

        fn open_dispute(ref self: ContractState, order_hash: felt252, evidence_hash: felt252) {
            let order = self.orders.read(order_hash);
            let caller = get_caller_address();
            // Payer, or arbiter for private buyers who report
            // off-chain (for example a malware report with a
            // buyer-provided decryption key handled off-chain; only
            // the evidence hash goes on-chain).
            assert(caller == order.payer || caller == self.arbiter.read(), 'only payer/arbiter');
            self.record_dispute(order_hash, order, caller, evidence_hash);
        }

        fn open_dispute_with_secret(
            ref self: ContractState, order_hash: felt252, secret: felt252, evidence_hash: felt252,
        ) {
            let order = self.orders.read(order_hash);
            self.assert_secret(order, secret);
            self.record_dispute(order_hash, order, get_caller_address(), evidence_hash);
        }

        fn resolve_dispute(ref self: ContractState, order_hash: felt252, buyer_bps: u16) {
            assert(get_caller_address() == self.arbiter.read(), 'only arbiter');
            assert(buyer_bps <= 10000, 'buyer bps too large');
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_DISPUTED, 'not disputed');
            // Exact math: buyer share of gross first, fee only on
            // what the seller actually keeps. Full refund pays no fee.
            // Rounding dust goes to the seller.
            let buyer_amount = order.amount * buyer_bps.into() / 10000;
            let gross_seller = order.amount - buyer_amount;
            let fee_amount = gross_seller * order.fee_bps.into() / 10000;
            let seller_amount = gross_seller - fee_amount;
            order.status = STATUS_RESOLVED;
            self.orders.write(order_hash, order);
            // Executes immediately: the arbiter is already the trusted
            // decider, a separate execute step would only add a stall
            // surface. Zero-amount legs are skipped (no zero transfers).
            self.enter_lock();
            self.pay_out(order.token, order.payer, buyer_amount);
            self.pay_out(order.token, order.seller, seller_amount);
            self.pay_out(order.token, order.fee_recipient, fee_amount);
            self.exit_lock();
            self
                .emit(
                    DisputeResolved {
                        order_hash, buyer_bps, buyer_amount, seller_amount, fee_amount,
                    },
                );
        }

        fn execute_default_refund(ref self: ContractState, order_hash: felt252) {
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_DISPUTED, 'not disputed');
            assert(
                get_block_timestamp() > order.dispute_opened_at + ARBITER_SLA_SECS,
                'arbiter sla not missed',
            );
            order.status = STATUS_REFUNDED;
            self.orders.write(order_hash, order);
            self.enter_lock();
            self.pay_out(order.token, order.payer, order.amount);
            self.exit_lock();
            self
                .emit(
                    OrderRefunded {
                        order_hash,
                        payer: order.payer,
                        token: order.token,
                        amount: order.amount,
                        reason: 1,
                    },
                );
        }

        fn refund(ref self: ContractState, order_hash: felt252) {
            // Permissionless trigger: funds can only go to the
            // recorded payer. A disputed order cannot expiry-refund;
            // it must resolve or hit the arbiter-SLA default.
            let mut order = self.orders.read(order_hash);
            assert(order.status == STATUS_HELD, 'not held');
            assert(get_block_timestamp() >= order.expiry, 'not expired');
            order.status = STATUS_REFUNDED;
            self.orders.write(order_hash, order);
            self.enter_lock();
            self.pay_out(order.token, order.payer, order.amount);
            self.exit_lock();
            self
                .emit(
                    OrderRefunded {
                        order_hash,
                        payer: order.payer,
                        token: order.token,
                        amount: order.amount,
                        reason: 0,
                    },
                );
        }

        fn get_order(self: @ContractState, order_hash: felt252) -> OrderView {
            let order = self.orders.read(order_hash);
            OrderView {
                payer: order.payer,
                seller: order.seller,
                fee_recipient: order.fee_recipient,
                token: order.token,
                amount: order.amount,
                fee_bps: order.fee_bps,
                policy_id: order.policy_id,
                dispute_deadline: order.dispute_deadline,
                expiry: order.expiry,
                status: order.status,
                is_private: order.is_private,
                release_authorized: order.release_authorized,
                buyer_confirmed: order.buyer_confirmed,
                dispute_opened_at: order.dispute_opened_at,
                evidence_hash: order.evidence_hash,
            }
        }

        fn get_policy(self: @ContractState, policy_id: u64) -> PolicyView {
            let policy = self.policies.read(policy_id);
            PolicyView {
                fee_bps: policy.fee_bps,
                dispute_window_secs: policy.dispute_window_secs,
                max_amount: policy.max_amount,
                active: policy.active,
            }
        }

        fn quote_split(self: @ContractState, amount: u256, fee_bps: u16) -> (u256, u256) {
            assert(fee_bps <= 10000, 'fee bps too large');
            split_amounts(amount, fee_bps)
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn arbiter(self: @ContractState) -> ContractAddress {
            self.arbiter.read()
        }

        fn helper(self: @ContractState) -> ContractAddress {
            self.helper.read()
        }

        fn fee_recipient(self: @ContractState) -> ContractAddress {
            self.fee_recipient.read()
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }

        fn is_token_allowed(self: @ContractState, token: ContractAddress) -> bool {
            self.allowed_tokens.read(token)
        }

        fn set_policy(
            ref self: ContractState,
            policy_id: u64,
            fee_bps: u16,
            dispute_window_secs: u64,
            max_amount: u256,
            active: bool,
        ) {
            self.assert_owner();
            assert(fee_bps <= MAX_FEE_BPS, 'fee bps too large');
            assert(dispute_window_secs <= MAX_DISPUTE_WINDOW_SECS, 'window too large');
            assert(max_amount > 0, 'cap is zero');
            self
                .policies
                .write(policy_id, Policy { fee_bps, dispute_window_secs, max_amount, active });
            self
                .emit(
                    PolicyUpdated { policy_id, fee_bps, dispute_window_secs, max_amount, active },
                );
        }

        fn set_token_allowed(ref self: ContractState, token: ContractAddress, allowed: bool) {
            self.assert_owner();
            assert_nonzero(token, 'token is zero');
            self.allowed_tokens.write(token, allowed);
            self.emit(TokenAllowedUpdated { token, allowed });
        }

        fn set_arbiter(ref self: ContractState, new_arbiter: ContractAddress) {
            self.assert_owner();
            assert_nonzero(new_arbiter, 'arbiter is zero');
            let old_arbiter = self.arbiter.read();
            self.arbiter.write(new_arbiter);
            self.emit(ArbiterUpdated { old_arbiter, new_arbiter });
        }

        fn set_helper(ref self: ContractState, new_helper: ContractAddress) {
            self.assert_owner();
            // Zero is allowed: it disables the private path.
            let old_helper = self.helper.read();
            self.helper.write(new_helper);
            self.emit(HelperUpdated { old_helper, new_helper });
        }

        fn set_fee_recipient(ref self: ContractState, new_fee_recipient: ContractAddress) {
            self.assert_owner();
            assert_nonzero(new_fee_recipient, 'fee recipient is zero');
            // Rotation affects future orders only; held orders keep
            // their snapshot.
            let old_fee_recipient = self.fee_recipient.read();
            self.fee_recipient.write(new_fee_recipient);
            self.emit(FeeRecipientUpdated { old_fee_recipient, new_fee_recipient });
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
        fn record_order(
            ref self: ContractState,
            order_hash: felt252,
            payer: ContractAddress,
            policy_id: u64,
            seller: ContractAddress,
            token: ContractAddress,
            amount: u256,
            expiry: u64,
            is_private: bool,
            confirm_hash: felt252,
        ) {
            assert(!self.paused.read(), 'paused');
            assert(order_hash != 0, 'order is zero');
            let existing = self.orders.read(order_hash);
            assert(existing.status == STATUS_NONE, 'order already used');
            let policy = self.policies.read(policy_id);
            assert(policy.active, 'policy not active');
            assert(self.allowed_tokens.read(token), 'token not allowed');
            assert_nonzero(seller, 'seller is zero');
            assert(seller != get_contract_address(), 'seller is escrow');
            assert(seller != self.helper.read(), 'seller is helper');
            assert(amount > 0, 'amount is zero');
            assert(amount <= policy.max_amount, 'amount over cap');
            let now = get_block_timestamp();
            let dispute_deadline = now + policy.dispute_window_secs;
            // Expiry must leave room for the full dispute window plus
            // resolution; backend convention is dispute_deadline + 7d.
            assert(expiry > dispute_deadline, 'expiry before dispute end');
            assert(expiry <= now + MAX_EXPIRY_SECS, 'expiry too far');
            // Effects before interactions: the order is consumed
            // before the token is touched.
            self
                .orders
                .write(
                    order_hash,
                    Order {
                        payer,
                        seller,
                        fee_recipient: self.fee_recipient.read(),
                        token,
                        amount,
                        fee_bps: policy.fee_bps,
                        policy_id,
                        dispute_deadline,
                        expiry,
                        status: STATUS_HELD,
                        is_private,
                        release_authorized: false,
                        buyer_confirmed: false,
                        dispute_opened_at: 0,
                        evidence_hash: 0,
                        confirm_hash,
                    },
                );
            let erc20 = IERC20Dispatcher { contract_address: token };
            let balance_before = erc20.balance_of(get_contract_address());
            self.enter_lock();
            let ok = erc20.transfer_from(payer, get_contract_address(), amount);
            self.exit_lock();
            assert(ok, 'transfer_from failed');
            // Exact-delta check: fee-on-transfer tokens cannot
            // silently short the escrow (they are also unallowlisted).
            assert(
                erc20.balance_of(get_contract_address()) == balance_before + amount,
                'received amount mismatch',
            );
            self
                .emit(
                    OrderPaid {
                        order_hash,
                        payer,
                        seller,
                        token,
                        amount,
                        fee_bps: policy.fee_bps,
                        policy_id,
                        dispute_deadline,
                        expiry,
                        is_private,
                    },
                );
        }

        fn record_dispute(
            ref self: ContractState,
            order_hash: felt252,
            order_in: Order,
            opened_by: ContractAddress,
            evidence_hash: felt252,
        ) {
            let mut order = order_in;
            assert(order.status == STATUS_HELD, 'not held');
            // After the deadline there is no dispute: the window is
            // the product promise, enforced here, not in support.
            assert(get_block_timestamp() <= order.dispute_deadline, 'dispute window closed');
            order.status = STATUS_DISPUTED;
            order.release_authorized = false;
            order.dispute_opened_at = get_block_timestamp();
            order.evidence_hash = evidence_hash;
            self.orders.write(order_hash, order);
            self.emit(DisputeOpened { order_hash, opened_by, evidence_hash });
        }

        fn assert_secret(self: @ContractState, order: Order, secret: felt252) {
            assert(order.is_private, 'not private order');
            assert(secret != 0, 'secret is zero');
            let derived = poseidon_hash_span(array![OWNERZ_MARKET_CONFIRM_V1_TAG, secret].span());
            assert(derived == order.confirm_hash, 'bad secret');
        }

        fn pay_out(
            ref self: ContractState,
            token: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) {
            if amount == 0 {
                return;
            }
            let ok = IERC20Dispatcher { contract_address: token }.transfer(recipient, amount);
            assert(ok, 'transfer failed');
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

    /// (seller_amount, fee_amount); fee floors, dust to seller, so
    /// seller + fee == amount always and the fee never rounds up.
    fn split_amounts(amount: u256, fee_bps: u16) -> (u256, u256) {
        let fee_amount = amount * fee_bps.into() / 10000;
        (amount - fee_amount, fee_amount)
    }

    fn zero_address() -> ContractAddress {
        0_felt252.try_into().unwrap()
    }

    fn assert_nonzero(address: ContractAddress, message: felt252) {
        assert(address != zero_address(), message);
    }
}
