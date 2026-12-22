//! OwnerzToolRegistry: Starknet Cairo agent tool registry.
//!
//! ERC-8257 semantics mapped to Cairo, honestly:
//! - creator: Starknet ContractAddress (felt252), immutable after
//!   registration. ERC-8257 specifies an EVM address; this is the
//!   Starknet-native deviation, declared in docs/tool-registry.md.
//! - metadata_uri / endpoint: Cairo ByteArray, bounded to 2,048 bytes
//!   (the ERC-8257 metadata URI cap).
//! - manifest_hash: full keccak256 bytes32 commitment stored as u256
//!   (low/high). A felt252 cannot hold 256 bits, so no truncation.
//! - access_predicate: Starknet ContractAddress, zero = open. This
//!   registry never calls the predicate and never custodies funds;
//!   endpoints enforce access and payment, as in ERC-8257.
//! - pricing_mode: bounded hint only (free / prepaid credits / x402 /
//!   custom). The manifest is the pricing source of truth.
//! - disable is a permanent tombstone: IDs are never reused and a
//!   disabled tool cannot be updated or reactivated.
//! - The contract owner can only pause new registrations/updates and
//!   transfer ownership. The owner cannot edit, disable, or seize
//!   another creator's tool, and there is no withdraw path at all.

#[starknet::contract]
pub mod OwnerzToolRegistry {
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address};
    use crate::interfaces::{
        IOwnerzToolRegistry, PRICING_CUSTOM, ToolConfig, ToolRegistrationInput,
    };

    const MAX_URI_BYTES: u32 = 2048;
    const MAX_BATCH: u32 = 64;

    #[storage]
    struct Storage {
        owner: ContractAddress,
        paused: bool,
        next_tool_id: u64,
        tools: Map<u64, ToolConfig>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        ToolRegistered: ToolRegistered,
        ToolUpdated: ToolUpdated,
        ToolDisabled: ToolDisabled,
        Paused: Paused,
        Unpaused: Unpaused,
        OwnershipTransferred: OwnershipTransferred,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ToolRegistered {
        #[key]
        pub tool_id: u64,
        #[key]
        pub creator: ContractAddress,
        pub manifest_hash: u256,
        pub pricing_mode: u8,
        pub access_predicate: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ToolUpdated {
        #[key]
        pub tool_id: u64,
        #[key]
        pub creator: ContractAddress,
        pub manifest_hash: u256,
        pub pricing_mode: u8,
        pub access_predicate: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct ToolDisabled {
        #[key]
        pub tool_id: u64,
        #[key]
        pub creator: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Paused {
        #[key]
        pub by: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct Unpaused {
        #[key]
        pub by: ContractAddress,
    }

    #[derive(Drop, starknet::Event)]
    pub struct OwnershipTransferred {
        #[key]
        pub previous_owner: ContractAddress,
        #[key]
        pub new_owner: ContractAddress,
    }

    #[constructor]
    fn constructor(ref self: ContractState, owner: ContractAddress) {
        assert(owner != zero_address(), 'OWNER_ZERO');
        self.owner.write(owner);
        self.next_tool_id.write(1);
    }

    fn zero_address() -> ContractAddress {
        0.try_into().unwrap()
    }

    fn validate_input(
        metadata_uri: @ByteArray, manifest_hash: u256, endpoint: @ByteArray, pricing_mode: u8,
    ) {
        assert(metadata_uri.len() > 0 && metadata_uri.len() <= MAX_URI_BYTES, 'URI_LENGTH');
        assert(endpoint.len() > 0 && endpoint.len() <= MAX_URI_BYTES, 'ENDPOINT_LENGTH');
        assert(manifest_hash != 0, 'MANIFEST_HASH_ZERO');
        assert(pricing_mode <= PRICING_CUSTOM, 'PRICING_MODE');
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn assert_not_paused(self: @ContractState) {
            assert(!self.paused.read(), 'REGISTRY_PAUSED');
        }

        fn assert_owner(self: @ContractState) {
            assert(get_caller_address() == self.owner.read(), 'ONLY_OWNER');
        }

        fn register_one(
            ref self: ContractState,
            creator: ContractAddress,
            metadata_uri: ByteArray,
            manifest_hash: u256,
            endpoint: ByteArray,
            pricing_mode: u8,
            access_predicate: ContractAddress,
        ) -> u64 {
            validate_input(@metadata_uri, manifest_hash, @endpoint, pricing_mode);
            let tool_id = self.next_tool_id.read();
            self.next_tool_id.write(tool_id + 1);
            let now = get_block_timestamp();
            self
                .tools
                .write(
                    tool_id,
                    ToolConfig {
                        creator,
                        metadata_uri,
                        manifest_hash,
                        endpoint,
                        pricing_mode,
                        access_predicate,
                        active: true,
                        created_at: now,
                        updated_at: now,
                    },
                );
            self
                .emit(
                    ToolRegistered {
                        tool_id, creator, manifest_hash, pricing_mode, access_predicate,
                    },
                );
            tool_id
        }
    }

    #[abi(embed_v0)]
    impl RegistryImpl of IOwnerzToolRegistry<ContractState> {
        fn register_tool(
            ref self: ContractState,
            metadata_uri: ByteArray,
            manifest_hash: u256,
            endpoint: ByteArray,
            pricing_mode: u8,
            access_predicate: ContractAddress,
        ) -> u64 {
            self.assert_not_paused();
            self
                .register_one(
                    get_caller_address(),
                    metadata_uri,
                    manifest_hash,
                    endpoint,
                    pricing_mode,
                    access_predicate,
                )
        }

        fn register_tools_batch(
            ref self: ContractState, inputs: Span<ToolRegistrationInput>,
        ) -> (u64, u64) {
            self.assert_not_paused();
            assert(inputs.len() > 0 && inputs.len() <= MAX_BATCH, 'BATCH_LENGTH');
            // Validate the whole batch before writing any tool, so a
            // bad entry cannot leave a partial registration behind
            // (the transaction would revert anyway; this keeps the
            // failure cheap and obvious).
            let mut i: u32 = 0;
            while i < inputs.len() {
                let input = inputs.at(i);
                validate_input(
                    input.metadata_uri, *input.manifest_hash, input.endpoint,
                    *input.pricing_mode,
                );
                i += 1;
            }
            let creator = get_caller_address();
            let first_id = self.next_tool_id.read();
            let mut last_id = first_id;
            let mut j: u32 = 0;
            while j < inputs.len() {
                let input = inputs.at(j);
                last_id = self
                    .register_one(
                        creator,
                        input.metadata_uri.clone(),
                        *input.manifest_hash,
                        input.endpoint.clone(),
                        *input.pricing_mode,
                        *input.access_predicate,
                    );
                j += 1;
            }
            (first_id, last_id)
        }

        fn update_tool(
            ref self: ContractState,
            tool_id: u64,
            metadata_uri: ByteArray,
            manifest_hash: u256,
            endpoint: ByteArray,
            pricing_mode: u8,
            access_predicate: ContractAddress,
        ) {
            self.assert_not_paused();
            let mut tool = self.tools.read(tool_id);
            assert(tool.creator != zero_address(), 'TOOL_NOT_FOUND');
            assert(get_caller_address() == tool.creator, 'ONLY_CREATOR');
            assert(tool.active, 'TOOL_DISABLED');
            validate_input(@metadata_uri, manifest_hash, @endpoint, pricing_mode);
            tool.metadata_uri = metadata_uri;
            tool.manifest_hash = manifest_hash;
            tool.endpoint = endpoint;
            tool.pricing_mode = pricing_mode;
            tool.access_predicate = access_predicate;
            tool.updated_at = get_block_timestamp();
            let creator = tool.creator;
            self.tools.write(tool_id, tool);
            self
                .emit(
                    ToolUpdated {
                        tool_id, creator, manifest_hash, pricing_mode, access_predicate,
                    },
                );
        }

        fn disable_tool(ref self: ContractState, tool_id: u64) {
            let mut tool = self.tools.read(tool_id);
            assert(tool.creator != zero_address(), 'TOOL_NOT_FOUND');
            assert(get_caller_address() == tool.creator, 'ONLY_CREATOR');
            assert(tool.active, 'TOOL_DISABLED');
            tool.active = false;
            tool.updated_at = get_block_timestamp();
            let creator = tool.creator;
            self.tools.write(tool_id, tool);
            self.emit(ToolDisabled { tool_id, creator });
        }

        fn get_tool(self: @ContractState, tool_id: u64) -> ToolConfig {
            let tool = self.tools.read(tool_id);
            assert(tool.creator != zero_address(), 'TOOL_NOT_FOUND');
            tool
        }

        fn tool_count(self: @ContractState) -> u64 {
            self.next_tool_id.read() - 1
        }

        fn is_active(self: @ContractState, tool_id: u64) -> bool {
            let tool = self.tools.read(tool_id);
            tool.creator != zero_address() && tool.active
        }

        fn creator_of(self: @ContractState, tool_id: u64) -> ContractAddress {
            let tool = self.tools.read(tool_id);
            assert(tool.creator != zero_address(), 'TOOL_NOT_FOUND');
            tool.creator
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn paused(self: @ContractState) -> bool {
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

        fn transfer_ownership(ref self: ContractState, new_owner: ContractAddress) {
            self.assert_owner();
            assert(new_owner != zero_address(), 'OWNER_ZERO');
            let previous_owner = self.owner.read();
            self.owner.write(new_owner);
            self.emit(OwnershipTransferred { previous_owner, new_owner });
        }

        fn name(self: @ContractState) -> ByteArray {
            "Ownerz Tool Registry"
        }

        fn version(self: @ContractState) -> ByteArray {
            "0.1.0"
        }
    }
}
