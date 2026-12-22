//! OwnerzCheckoutV2: beneficiary-bound exactly-once escrow.
//!
//! Mainnet-candidate design, rehearsed in tests/Sepolia only; deploying
//! or enabling it on mainnet requires the explicit per-rail approval and
//! legal review in docs/mainnet-rails-checklist.md. The live Sepolia
//! escrow remains v1 (checkout.cairo); this contract changes no live ABI.
//!
//! Differences from v1, closing the hardening-audit finding that the
//! release beneficiary was a free operator parameter:
//! - `pay` / `pay_from_helper` bind `beneficiary` on-chain at payment
//!   time. No later call can choose or change the destination.
//! - Release is two-step. The operator (separate key, never in the
//!   Worker) calls `authorize_release` after off-chain intent
//!   verification; then `execute_release` is permissionless because it
//!   can only pay the bound beneficiary exactly once. A compromised or
//!   unavailable executor can at most delay or trigger a correct payout,
//!   never redirect it. This is the signer boundary that lets a
//!   beneficiary, keeper, or capped relayer automate execution without
//!   any fund-moving key in the Worker.
//! - Authorization does not trap the payer: after expiry, `refund`
//!   still returns funds to the recorded payer if execution never ran.
//! Everything else matches v1: checks-effects-interactions, reentrancy
//! lock, exact balance-delta check, pause blocks new payments only,
//! 30-day expiry cap, exactly-once per intent key.

