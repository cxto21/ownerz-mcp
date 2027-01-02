//! MockBadgeIssuerAccount: test-only SRC6 account for badge version 2
//! tests. Do not deploy this contract in production. The mock holds a
//! test secret. A signature is valid only as one felt with the value
//! poseidon(secret, hash). A caller without the secret cannot make a
//! valid signature for a new hash. The mock returns 'VALID' for a good
//! signature and zero for a bad signature.

#[starknet::contract]
pub mod MockBadgeIssuerAccount {
    use core::poseidon::poseidon_hash_span;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use crate::interfaces::ISRC6Account;

    #[storage]
    struct Storage {
        secret: felt252,
    }

    #[constructor]
    fn constructor(ref self: ContractState, secret: felt252) {
        self.secret.write(secret);
    }

    #[abi(embed_v0)]
    impl SRC6Impl of ISRC6Account<ContractState> {
        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Span<felt252>,
        ) -> felt252 {
            if signature.len() != 1 {
                return 0;
            }
            let expected = poseidon_hash_span(array![self.secret.read(), hash].span());
            if *signature.at(0) == expected {
                'VALID'
            } else {
                0
            }
        }
    }
}
