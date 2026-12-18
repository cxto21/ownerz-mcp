// Compatibility facade. Tool implementations live in src/tools/<tool>.ts;
// the core dispatches through src/tools/registry.ts only.
export { runDeterministicTool } from "./tools/registry";
