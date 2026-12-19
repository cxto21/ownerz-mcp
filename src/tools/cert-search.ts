import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

// Certificate Transparency search proxied through the Worker: the agent or
// browser asks Ownerz, Ownerz asks crt.sh server-side, so the queried domain
// is not tied to the caller's IP at crt.sh. Results are public CT records;
// the source is declared honestly as crt.sh. Cached in KV for one hour.
const CACHE_TTL_SECONDS = 3600;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 8_000_000;
export const CERT_SEARCH_MAX_LIMIT = 200;

export function normalizeDomain(value: unknown): string {
  let raw = String(value ?? "").trim().toLowerCase();
  if (!raw) throw new OwnerzError("invalid_input", "domain is required");
  raw = raw.replace(/^https?:\/\//, "").replace(/^\*\./, "");
  raw = raw.split(/[/?#]/)[0].split(":")[0].replace(/\.$/, "");
  let hostname = raw;
  try { hostname = new URL(`https://${raw}`).hostname; } catch { /* validated below */ }
  if (
    hostname.length > 253 || !hostname.includes(".") ||
    !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname) ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
  ) {
    throw new OwnerzError("invalid_input", "domain must be a public domain name such as example.com");
  }
  return hostname;
}

interface CrtShEntry {
  id?: number; issuer_name?: string; common_name?: string; name_value?: string;
  not_before?: string; not_after?: string; serial_number?: string; entry_timestamp?: string;
}

// Parse one RDN field from an issuer DN. Values may be quoted and contain
// commas (O="CLOUDFLARE, INC.") or carry escaped commas (O=Foo\, Inc.), so
// splitting naively on commas truncates them to '"CLOUDFLARE'.
export function issuerField(issuer: string, field: string): string | null {
  const segments: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < issuer.length; i += 1) {
    const char = issuer[i];
    if (char === "\\" && i + 1 < issuer.length) {
      current += char + issuer[i + 1];
      i += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
      current += char;
    } else if (char === "," && !inQuotes) {
      segments.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  segments.push(current);
  for (const segment of segments) {
    const eq = segment.indexOf("=");
    if (eq < 0) continue;
    if (segment.slice(0, eq).trim().toUpperCase() !== field.toUpperCase()) continue;
    let value = segment.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\\(.)/g, "$1").trim();
    return value || null;
  }
  return null;
}

export function shapeCertResults(domain: string, entries: CrtShEntry[], limit: number, now = Date.now()) {
  const subdomains = new Set<string>();
  const issuers = new Set<string>();
  let active = 0, expired = 0;
  const seen = new Set<string>();
  const certificates = [];
  const sorted = [...entries].sort((a, b) => String(b.not_before ?? "").localeCompare(String(a.not_before ?? "")));
  for (const entry of sorted) {
    const names = [...new Set(String(entry.name_value ?? entry.common_name ?? "")
      .split("\n").map((n) => n.trim().toLowerCase()).filter(Boolean))];
    for (const name of names) subdomains.add(name);
    const issuer = String(entry.issuer_name ?? "");
    const issuerOrg = issuerField(issuer, "O") ?? issuerField(issuer, "CN") ?? issuer;
    if (issuerOrg) issuers.add(issuerOrg);
    const notAfter = entry.not_after ?? null;
    const isExpired = notAfter ? Date.parse(notAfter) < now : false;
    if (isExpired) expired += 1; else active += 1;
    const dedupeKey = `${entry.id ?? ""}:${entry.serial_number ?? ""}:${names.join(",")}`;
    if (seen.has(dedupeKey) || certificates.length >= limit) continue;
    seen.add(dedupeKey);
    certificates.push({
      id: entry.id ?? null,
      common_name: entry.common_name ?? null,
      names,
      issuer: issuerOrg || null,
      issuer_name: issuer || null,
      not_before: entry.not_before ?? null,
      not_after: notAfter,
      expired: isExpired,
      serial_number: entry.serial_number ?? null,
      entry_timestamp: entry.entry_timestamp ?? null,
    });
  }
  return {
    domain,
    source: "crt.sh",
    source_url: `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}`,
    total_certificates: entries.length,
    returned: certificates.length,
    active_certificates: active,
    expired_certificates: expired,
    unique_subdomains: [...subdomains].sort(),
    issuers: [...issuers].sort(),
    certificates,
  };
}

export const certSearchTool: ToolModule = {
  manifest: {
    id: "cert_search", family: "security", title: "Certificate transparency search",
    description: "Search public Certificate Transparency records for a domain and its subdomains through Ownerz (source: crt.sh). The query leaves from Ownerz, not from your IP. Free with daily caps; results cached for one hour.",
    taskKeywords: ["certificate", "transparency", "crt.sh", "ssl", "tls", "subdomain", "domain", "ct", "issuer", "expiry"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "crt.sh",
    input: { domain: "Public domain, e.g. example.com", limit: "Certificates to return, 1-200 (default 50)" },
    output: { certificates: "Deduped CT records with names, issuer, validity and expired flag", unique_subdomains: "All names seen in CT logs", issuers: "Certificate authorities seen", source: "crt.sh" },
  },
  async run(input, env) {
    const domain = normalizeDomain(input.domain);
    const limit = Math.min(CERT_SEARCH_MAX_LIMIT, Math.max(1, Math.round(Number(input.limit ?? 50) || 50)));
    const cacheKey = `cert:v1:${domain}:${limit}`;
    const cached = env?.KV ? await env.KV.get(cacheKey, "json").catch(() => null) : null;
    if (cached) return { ...(cached as Record<string, unknown>), cached: true };

    // crt.sh intermittently answers 502 or stalls. One bounded retry of
    // this idempotent GET inside the same overall budget absorbs that;
    // failure after the retry still charges nothing (free tool, and the
    // run wrapper refunds any reservation on error).
    const deadline = Date.now() + FETCH_TIMEOUT_MS;
    let response: Response | null = null;
    let lastStatus: number | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      try {
        response = await fetch(`https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`, {
          headers: { accept: "application/json", "user-agent": "Ownerz cert_search (https://ownerz-mcp.naiam-founders.workers.dev)" },
          signal: AbortSignal.timeout(Math.min(9_000, remaining)),
        });
      } catch {
        response = null;
        lastStatus = null;
      }
      if (response?.ok) break;
      if (response) {
        lastStatus = response.status;
        await response.body?.cancel().catch(() => undefined);
        response = null;
        // Only upstream 5xx is retried; a 4xx would fail identically.
        if (lastStatus < 500) break;
      }
      if (attempt === 0 && deadline - Date.now() > 1_000) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (!response) {
      throw new OwnerzError(
        "provider_failed",
        lastStatus
          ? `crt.sh returned HTTP ${lastStatus}; try again shortly. No credits were charged.`
          : "crt.sh did not answer in time; try again shortly. No credits were charged.",
        502,
      );
    }
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      throw new OwnerzError("provider_output_too_large", "Too many CT records for this domain; search a narrower subdomain. No credits were charged.", 502);
    }
    let entries: CrtShEntry[];
    try { entries = JSON.parse(text) as CrtShEntry[]; } catch {
      throw new OwnerzError("provider_failed", "crt.sh returned an unreadable response. No credits were charged.", 502);
    }
    if (!Array.isArray(entries)) entries = [];
    const result = { ...shapeCertResults(domain, entries, limit), cached: false, queried_at: new Date().toISOString() };
    if (env?.KV) await env.KV.put(cacheKey, JSON.stringify(result), { expirationTtl: CACHE_TTL_SECONDS }).catch(() => undefined);
    return result;
  },
};