#[starknet::contract]
pub mod OwnerzCheckoutV2 {
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzCheckoutV2, PaymentViewV2, STATUS_HELD,
        STATUS_NONE, STATUS_REFUNDED, STATUS_RELEASED,
    };

    #[derive(Drop, Copy, starknet::Store)]
    pub struct Payment {
        payer: ContractAddress,
        beneficiary: ContractAddress,
        token: ContractAddress,
        amount: u256,
        expiry: u64,
        status: u8,
        is_private: bool,
        release_authorized: bool,
    }

    #[storage]
    struct Storage {
        owner: ContractAddress,
        operator: ContractAddress,
        helper: ContractAddress,
        paused: bool,
        locked: bool,
        payments: Map<felt252, Payment>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        PaymentReceived: PaymentReceived,
        PaymentReleased: PaymentReleased,
        ReleaseAuthorized: ReleaseAuthorized,
        PaymentRefunded: PaymentRefunded,
        OperatorUpdated: OperatorUpdated,
        HelperUpdated: HelperUpdated,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PaymentReceived {
        #[key]
        pub intent_hash: felt252,
        #[key]
        pub payer: ContractAddress,
        pub beneficiary: ContractAddress,
        pub token: ContractAddress,
        pub amount: u256,
        pub expiry: u64,
        pub is_private: bool,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PaymentReleased {
        #[key]
        pub intent_hash: felt252,
        #[key]
        pub beneficiary: ContractAddress,
        pub token: ContractAddress,
        pub amount: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ReleaseAuthorized {
        #[key]
        pub intent_hash: felt252,
        #[key]
        pub beneficiary: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PaymentRefunded {
        #[key]
        pub intent_hash: felt252,
        #[key]
        pub payer: ContractAddress,
        pub token: ContractAddress,
        pub amount: u256,
    }

    #[derive(Drop, starknet::Event)]
    pub struct OperatorUpdated {
        pub old_operator: ContractAddress,
        pub new_operator: ContractAddress,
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
    fn constructor(ref self: ContractState, owner: ContractAddress, operator: ContractAddress) {
        assert_nonzero(owner, 'owner is zero');
        assert_nonzero(operator, 'operator is zero');
        self.owner.write(owner);
        self.operator.write(operator);
        // Helper starts unset (zero): the private path is disabled until the
        // owner explicitly authorizes the deployed helper with set_helper.
        self.helper.write(zero_address());
        self.paused.write(false);
        self.locked.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzCheckoutV2Impl of IOwnerzCheckoutV2<ContractState> {
        fn pay(
            ref self: ContractState,
            intent_hash: felt252,
            token: ContractAddress,
            amount: u256,
            expiry: u64,
            beneficiary: ContractAddress,
        ) {
            let payer = get_caller_address();
            self.record_payment(intent_hash, payer, beneficiary, token, amount, expiry, false);
        }

        fn pay_from_helper(
            ref self: ContractState,
            intent_commitment: felt252,
            token: ContractAddress,
            amount: u256,
            expiry: u64,
            beneficiary: ContractAddress,
        ) {
            let caller = get_caller_address();
            let authorized = self.helper.read();
            assert(authorized != zero_address(), 'helper not set');
            assert(caller == authorized, 'only helper');
            // The helper is the payer of record: the real payer is hidden
            // inside the STRK20 pool. Refunds therefore return to the helper.
            self
                .record_payment(
                    intent_commitment, caller, beneficiary, token, amount, expiry, true,
                );
        }

        fn authorize_release(ref self: ContractState, intent_hash: felt252) {
            assert(get_caller_address() == self.operator.read(), 'only operator');
            let mut payment = self.payments.read(intent_hash);
            assert(payment.status == STATUS_HELD, 'not held');
            assert(!payment.release_authorized, 'already authorized');
            payment.release_authorized = true;
            self.payments.write(intent_hash, payment);
            self.emit(ReleaseAuthorized { intent_hash, beneficiary: payment.beneficiary });
        }

        fn execute_release(ref self: ContractState, intent_hash: felt252) {
            // Permissionless by design: the destination was bound at
            // payment time and the operator already authorized. The
            // caller can only trigger the correct payout, exactly once.
            let mut payment = self.payments.read(intent_hash);
            assert(payment.status == STATUS_HELD, 'not held');
            assert(payment.release_authorized, 'not authorized');
            payment.status = STATUS_RELEASED;
            self.payments.write(intent_hash, payment);
            self.enter_lock();
            let ok = IERC20Dispatcher { contract_address: payment.token }
                .transfer(payment.beneficiary, payment.amount);
            self.exit_lock();
            assert(ok, 'transfer failed');
            self
                .emit(
                    PaymentReleased {
                        intent_hash,
                        beneficiary: payment.beneficiary,
                        token: payment.token,
                        amount: payment.amount,
                    },
                );
        }

        fn refund(ref self: ContractState, intent_hash: felt252) {
            // Permissionless trigger: funds can only go to the recorded
            // payer, so anyone (payer, backend, keeper) may call this.
            let mut payment = self.payments.read(intent_hash);
            assert(payment.status == STATUS_HELD, 'not held');
            assert(get_block_timestamp() >= payment.expiry, 'not expired');
            payment.status = STATUS_REFUNDED;
            self.payments.write(intent_hash, payment);
            self.enter_lock();
            let ok = IERC20Dispatcher { contract_address: payment.token }
                .transfer(payment.payer, payment.amount);
            self.exit_lock();
            assert(ok, 'transfer failed');
            self
                .emit(
                    PaymentRefunded {
                        intent_hash,
                        payer: payment.payer,
                        token: payment.token,
                        amount: payment.amount,
                    },
                );
        }

        fn get_payment(self: @ContractState, intent_hash: felt252) -> PaymentViewV2 {
            let payment = self.payments.read(intent_hash);
            PaymentViewV2 {
                payer: payment.payer,
                beneficiary: payment.beneficiary,
                token: payment.token,
                amount: payment.amount,
                expiry: payment.expiry,
                status: payment.status,
                is_private: payment.is_private,
                release_authorized: payment.release_authorized,
            }
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn operator(self: @ContractState) -> ContractAddress {
            self.operator.read()
        }

        fn helper(self: @ContractState) -> ContractAddress {
            self.helper.read()
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }

        fn set_operator(ref self: ContractState, new_operator: ContractAddress) {
            self.assert_owner();
            assert_nonzero(new_operator, 'operator is zero');
            let old_operator = self.operator.read();
            self.operator.write(new_operator);
            self.emit(OperatorUpdated { old_operator, new_operator });
        }

        fn set_helper(ref self: ContractState, new_helper: ContractAddress) {
            self.assert_owner();
            // Zero is allowed here: it disables the private path.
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
        fn record_payment(
            ref self: ContractState,
            intent_hash: felt252,
            payer: ContractAddress,
            beneficiary: ContractAddress,
            token: ContractAddress,
            amount: u256,
            expiry: u64,
            is_private: bool,
        ) {
            assert(!self.paused.read(), 'paused');
            assert(intent_hash != 0, 'intent is zero');
            assert_nonzero(token, 'token is zero');
            assert_nonzero(beneficiary, 'beneficiary is zero');
            assert(amount > 0, 'amount is zero');
            let now = get_block_timestamp();
            assert(expiry > now, 'expiry in past');
            assert(expiry <= now + 2_592_000, 'expiry too far'); // 30 days
            let existing = self.payments.read(intent_hash);
            assert(existing.status == STATUS_NONE, 'intent already used');
            // Effects before interactions: the intent is consumed before
            // the token is touched, so reentry or retry cannot pay twice.
            self
                .payments
                .write(
                    intent_hash,
                    Payment {
                        payer,
                        beneficiary,
                        token,
                        amount,
                        expiry,
                        status: STATUS_HELD,
                        is_private,
                        release_authorized: false,
                    },
                );
            let erc20 = IERC20Dispatcher { contract_address: token };
            let balance_before = erc20.balance_of(get_contract_address());
            self.enter_lock();
            let ok = erc20.transfer_from(payer, get_contract_address(), amount);
            self.exit_lock();
            assert(ok, 'transfer_from failed');
            // Exact-delta check: the escrow must have received the full
            // recorded amount (see module docs on fee-on-transfer tokens).
            assert(
                erc20.balance_of(get_contract_address()) == balance_before + amount,
                'received amount mismatch',
            );
            self
                .emit(
                    PaymentReceived {
                        intent_hash, payer, beneficiary, token, amount, expiry, is_private,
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

    fn zero_address() -> ContractAddress {
        0_felt252.try_into().unwrap()
    }

    fn assert_nonzero(address: ContractAddress, message: felt252) {
        assert(address != zero_address(), message);
    }
}
