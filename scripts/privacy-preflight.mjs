#!/usr/bin/env node
// Privacy-rail configuration preflight (offline, deterministic, no-send).
//
// Build-only checks in the spirit of a transaction preflight: validate
// every configured privacy surface before any wallet is asked to sign,
// and name explicitly what was skipped instead of implying coverage.
// This script never sends a transaction, never calls an RPC, and never
// reads a secret: it cross-checks the public deployment configuration
// (wrangler vars) against the constants compiled into the Worker and
// the deployment truth sheet, so config drift fails in CI instead of
// at a user's wallet prompt.
//
// Run: node scripts/privacy-preflight.mjs [--wrangler <path>]
// Exit 0 = all checks pass; exit 1 = failures listed in the JSON report.
import { readFileSync, statSync } from "node:fs";

const args = process.argv.slice(2);
// Strict argv: an unknown flag is operator error, never silently ignored
// by a gate whose whole job is failing closed.
if (args.length > 2 || (args.length > 0 && (args[0] !== "--wrangler" || !args[1] || args[1].length > 512))) {
  console.log(JSON.stringify({
    ok: false, offline: true, sends_transactions: false,
    checks: {}, skipped: [], failures: ["invalid_arguments"],
  }, null, 2));
  process.exit(1);
}
const wranglerPath = args[0] === "--wrangler" ? args[1] : "wrangler.jsonc";

// Bounded reads: config/source/truth-sheet files are small; anything huge
// is drift or a wrong path, and the gate refuses instead of parsing it.
const MAX_FILE_BYTES = 2_000_000;
function readBounded(path) {
  if (statSync(path).size > MAX_FILE_BYTES) throw new Error("file_too_large");
  return readFileSync(path, "utf8");
}

// Starknet field prime: 2^251 + 17 * 2^192 + 1. A configured address
// outside [1, prime) can never be a real contract and must fail here,
// not inside a proof or a wallet payload.
const FIELD_PRIME = 2n ** 251n + 17n * 2n ** 192n + 1n;

