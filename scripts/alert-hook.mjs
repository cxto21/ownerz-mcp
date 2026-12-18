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
];

export const ALERT_SEVERITIES = ["info", "warning", "high", "critical"];

export function buildAlertPayload({ event, severity = "warning", environment = "unknown", now = new Date() } = {}) {
  if (!ALERT_EVENTS.includes(event)) throw new Error(`unknown_alert_event:${event}`);
  if (!ALERT_SEVERITIES.includes(severity)) throw new Error(`unknown_alert_severity:${severity}`);
  return {
    schema_version: "ownerz.alert.v1",
    service: "ownerz-mcp",
    event,
    severity,
    environment: String(environment).slice(0, 32),
    occurred_at: now.toISOString(),
  };
}

export function alertConfig(env = process.env) {
  const url = env.OWNERZ_ALERT_WEBHOOK_URL ?? "";
  let urlValid = false;
  try {
    const parsed = new URL(url);
    urlValid =
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname));
  } catch {
    urlValid = false;
  }
  return {
    enabled: env.OWNERZ_ALERTS_ENABLED === "true",
    webhook_configured: url.length > 0,
    webhook_url_valid: urlValid,
    token_configured: Boolean(env.OWNERZ_ALERT_WEBHOOK_TOKEN),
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
  const wouldSend = config.enabled && config.webhook_configured && config.webhook_url_valid;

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
          : "webhook_url_invalid",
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
  const args = { event: null, severity: "warning", send: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--event") args.event = argv[++i];
    else if (argv[i] === "--severity") args.severity = argv[++i];
    else if (argv[i] === "--send") args.send = true;
    else throw new Error(`unknown_argument:${argv[i]}`);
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
