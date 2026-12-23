//! Test-only adversarial ERC20 mocks. NEVER deploy on mainnet, never
//! allowlist in a real escrow: `mint` is permissionless by design.
//! They exist to prove the escrows fail closed against blacklisting,
//! fee-on-transfer, and reentrant tokens.

use starknet::ContractAddress;

#[starknet::interface]
pub trait IBlacklistMock<TContractState> {
    fn mint(ref self: TContractState, recipient: ContractAddress, amount: u256);
    fn set_blacklisted(ref self: TContractState, account: ContractAddress, blacklisted: bool);
}

#[starknet::interface]
pub trait IFeeOnTransferMock<TContractState> {
    fn mint(ref self: TContractState, recipient: ContractAddress, amount: u256);
}

#[starknet::interface]
pub trait IReentrantMock<TContractState> {
    fn mint(ref self: TContractState, recipient: ContractAddress, amount: u256);
    /// Arm a one-shot reentrant call fired from inside the next
    /// transfer/transfer_from.
    fn set_reentry(
        ref self: TContractState,
        target: ContractAddress,
        selector: felt252,
        calldata: Span<felt252>,
    );
    fn reentry_attempted(self: @TContractState) -> bool;
    fn reentry_succeeded(self: @TContractState) -> bool;
}

/// ERC20 whose transfers to a blacklisted recipient revert, like a
/// centrally issued stablecoin freeze.
#[starknet::contract]
pub mod BlacklistMock {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::{ContractAddress, get_caller_address};
    use crate::interfaces::IERC20;
    use super::IBlacklistMock;

    #[storage]
    struct Storage {
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
        blacklisted: Map<ContractAddress, bool>,
    }

    #[constructor]
    fn constructor(ref self: ContractState, initial_holder: ContractAddress, initial_supply: u256) {
        self.balances.write(initial_holder, initial_supply);
    }

    #[abi(embed_v0)]
    impl ERC20Impl of IERC20<ContractState> {
        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }
        fn allowance(
            self: @ContractState, owner: ContractAddress, spender: ContractAddress,
        ) -> u256 {
            self.allowances.read((owner, spender))
        }
        fn transfer(ref self: ContractState, recipient: ContractAddress, amount: u256) -> bool {
            self.move_balance(get_caller_address(), recipient, amount);
            true
        }
        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'insufficient allowance');
            self.allowances.write((sender, spender), allowed - amount);
            self.move_balance(sender, recipient, amount);
            true
        }
        fn approve(ref self: ContractState, spender: ContractAddress, amount: u256) -> bool {
            self.allowances.write((get_caller_address(), spender), amount);
            true
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of IBlacklistMock<ContractState> {
        fn mint(ref self: ContractState, recipient: ContractAddress, amount: u256) {
            self.balances.write(recipient, self.balances.read(recipient) + amount);
        }
        fn set_blacklisted(ref self: ContractState, account: ContractAddress, blacklisted: bool) {
            self.blacklisted.write(account, blacklisted);
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn move_balance(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) {
            assert(!self.blacklisted.read(recipient), 'blacklisted');
            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'insufficient balance');
            self.balances.write(sender, sender_balance - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
        }
    }
}

/// ERC20 that skims 10% on transfer_from: the escrow exact-delta check
/// must reject the payment instead of recording a short balance.
#[starknet::contract]
pub mod FeeOnTransferMock {
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::{ContractAddress, get_caller_address};
    use crate::interfaces::IERC20;
    use super::IFeeOnTransferMock;

    #[storage]
    struct Storage {
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
    }

    #[constructor]
    fn constructor(ref self: ContractState, initial_holder: ContractAddress, initial_supply: u256) {
        self.balances.write(initial_holder, initial_supply);
    }

    #[abi(embed_v0)]
    impl ERC20Impl of IERC20<ContractState> {
        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }
        fn allowance(
            self: @ContractState, owner: ContractAddress, spender: ContractAddress,
        ) -> u256 {
            self.allowances.read((owner, spender))
        }
        fn transfer(ref self: ContractState, recipient: ContractAddress, amount: u256) -> bool {
            let sender = get_caller_address();
            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'insufficient balance');
            self.balances.write(sender, sender_balance - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
            true
        }
        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'insufficient allowance');
            self.allowances.write((sender, spender), allowed - amount);
            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'insufficient balance');
            self.balances.write(sender, sender_balance - amount);
            // 10% skimmed and burned: recipient gets less than `amount`.
            let delivered = amount - amount / 10;
            self.balances.write(recipient, self.balances.read(recipient) + delivered);
            true
        }
        fn approve(ref self: ContractState, spender: ContractAddress, amount: u256) -> bool {
            self.allowances.write((get_caller_address(), spender), amount);
            true
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of IFeeOnTransferMock<ContractState> {
        fn mint(ref self: ContractState, recipient: ContractAddress, amount: u256) {
            self.balances.write(recipient, self.balances.read(recipient) + amount);
        }
    }
}

