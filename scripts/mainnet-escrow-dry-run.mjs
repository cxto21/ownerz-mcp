#!/usr/bin/env node
/**
 * Mainnet escrow deploy simulation / dry-run. Sends nothing, holds no
 * keys, opens no network connection, and refuses mainnet execution:
 * it only prints the exact declare/deploy/wire sequence an operator
 * would run after the per-rail Ethan gate in
 * docs/mainnet-rails-checklist.md clears, with validated inputs.
 *
 * Usage:
 *   node scripts/mainnet-escrow-dry-run.mjs \
 *     --network sepolia|mainnet-plan \
 *     --owner 0x... --operator 0x... [--helper 0x...]
 *
 * `--network mainnet` is refused on purpose: a plan is printable, an
 * execution path is not present in this script at all.
 */
const args = process.argv.slice(2);
const opts = {};
for (let i = 0; i < args.length; i += 1) {
  const flag = args[i];
  if (!["--network", "--owner", "--operator", "--helper"].includes(flag)) {
    console.error(JSON.stringify({ ok: false, error: `unknown_argument:${flag}` }));
    process.exit(2);
  }
  const value = args[++i];
  if (!value || value.length > 80) {
    console.error(JSON.stringify({ ok: false, error: `missing_value:${flag}` }));
    process.exit(2);
  }
  opts[flag.slice(2)] = value;
}

const network = opts.network ?? "sepolia";
if (network === "mainnet") {
  console.error(JSON.stringify({
    ok: false,
    error: "mainnet_execution_refused",
    detail: "This script is a dry-run planner. Mainnet deploy requires the explicit per-rail Ethan gate, legal review, and a separate reviewed execution; use --network mainnet-plan to print the plan.",
  }));
  process.exit(3);
}
if (!["sepolia", "mainnet-plan"].includes(network)) {
  console.error(JSON.stringify({ ok: false, error: "network must be sepolia or mainnet-plan" }));
  process.exit(2);
}

const felt = (value) => typeof value === "string"
  && /^0x[0-9a-fA-F]{1,64}$/.test(value) && !/^0x0+$/.test(value);
for (const name of ["owner", "operator"]) {
  if (!felt(opts[name])) {
    console.error(JSON.stringify({ ok: false, error: `--${name} must be a non-zero felt252 address` }));
    process.exit(2);
  }
}
if (opts.helper !== undefined && !felt(opts.helper)) {
  console.error(JSON.stringify({ ok: false, error: "--helper must be a non-zero felt252 address" }));
  process.exit(2);
}
const norm = (value) => `0x${value.slice(2).toLowerCase().replace(/^0+/, "") || "0"}`;
if (norm(opts.owner) === norm(opts.operator)) {
  console.error(JSON.stringify({
    ok: false,
    error: "owner_and_operator_must_differ",
    detail: "Owner (pause/rotate) and operator (authorize release) are separate keys by design; the lab shortcut of one key for both does not carry to a mainnet candidate.",
  }));
  process.exit(2);
}

const sncastNetwork = network === "sepolia" ? "sepolia" : "mainnet";
console.log(JSON.stringify({
  ok: true,
  dry_run: true,
  sent_anything: false,
  network_plan: network,
  contract: "OwnerzCheckoutV2",
  design: "beneficiary bound at pay time; operator authorize_release; permissionless execute_release to the bound beneficiary only",
  signer_boundary: "Worker holds no fund-moving key. Operator authorizes from its own boundary; beneficiary/keeper/capped relayer executes and pays gas.",
  steps: [
    "scarb build && snforge test (pinned toolchain; beneficiary-bound suite must pass)",
    `sncast --account <${sncastNetwork}-account> declare --contract-name OwnerzCheckoutV2 --network ${sncastNetwork}`,
    `sncast --account <${sncastNetwork}-account> deploy --class-hash <checkout-v2-class-hash> --constructor-calldata ${opts.owner} ${opts.operator} --network ${sncastNetwork}`,
    opts.helper
      ? `sncast --account <owner-account> invoke --contract-address <checkout-v2> --function set_helper --calldata ${opts.helper} --network ${sncastNetwork}`
      : "set_helper stays unset (zero): private path disabled until a helper v2 is deployed and authorized",
    "verify get_payment on a rehearsal intent: beneficiary bound, release_authorized false",
    "authorize_release (operator) then execute_release from a different account; beneficiary paid exactly once",
    "refund rehearsal after short expiry returns to payer even if authorized",
    "record class hash, address, owner, operator in docs/evidence-and-truth-sheet.md in the same change",
  ],
  gates_before_any_mainnet_execution: [
    "explicit Ethan approval naming this rail, beneficiary, and gas budget",
    "legal/terms/refunds/entity closed",
    "scoped security review of this exact contract commit",
    "initial caps and allowlist named; kill switch and reconciliation proven",
    "alert webhook destination configured and test alert received",
  ],
}, null, 2));
