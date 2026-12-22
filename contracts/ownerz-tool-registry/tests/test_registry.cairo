use ownerz_tool_registry::interfaces::{
    IOwnerzToolRegistryDispatcher, IOwnerzToolRegistryDispatcherTrait, PRICING_FREE,
    PRICING_PREPAID_CREDITS, ToolRegistrationInput,
};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, declare, start_cheat_caller_address,
    stop_cheat_caller_address,
};
use starknet::ContractAddress;

fn owner() -> ContractAddress {
    0x0A11CE.try_into().unwrap()
}

fn creator() -> ContractAddress {
    0xC0FFEE.try_into().unwrap()
}

fn stranger() -> ContractAddress {
    0xBAD.try_into().unwrap()
}

fn zero() -> ContractAddress {
    0.try_into().unwrap()
}

fn deploy() -> IOwnerzToolRegistryDispatcher {
    let contract = declare("OwnerzToolRegistry").unwrap().contract_class();
    let (address, _) = contract.deploy(@array![owner().into()]).unwrap();
    IOwnerzToolRegistryDispatcher { contract_address: address }
}

fn hash() -> u256 {
    0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
}

#[test]
fn register_read_update_disable_flow() {
    let registry = deploy();
    assert(registry.tool_count() == 0, 'empty');
    assert(registry.owner() == owner(), 'owner');
    assert(!registry.paused(), 'not paused');

    start_cheat_caller_address(registry.contract_address, creator());
    let id = registry
        .register_tool(
            "https://ownerz.example/.well-known/ai-tool/ocr.json",
            hash(),
            "https://ownerz.example/api/tools/ocr",
            PRICING_PREPAID_CREDITS,
            zero(),
        );
    assert(id == 1, 'first id');
    let tool = registry.get_tool(id);
    assert(tool.creator == creator(), 'creator immutable');
    assert(tool.manifest_hash == hash(), 'full u256 hash');
    assert(tool.active, 'active');
    assert(registry.is_active(id), 'is_active');
    assert(registry.creator_of(id) == creator(), 'creator_of');

    registry
        .update_tool(
            id,
            "https://ownerz.example/.well-known/ai-tool/ocr-v2.json",
            hash() + 1,
            "https://ownerz.example/api/tools/ocr",
            PRICING_FREE,
            zero(),
        );
    assert(registry.get_tool(id).manifest_hash == hash() + 1, 'updated hash');
    assert(registry.get_tool(id).pricing_mode == PRICING_FREE, 'updated pricing');

    registry.disable_tool(id);
    stop_cheat_caller_address(registry.contract_address);
    assert(!registry.is_active(id), 'tombstoned');
    assert(registry.tool_count() == 1, 'id never reused');
}

#[test]
fn batch_registers_sequential_ids() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, creator());
    let inputs = array![
        ToolRegistrationInput {
            metadata_uri: "https://a.example/tool.json",
            manifest_hash: hash(),
            endpoint: "https://a.example/run",
            pricing_mode: PRICING_FREE,
            access_predicate: zero(),
        },
        ToolRegistrationInput {
            metadata_uri: "https://b.example/tool.json",
            manifest_hash: hash() + 2,
            endpoint: "https://b.example/run",
            pricing_mode: PRICING_PREPAID_CREDITS,
            access_predicate: zero(),
        },
    ];
    let (first, last) = registry.register_tools_batch(inputs.span());
    stop_cheat_caller_address(registry.contract_address);
    assert(first == 1 && last == 2, 'batch ids');
    assert(registry.tool_count() == 2, 'batch count');
}

#[test]
#[should_panic(expected: 'ONLY_CREATOR')]
fn stranger_cannot_update() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, creator());
    let id = registry
        .register_tool(
            "https://a.example/tool.json", hash(), "https://a.example/run", PRICING_FREE, zero(),
        );
    stop_cheat_caller_address(registry.contract_address);
    start_cheat_caller_address(registry.contract_address, stranger());
    registry
        .update_tool(
            id, "https://evil.example/tool.json", hash(), "https://evil.example/run",
            PRICING_FREE, zero(),
        );
}

#[test]
#[should_panic(expected: 'ONLY_CREATOR')]
fn owner_cannot_disable_creator_tool() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, creator());
    let id = registry
        .register_tool(
            "https://a.example/tool.json", hash(), "https://a.example/run", PRICING_FREE, zero(),
        );
    stop_cheat_caller_address(registry.contract_address);
    start_cheat_caller_address(registry.contract_address, owner());
    registry.disable_tool(id);
}

#[test]
#[should_panic(expected: 'TOOL_DISABLED')]
fn disabled_tool_cannot_be_updated() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, creator());
    let id = registry
        .register_tool(
            "https://a.example/tool.json", hash(), "https://a.example/run", PRICING_FREE, zero(),
        );
    registry.disable_tool(id);
    registry
        .update_tool(
            id, "https://a.example/tool2.json", hash(), "https://a.example/run", PRICING_FREE,
            zero(),
        );
}

#[test]
#[should_panic(expected: 'MANIFEST_HASH_ZERO')]
fn zero_hash_rejected() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, creator());
    registry
        .register_tool(
            "https://a.example/tool.json", 0, "https://a.example/run", PRICING_FREE, zero(),
        );
}

#[test]
#[should_panic(expected: 'PRICING_MODE')]
fn bad_pricing_mode_rejected() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, creator());
    registry
        .register_tool(
            "https://a.example/tool.json", hash(), "https://a.example/run", 99, zero(),
        );
}

#[test]
#[should_panic(expected: 'REGISTRY_PAUSED')]
fn pause_blocks_registration() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, owner());
    registry.pause();
    stop_cheat_caller_address(registry.contract_address);
    assert(registry.paused(), 'paused');
    start_cheat_caller_address(registry.contract_address, creator());
    registry
        .register_tool(
            "https://a.example/tool.json", hash(), "https://a.example/run", PRICING_FREE, zero(),
        );
}

#[test]
#[should_panic(expected: 'ONLY_OWNER')]
fn stranger_cannot_pause() {
    let registry = deploy();
    start_cheat_caller_address(registry.contract_address, stranger());
    registry.pause();
}

#[test]
#[should_panic(expected: 'TOOL_NOT_FOUND')]
fn unknown_tool_rejected() {
    let registry = deploy();
    registry.get_tool(42);
}