/// ERC20 that fires an armed reentrant call from inside
/// transfer/transfer_from and records whether it succeeded. The
/// escrow reentrancy lock plus exactly-once status transitions must
/// make every armed call fail while the outer call completes once.
#[starknet::contract]
pub mod ReentrantMock {
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::syscalls::call_contract_syscall;
    use starknet::{ContractAddress, get_caller_address};
    use crate::interfaces::IERC20;
    use super::IReentrantMock;

    #[storage]
    struct Storage {
        balances: Map<ContractAddress, u256>,
        allowances: Map<(ContractAddress, ContractAddress), u256>,
        reentry_target: ContractAddress,
        reentry_selector: felt252,
        reentry_calldata: Map<u32, felt252>,
        reentry_calldata_len: u32,
        reentry_armed: bool,
        reentry_attempted: bool,
        reentry_succeeded: bool,
    }

    #[constructor]
    fn constructor(ref self: ContractState, initial_holder: ContractAddress, initial_supply: u256) {
        self.balances.write(initial_holder, initial_supply);
        self.reentry_target.write(0_felt252.try_into().unwrap());
    }

    #[abi(embed_v0)]
    impl ERC20Impl of IERC20<ContractState> {
        fn balance_of(self: @ContractState, account: ContractAddress) -> u256 {
            self.balances.read(account)
        }
        fn allowance(
            self: @ContractState, owner: ContractAddress, spender: ContractAddress,
        ) -> u256 {
            self.allowances.read((owner, spender))
        }
        fn transfer(ref self: ContractState, recipient: ContractAddress, amount: u256) -> bool {
            self.move_balance(get_caller_address(), recipient, amount);
            self.maybe_reenter();
            true
        }
        fn transfer_from(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) -> bool {
            let spender = get_caller_address();
            let allowed = self.allowances.read((sender, spender));
            assert(allowed >= amount, 'insufficient allowance');
            self.allowances.write((sender, spender), allowed - amount);
            self.move_balance(sender, recipient, amount);
            self.maybe_reenter();
            true
        }
        fn approve(ref self: ContractState, spender: ContractAddress, amount: u256) -> bool {
            self.allowances.write((get_caller_address(), spender), amount);
            true
        }
    }

    #[abi(embed_v0)]
    impl MockImpl of IReentrantMock<ContractState> {
        fn mint(ref self: ContractState, recipient: ContractAddress, amount: u256) {
            self.balances.write(recipient, self.balances.read(recipient) + amount);
        }
        fn set_reentry(
            ref self: ContractState,
            target: ContractAddress,
            selector: felt252,
            calldata: Span<felt252>,
        ) {
            self.reentry_target.write(target);
            self.reentry_selector.write(selector);
            let mut i: u32 = 0;
            while i < calldata.len() {
                self.reentry_calldata.write(i, *calldata.at(i));
                i += 1;
            }
            self.reentry_calldata_len.write(calldata.len());
            self.reentry_armed.write(true);
            self.reentry_attempted.write(false);
            self.reentry_succeeded.write(false);
        }
        fn reentry_attempted(self: @ContractState) -> bool {
            self.reentry_attempted.read()
        }
        fn reentry_succeeded(self: @ContractState) -> bool {
            self.reentry_succeeded.read()
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn move_balance(
            ref self: ContractState,
            sender: ContractAddress,
            recipient: ContractAddress,
            amount: u256,
        ) {
            let sender_balance = self.balances.read(sender);
            assert(sender_balance >= amount, 'insufficient balance');
            self.balances.write(sender, sender_balance - amount);
            self.balances.write(recipient, self.balances.read(recipient) + amount);
        }

        fn maybe_reenter(ref self: ContractState) {
            if !self.reentry_armed.read() {
                return;
            }
            // One-shot: disarm before calling so a nested transfer
            // cannot recurse.
            self.reentry_armed.write(false);
            self.reentry_attempted.write(true);
            let mut calldata: Array<felt252> = array![];
            let mut i: u32 = 0;
            while i < self.reentry_calldata_len.read() {
                calldata.append(self.reentry_calldata.read(i));
                i += 1;
            }
            let result = call_contract_syscall(
                self.reentry_target.read(), self.reentry_selector.read(), calldata.span(),
            );
            self.reentry_succeeded.write(result.is_ok());
        }
    }
}
