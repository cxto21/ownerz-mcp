//! OwnerzMarketplaceHelper: STRK20 anonymizer (helper) that deposits
//! pool-withdrawn funds into OwnerzMarketplaceEscrow under a poseidon
//! commitment, with no operator pre-registration (helper v3 pattern).
//!
//! Binding design (atomic preimage reveal):
//!   order_commitment =
//!     poseidon('OWNERZ_MARKET_V1', secret, seller, token, amount,
//!              policy_id)
//! The fee rate and fee recipient come from the on-chain policy, so
//! they need no preimage slot; `policy_id` in the preimage stops a
//! payment being re-pointed at a cheaper policy under the same quote.
//! The backend generates a fresh single-use `secret` per order, stores
//! the commitment, and hands the payer wallet actions whose invoke
//! calldata is `[secret, seller, token, amount, policy_id,
//! openNoteId]`. Changing any bound field derives a different,
//! unrelated commitment, so a redirected or reduced payment can
//! neither steal the payout nor cheaply burn the real order.
//!
//! The helper also stores `confirm_hash =
//! poseidon('OWNERZ_MARKET_CONFIRM_V1', secret)` in the escrow order,
//! so the buyer session can confirm delivery or open a dispute by
//! revealing the secret, keeping one dispute-window rule for public
//! and private orders without an arbiter-attestation path. The secret
//! is revealed in invoke calldata and becomes public once settled:
//! it must be fresh per order, never reused, never an authorization
//! credential for credits/access/releases, and never in a shareable
//! URL. Knowledge of it proves "buyer session or backend".
//!
//! Pattern (atomic, orchestrated by the privacy pool): pool withdraws
//! `amount + 1` to this helper -> pool calls `privacy_invoke` ->
//! helper derives the commitment, approves the escrow, calls
//! `pay_from_helper` -> helper returns one 1-atomic-unit
//! `OpenNoteDeposit` for `note_id` (the pool rejects zero-amount
//! open-note deposits; net cost to the payer is still `amount`).
//!
//! Honest limits: token, amount, seller, policy, timing, helper,
//! escrow, and commitment on the pool -> helper -> escrow leg are
//! public. Only the payer identity inside the pool stays hidden.
//! Never market this as an anonymous purchase. Refunds return to this
//! helper as payer of record; owner `rescue` plus manual re-shield is
//! the support path. Pool and escrow are immutable; wallet acceptance
//! of the six-felt invoke calldata must be proven on Sepolia with a
//! real wallet (helper v3 proved five). Unaudited.

#[starknet::contract]
pub mod OwnerzMarketplaceHelper {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{
        IERC20Dispatcher, IERC20DispatcherTrait, IOwnerzMarketplaceEscrowDispatcher,
        IOwnerzMarketplaceEscrowDispatcherTrait, IOwnerzMarketplaceHelper,
        OWNERZ_MARKET_CONFIRM_V1_TAG, OWNERZ_MARKET_V1_TAG, OpenNoteDeposit,
    };

    #[storage]
    struct Storage {
        owner: ContractAddress,
        pool: ContractAddress,
        escrow: ContractAddress,
        expiry_window_secs: u64,
        paused: bool,
        claimed: Map<felt252, bool>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        PrivateOrderPaid: PrivateOrderPaid,
        ExpiryWindowUpdated: ExpiryWindowUpdated,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
        Rescued: Rescued,
    }

    #[derive(Drop, starknet::Event)]
    pub struct PrivateOrderPaid {
        #[key]
        pub order_commitment: felt252,
        pub seller: ContractAddress,
        pub token: ContractAddress,
        pub amount: u128,
        pub policy_id: u64,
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
        escrow: ContractAddress,
        expiry_window_secs: u64,
    ) {
        assert_nonzero(owner, 'owner is zero');
        assert_nonzero(pool, 'pool is zero');
        assert_nonzero(escrow, 'escrow is zero');
        assert_valid_window(expiry_window_secs);
        self.owner.write(owner);
        self.pool.write(pool);
        self.escrow.write(escrow);
        self.expiry_window_secs.write(expiry_window_secs);
        self.paused.write(false);
    }

