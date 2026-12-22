use starknet::ContractAddress;

/// Pricing modes. The manifest remains the pricing source of truth;
/// this is a bounded onchain hint, never a payment instruction.
pub const PRICING_FREE: u8 = 0;
pub const PRICING_PREPAID_CREDITS: u8 = 1;
pub const PRICING_X402: u8 = 2;
pub const PRICING_CUSTOM: u8 = 3;

#[derive(Drop, Serde, starknet::Store)]
pub struct ToolConfig {
    pub creator: ContractAddress,
    pub metadata_uri: ByteArray,
    /// Full ERC-8257 keccak256 manifest commitment as u256
    /// (low/high felts). A felt252 cannot hold a bytes32 hash.
    pub manifest_hash: u256,
    pub endpoint: ByteArray,
    pub pricing_mode: u8,
    /// Zero address = open access. Non-zero is a Starknet predicate
    /// contract address; this registry never calls it and never
    /// custodies funds. Endpoints enforce access/payment.
    pub access_predicate: ContractAddress,
    pub active: bool,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Drop, Serde)]
pub struct ToolRegistrationInput {
    pub metadata_uri: ByteArray,
    pub manifest_hash: u256,
    pub endpoint: ByteArray,
    pub pricing_mode: u8,
    pub access_predicate: ContractAddress,
}

#[starknet::interface]
pub trait IOwnerzToolRegistry<TContractState> {
    fn register_tool(
        ref self: TContractState,
        metadata_uri: ByteArray,
        manifest_hash: u256,
        endpoint: ByteArray,
        pricing_mode: u8,
        access_predicate: ContractAddress,
    ) -> u64;
    fn register_tools_batch(
        ref self: TContractState, inputs: Span<ToolRegistrationInput>,
    ) -> (u64, u64);
    fn update_tool(
        ref self: TContractState,
        tool_id: u64,
        metadata_uri: ByteArray,
        manifest_hash: u256,
        endpoint: ByteArray,
        pricing_mode: u8,
        access_predicate: ContractAddress,
    );
    fn disable_tool(ref self: TContractState, tool_id: u64);
    fn get_tool(self: @TContractState, tool_id: u64) -> ToolConfig;
    fn tool_count(self: @TContractState) -> u64;
    fn is_active(self: @TContractState, tool_id: u64) -> bool;
    fn creator_of(self: @TContractState, tool_id: u64) -> ContractAddress;
    fn owner(self: @TContractState) -> ContractAddress;
    fn paused(self: @TContractState) -> bool;
    fn pause(ref self: TContractState);
    fn unpause(ref self: TContractState);
    fn transfer_ownership(ref self: TContractState, new_owner: ContractAddress);
    fn name(self: @TContractState) -> ByteArray;
    fn version(self: @TContractState) -> ByteArray;
}