function stripJsoncComments(text) {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    if (inString) {
      out += ch;
      if (ch === "\\") out += text[++i] ?? "";
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

function parseFelt(value) {
  // A felt252 is at most 64 hex digits; longer input is rejected before
  // BigInt ever sees it (bounded input, no giant-integer parsing).
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{1,64}$/.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

const checks = {};
const failures = [];
function check(name, ok, failure) {
  checks[name] = Boolean(ok);
  if (!ok) failures.push(failure ?? name);
}

let vars = {};
try {
  vars = JSON.parse(stripJsoncComments(readBounded(wranglerPath))).vars ?? {};
} catch (error) {
  console.log(JSON.stringify({
    ok: false, offline: true, sends_transactions: false,
    checks: {}, skipped: [], failures: ["unreadable_config"],
  }, null, 2));
  process.exit(1);
}

// --- Network gate: Sepolia only, mainnet never silently enabled -------
// Failure codes never echo config values back: a misplaced secret in a
// var must not be copied into CI logs by the gate that caught it.
check("chain_is_sepolia", vars.STARKNET_CHAIN_ID === "SN_SEPOLIA", "chain_not_sepolia");
check("privacy_bridge_mainnet_not_approved",
  vars.PRIVACY_BRIDGE_MAINNET_APPROVED === "false");
check("x402_not_enabled", vars.X402_ENABLED === "false");
check("x402_mainnet_not_approved", vars.X402_MAINNET_APPROVED === "false");

// RPC endpoint must be https and must not embed a credential: an API
// key in a committed config file is a leaked key, however convenient.
const rpc = typeof vars.STARKNET_RPC_URL === "string" && vars.STARKNET_RPC_URL.length <= 2048 ? vars.STARKNET_RPC_URL : "";
let rpcUrl = null;
try { rpcUrl = new URL(rpc); } catch { /* handled by checks below */ }
check("rpc_is_https", rpcUrl?.protocol === "https:");
check("rpc_has_no_embedded_credential",
  rpcUrl !== null &&
    !rpcUrl.username && !rpcUrl.password &&
    ![...rpcUrl.searchParams.keys()].some((k) => /key|token|secret/i.test(k)) &&
    !rpcUrl.pathname.split("/").some((seg) => /^[A-Za-z0-9_-]{24,}$/.test(seg) && !/^(starknet|sepolia|mainnet|rpc|version|v0_\d+)$/i.test(seg)));

// --- Configured addresses: valid felts, non-zero, role-distinct -------
const roles = {
  checkout: vars.CHECKOUT_CONTRACT_ADDRESS,
  pool: vars.STRK20_POOL_ADDRESS,
  helper: vars.STRK20_HELPER_ADDRESS,
  // BENEFICIARY_ADDRESS is a dashboard secret, never a repo var; it is
  // validated below only if it wrongly appears in committed config.
  soulbound_badge: vars.SOULBOUND_BADGE_CONTRACT_ADDRESS,
  token_gate_strk: vars.TOKEN_GATE_ANONYMIZER_STRK_ADDRESS,
  token_gate_usdc: vars.TOKEN_GATE_ANONYMIZER_USDC_ADDRESS,
  usdc: vars.USDC_ADDRESS,
};
const parsed = {};
for (const [role, value] of Object.entries(roles)) {
  parsed[role] = parseFelt(value);
  check(`address_${role}_valid_felt`,
    parsed[role] !== null && parsed[role] > 0n && parsed[role] < FIELD_PRIME,
    `address_${role}_invalid`);
}
// Money-moving roles must never collapse onto one address by a config
// typo: escrow, helper, pool, and beneficiary are separate contracts.
const beneficiaryInConfig = vars.BENEFICIARY_ADDRESS !== undefined;
if (beneficiaryInConfig) parsed.beneficiary = parseFelt(vars.BENEFICIARY_ADDRESS);
const moneyRoles = beneficiaryInConfig
  ? ["checkout", "pool", "helper", "beneficiary"]
  : ["checkout", "pool", "helper"];
for (let i = 0; i < moneyRoles.length; i++) {
  for (let j = i + 1; j < moneyRoles.length; j++) {
    const a = moneyRoles[i], b = moneyRoles[j];
    check(`roles_${a}_ne_${b}`,
      parsed[a] !== null && parsed[b] !== null && parsed[a] !== parsed[b],
      `roles_collapsed:${a}=${b}`);
  }
}
// The gate token is a creator parameter, so each token needs its own
// anonymizer; sharing one across tokens would clear the wrong asset.
check("token_gate_anonymizers_distinct_per_token",
  parsed.token_gate_strk !== null && parsed.token_gate_usdc !== null &&
    parsed.token_gate_strk !== parsed.token_gate_usdc);
// Legacy single-anonymizer var, when present, must agree with the STRK
// one it aliases instead of pointing somewhere stale.
if (vars.TOKEN_GATE_ANONYMIZER_ADDRESS !== undefined) {
  check("token_gate_legacy_alias_matches_strk",
    parseFelt(vars.TOKEN_GATE_ANONYMIZER_ADDRESS) === parsed.token_gate_strk);
}

// --- Cross-checks: config vs compiled constants vs truth sheet -------
function sourceConstant(path, pattern) {
  try {
    const match = readBounded(path).match(pattern);
    return match ? parseFelt(match[1]) : null;
  } catch {
    return null;
  }
}
check("usdc_config_matches_compiled_constant",
  sourceConstant("src/payments.ts", /SEPOLIA_USDC_ADDRESS\s*=\s*"(0x[0-9a-fA-F]+)"/) === parsed.usdc);
check("pool_config_matches_bridge_constant",
  sourceConstant("src/privacy-bridge.ts", /pool:\s*"(0x[0-9a-fA-F]+)"/) === parsed.pool);

let truthSheet = "";
try { truthSheet = readBounded("docs/evidence-and-truth-sheet.md"); } catch { /* check fails below */ }
for (const [key, surface] of Object.entries({
  strk20: "STRK20", privacy_bridge: "Privacy Bridge",
  token_gated: "Token-gated", mainnet: "Mainnet",
})) {
  check(`truth_sheet_covers_${key}`, truthSheet.includes(surface));
}
check("truth_sheet_mainnet_blocked", /Mainnet[^\n]*Blocked/.test(truthSheet));

// Explicit skips: a preflight that cannot check something says so.
// These need a live RPC or a real wallet and stay human/E2E steps.
const skipped = [
  ...(beneficiaryInConfig ? [] : ["beneficiary_role_distinctness:secret_not_in_repo_config"]),
  "onchain_class_existence:needs_rpc",
  "pool_fee_and_note_maturity:needs_rpc_or_wallet",
  "shielded_balance_and_nonce:needs_wallet",
  "simulate_before_proving:needs_wallet",
  "emergency_exit_path:needs_wallet_e2e",
];

const ok = failures.length === 0;
console.log(JSON.stringify({
  ok,
  offline: true,
  sends_transactions: false,
  network: vars.STARKNET_CHAIN_ID === "SN_SEPOLIA" ? "SN_SEPOLIA" : null,
  checks,
  skipped,
  failures,
}, null, 2));
process.exit(ok ? 0 : 1);
