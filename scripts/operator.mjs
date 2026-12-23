#!/usr/bin/env node
/**
 * Ownerz operator CLI (hardening P0): operational blocks, reconciliation,
 * and escrow-release recording through the operator endpoints — no raw SQL.
 *
 * The operator token comes from OWNERZ_OPERATOR_TOKEN in the environment
 * (secret store), is sent as a bearer header, and is never printed.
 * Base URL: OWNERZ_API_BASE (default https://ownerz.naiamstudio.com).
 *
 * Usage:
 *   node scripts/operator.mjs block <flag_key> [reason_code]
 *   node scripts/operator.mjs unblock <flag_key> [reason_code]
 *   node scripts/operator.mjs blocks
 *   node scripts/operator.mjs reconciliation
 *   node scripts/operator.mjs release-owed
 *   node scripts/operator.mjs record-release --intent-id <id> --beneficiary <0x...> --tx-hash <0x...> [--dry-run]
 *   node scripts/operator.mjs record-release --intent-hash <0x...> --beneficiary <0x...> --tx-hash <0x...> [--dry-run]
 *
 * Flag keys: global, a rail (tool_execution, topup_public, topup_private,
 * payment_link, paid_file_unlock, soulbound_badge, channel_payment,
 * private_channel, token_gate, privacy_bridge, trial_key, credit_spend),
 * <rail>:<network>, or network:<network>. Clearing a block can never
 * enable mainnet; mainnet is hard-disabled in code.
 */
const base = (process.env.OWNERZ_API_BASE ?? "https://ownerz.naiamstudio.com").replace(/\/$/, "");
const token = process.env.OWNERZ_OPERATOR_TOKEN ?? "";

function fail(message) {
  console.error(JSON.stringify({ ok: false, error: message }));
  process.exit(2);
}

async function call(method, path, body) {
  if (!token) fail("OWNERZ_OPERATOR_TOKEN is not set in the environment");
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
    fail("OWNERZ_API_BASE must be https (or localhost for local dev)");
  }
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  });
  const text = await response.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text.slice(0, 500) }; }
  console.log(JSON.stringify({ http_status: response.status, ...parsed }, null, 2));
  if (!response.ok) process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (args.length > 10) fail("too_many_arguments");

if (command === "block" || command === "unblock") {
  const [flagKey, reasonCode = "operator_block"] = args;
  if (!flagKey || flagKey.length > 80) fail("usage: block|unblock <flag_key> [reason_code]");
  await call("POST", "/api/operator/operational-block", {
    flag_key: flagKey, blocked: command === "block", reason_code: reasonCode,
  });
} else if (command === "blocks") {
  const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(15000) });
  const health = await response.json();
  console.log(JSON.stringify({
    kill_switch: health.kill_switch,
    operational_blocks: health.operational_blocks,
    rails: health.rails,
    mainnet_enabled: health.mainnet_enabled,
  }, null, 2));
} else if (command === "reconciliation") {
  await call("GET", "/api/operator/reconciliation");
} else if (command === "release-owed") {
  await call("GET", "/api/operator/release-owed");
} else if (command === "record-release") {
  const opts = {};
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (flag === "--dry-run") opts.dry_run = true;
    else if (["--intent-id", "--intent-hash", "--beneficiary", "--tx-hash"].includes(flag)) {
      const value = args[++i];
      if (!value || value.length > 128) fail(`missing_value:${flag}`);
      opts[flag.slice(2).replaceAll("-", "_")] = value;
    } else fail(`unknown_argument:${flag}`);
  }
  if (!opts.beneficiary || !opts.tx_hash || (!opts.intent_id && !opts.intent_hash)) {
    fail("usage: record-release (--intent-id <id> | --intent-hash <0x...>) --beneficiary <0x...> --tx-hash <0x...> [--dry-run]");
  }
  // The server refuses a beneficiary that does not match the intent's
  // recorded beneficiary (and, for top-ups, the configured beneficiary).
  await call("POST", "/api/operator/escrow-release", opts);
} else {
  fail("usage: operator.mjs block|unblock|blocks|reconciliation|release-owed|record-release ...");
}
