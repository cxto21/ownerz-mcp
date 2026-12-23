#!/usr/bin/env node
/**
 * Ownerz operations alert hook (env-gated webhook, dry-run by default).
 *
 * Safety contract:
 * - Without --send this script NEVER makes a network request. It prints the
 *   payload it would send and whether sending is configured.
 * - With --send it still sends nothing unless BOTH env vars are set:
 *     OWNERZ_ALERTS_ENABLED=true
 *     OWNERZ_ALERT_WEBHOOK_URL=https://...   (http allowed only for localhost)
 * - Optional OWNERZ_ALERT_WEBHOOK_TOKEN is sent as a bearer header and is
 *   never printed.
 * - Payloads are allowlisted: event code, severity, service, environment,
 *   timestamp, and a short operator summary code. No file content, emails,
 *   API keys, wallet signatures, or account data ever enter the payload.
 *
 * Usage:
 *   node scripts/alert-hook.mjs --event health_failed --severity critical
 *   OWNERZ_ALERTS_ENABLED=true OWNERZ_ALERT_WEBHOOK_URL=https://example.invalid/hook \
 *     node scripts/alert-hook.mjs --event backup_verify_failed --severity high --send
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const ALERT_EVENTS = [
  "health_failed",
  "database_unavailable",
  "configuration_attention_required",
  "backup_verify_failed",
  "restore_drill_failed",
  "rate_limit_spike",
  "kill_switch_changed",
  "topup_verification_failures",
  "refund_spike",
  "audit_write_failures",
  "secret_rotation_completed",
  "secret_rotation_failed",
  "reconciliation_mismatch",
  "release_owed_stale",
  "operational_block_changed",
  "stale_reservation",
];

export const ALERT_SEVERITIES = ["info", "warning", "high", "critical"];

export function buildAlertPayload({ event, severity = "warning", environment = "unknown", now = new Date() } = {}) {
  if (!ALERT_EVENTS.includes(event)) throw new Error("unknown_alert_event");
  if (!ALERT_SEVERITIES.includes(severity)) throw new Error("unknown_alert_severity");
  // Environment is an operator label, never free-form text: allowlist its
  // charset so a misconfigured env var cannot smuggle data into payloads.
  const envLabel = /^[A-Za-z0-9._-]{1,32}$/.test(String(environment)) ? String(environment) : "unknown";
  return {
    schema_version: "ownerz.alert.v1",
    service: "ownerz-mcp",
    event,
    severity,
    environment: envLabel,
    occurred_at: now.toISOString(),
  };
}

export function alertConfig(env = process.env) {
  const url = typeof env.OWNERZ_ALERT_WEBHOOK_URL === "string" ? env.OWNERZ_ALERT_WEBHOOK_URL : "";
  const token = typeof env.OWNERZ_ALERT_WEBHOOK_TOKEN === "string" ? env.OWNERZ_ALERT_WEBHOOK_TOKEN : "";
  let urlValid = false;
  try {
    const parsed = new URL(url);
    // No embedded credentials or fragment: the bearer token travels in the
    // header only, and a credentialed URL would leak via logs/history.
    urlValid =
      url.length <= 2048 &&
      !parsed.username && !parsed.password && !parsed.hash &&
      (parsed.protocol === "https:" ||
        (parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)));
  } catch {
    urlValid = false;
  }
  const tokenValid = token.length === 0 || (/^[!-~]{1,512}$/.test(token));
  return {
    enabled: env.OWNERZ_ALERTS_ENABLED === "true",
    webhook_configured: url.length > 0,
    webhook_url_valid: urlValid,
    token_configured: token.length > 0,
    token_valid: tokenValid,
  };
}

/**
 * Decide + optionally perform a send. `fetchImpl` is injectable for tests.
 * Returns a status object; never includes the webhook URL or token.
 */
export async function dispatchAlert({ event, severity, send = false, env = process.env, fetchImpl = fetch } = {}) {
  const payload = buildAlertPayload({
    event,
    severity,
    environment: env.OWNERZ_ENVIRONMENT ?? "unknown",
  });
  const config = alertConfig(env);
  const wouldSend = config.enabled && config.webhook_configured && config.webhook_url_valid && config.token_valid;

  if (!send) {
    return { ok: true, sent: false, dry_run: true, would_send: wouldSend, config, payload };
  }
  if (!wouldSend) {
    return {
      ok: true,
      sent: false,
      dry_run: false,
      would_send: false,
      skipped_reason: !config.enabled
        ? "alerts_not_enabled"
        : !config.webhook_configured
          ? "webhook_not_configured"
          : !config.webhook_url_valid
            ? "webhook_url_invalid"
            : "webhook_token_invalid",
      config,
      payload,
    };
  }

  const headers = { "content-type": "application/json" };
  if (env.OWNERZ_ALERT_WEBHOOK_TOKEN) {
    headers.authorization = `Bearer ${env.OWNERZ_ALERT_WEBHOOK_TOKEN}`;
  }
  const response = await fetchImpl(env.OWNERZ_ALERT_WEBHOOK_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
    // Never follow a redirect with the bearer token attached.
    redirect: "error",
  });
  return {
    ok: response.ok,
    sent: true,
    dry_run: false,
    would_send: true,
    http_status: response.status,
    config,
    payload,
  };
}

function parseArgs(argv) {
  if (argv.length > 8) throw new Error("too_many_arguments");
  const args = { event: null, severity: "warning", send: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (seen.has(flag)) throw new Error("duplicate_argument");
    seen.add(flag);
    if (flag === "--event" || flag === "--severity") {
      const value = argv[++i];
      if (!value || value.startsWith("--") || value.length > 64) throw new Error(`missing_value:${flag}`);
      if (flag === "--event") args.event = value;
      else args.severity = value;
    } else if (flag === "--send") args.send = true;
    else throw new Error("unknown_argument");
  }
  if (!args.event) throw new Error("missing_argument:--event");
  return args;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    const result = await dispatchAlert(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    console.error(JSON.stringify({ ok: false, sent: false, error: String(error?.message ?? "alert_failed") }));
    process.exit(1);
  }
}