    #[abi(embed_v0)]
    impl OwnerzMarketplaceHelperImpl of IOwnerzMarketplaceHelper<ContractState> {
        fn privacy_invoke(
            ref self: ContractState,
            secret: felt252,
            seller: ContractAddress,
            token: ContractAddress,
            amount: u128,
            policy_id: u64,
            note_id: felt252,
        ) -> Span<OpenNoteDeposit> {
            // Pinned pool caller check: nobody else may drive this
            // entry point, not even the owner.
            assert(get_caller_address() == self.pool.read(), 'only pool');
            assert(!self.paused.read(), 'paused');
            assert(secret != 0, 'secret is zero');
            assert_nonzero(seller, 'seller is zero');
            assert_nonzero(token, 'token is zero');
            assert(amount > 0, 'amount is zero');
            assert(seller != get_contract_address(), 'seller is helper');
            assert(seller != self.escrow.read(), 'seller is escrow');
            assert(seller != self.pool.read(), 'seller is pool');

            let order_commitment = derive_commitment(secret, seller, token, amount, policy_id);
            assert(!self.claimed.read(order_commitment), 'commitment claimed');
            // Consume the commitment before touching token or escrow.
            // Any later failure reverts the whole pool transaction.
            self.claimed.write(order_commitment, true);

            let amount_u256: u256 = amount.into();
            let erc20 = IERC20Dispatcher { contract_address: token };
            // Pool withdrew `amount + 1`: `amount` for escrow plus 1
            // atomic unit of open-note dust.
            assert(
                erc20.balance_of(get_contract_address()) >= amount_u256 + 1, 'insufficient held',
            );
            let escrow = self.escrow.read();
            assert(erc20.approve(escrow, amount_u256), 'approve failed');
            let expiry = get_block_timestamp() + self.expiry_window_secs.read();
            IOwnerzMarketplaceEscrowDispatcher { contract_address: escrow }
                .pay_from_helper(
                    order_commitment,
                    policy_id,
                    seller,
                    token,
                    amount_u256,
                    expiry,
                    derive_confirm_hash(secret),
                );

            self.emit(PrivateOrderPaid { order_commitment, seller, token, amount, policy_id });

            assert(erc20.approve(self.pool.read(), 1), 'approve pool failed');
            array![OpenNoteDeposit { note_id, token, amount: 1 }].span()
        }

        fn derive_commitment(
            self: @ContractState,
            secret: felt252,
            seller: ContractAddress,
            token: ContractAddress,
            amount: u128,
            policy_id: u64,
        ) -> felt252 {
            derive_commitment(secret, seller, token, amount, policy_id)
        }

        fn derive_confirm_hash(self: @ContractState, secret: felt252) -> felt252 {
            derive_confirm_hash(secret)
        }

        fn market_tag(self: @ContractState) -> felt252 {
            OWNERZ_MARKET_V1_TAG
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

        fn expiry_window_secs(self: @ContractState) -> u64 {
            self.expiry_window_secs.read()
        }

        fn is_claimed(self: @ContractState, order_commitment: felt252) -> bool {
            self.claimed.read(order_commitment)
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }

        fn set_expiry_window(ref self: ContractState, window_secs: u64) {
            self.assert_owner();
            assert_valid_window(window_secs);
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

    /// Canonical commitment. Field order is part of the protocol: the
    /// backend must compute `poseidon([tag, secret, seller, token,
    /// amount, policy_id])` with exactly these felts (amount as one
    /// u128 felt, policy_id as one u64 felt).
    fn derive_commitment(
        secret: felt252,
        seller: ContractAddress,
        token: ContractAddress,
        amount: u128,
        policy_id: u64,
    ) -> felt252 {
        poseidon_hash_span(
            array![
                OWNERZ_MARKET_V1_TAG, secret, seller.into(), token.into(), amount.into(),
                policy_id.into(),
            ]
                .span(),
        )
    }

    fn derive_confirm_hash(secret: felt252) -> felt252 {
        poseidon_hash_span(array![OWNERZ_MARKET_CONFIRM_V1_TAG, secret].span())
    }

    /// The window must exceed the longest policy dispute window (7d)
    /// so `pay_from_helper` expiry always clears the dispute deadline,
    /// and stay within the escrow 30d expiry cap. Deployed value:
    /// 1209600 (14d = max dispute window + backend expiry convention).
    fn assert_valid_window(window_secs: u64) {
        assert(window_secs > 604_800, 'window too small');
        assert(window_secs <= 2_592_000, 'window too large');
    }

    fn zero_address() -> ContractAddress {
        0_felt252.try_into().unwrap()
    }

    fn assert_nonzero(address: ContractAddress, message: felt252) {
        assert(address != zero_address(), message);
    }
}
