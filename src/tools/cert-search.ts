import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

// Certificate Transparency search proxied through the Worker: the agent or
// browser asks Ownerz, Ownerz asks crt.sh server-side, so the queried domain
// is not tied to the caller's IP at crt.sh. Results are public CT records;
// the source is declared honestly as crt.sh. Cached in KV for one hour.
//
// Bounded inputs/outputs (PQC best-practices slice): the upstream body is
// stream-capped by bytes before it is buffered, the number of entries
// shaped into a result is capped, and every per-entry field, name list and
// aggregate set is capped. Anything dropped by a cap is reported honestly
// via `truncated: true` instead of silently pretending completeness.
const CACHE_TTL_SECONDS = 3600;
const FETCH_TIMEOUT_MS = 20_000;
export const CERT_SEARCH_MAX_RESPONSE_BYTES = 8_000_000;
export const CERT_SEARCH_MAX_LIMIT = 200;
export const CERT_SEARCH_MAX_ENTRIES_PROCESSED = 10_000;
export const CERT_SEARCH_MAX_NAMES_PER_ENTRY = 100;
export const CERT_SEARCH_MAX_UNIQUE_SUBDOMAINS = 5_000;
export const CERT_SEARCH_MAX_ISSUERS = 1_000;
// A DNS name is at most 253 characters (255 with a wildcard label marker);
// longer strings from upstream are not hostnames and are dropped, never
// truncated into a fake name.
const MAX_NAME_LENGTH = 255;
const MAX_ISSUER_DN_LENGTH = 4_096;
const MAX_ISSUER_OUTPUT_LENGTH = 1_024;
const MAX_ISSUER_ORG_LENGTH = 512;
const MAX_SERIAL_LENGTH = 128;
const MAX_DATE_LENGTH = 64;
// Pre-slice the newline-joined SAN list before splitting so one entry with
// a multi-megabyte name_value cannot allocate an unbounded array.
const MAX_NAME_VALUE_LENGTH = CERT_SEARCH_MAX_NAMES_PER_ENTRY * (MAX_NAME_LENGTH + 1);

const TOO_LARGE_MESSAGE =
  "Too many CT records for this domain; search a narrower subdomain. No credits were charged.";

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

// Only strings pass through, sliced to a fixed bound; any other JSON type
// from upstream becomes null instead of leaking objects into the output.
function boundedString(value: unknown, maxLength: number): string | null {
  return typeof value === "string" ? value.slice(0, maxLength) : null;
}

// Read an upstream response body with a hard byte cap. The body is consumed
// chunk by chunk and cancelled as soon as the cap is exceeded, so an
// oversized (or endless) crt.sh response is never fully buffered in Worker
// memory the way an unbounded response.text() would buffer it. A declared
// Content-Length over the cap fails fast without reading at all; the
// streamed byte count stays authoritative because the header can lie.
export async function readBoundedResponseText(
  response: Response,
  maxBytes: number = CERT_SEARCH_MAX_RESPONSE_BYTES,
  messages: { tooLarge?: string; unreadable?: string } = {},
): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new OwnerzError("provider_output_too_large", messages.tooLarge ?? TOO_LARGE_MESSAGE, 502);
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      // Check before retaining the chunk: memory held stays within the cap
      // plus at most the one chunk the runtime already handed us.
      if (total + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new OwnerzError("provider_output_too_large", messages.tooLarge ?? TOO_LARGE_MESSAGE, 502);
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    throw new OwnerzError(
      "provider_failed",
      messages.unreadable ?? "crt.sh response could not be read; try again shortly. No credits were charged.",
      502,
    );
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  // Non-fatal decoding matches response.text(): invalid sequences become
  // replacement characters and then fail JSON parsing, not the read.
  return new TextDecoder("utf-8").decode(bytes);
}

// Parse one RDN field from an issuer DN. Values may be quoted and contain
// commas (O="CLOUDFLARE, INC.") or carry escaped commas (O=Foo\, Inc.), so
// splitting naively on commas truncates them to '"CLOUDFLARE'.
export function issuerField(issuer: string, field: string): string | null {
  // Real issuer DNs are a few hundred characters; cap the scan so a hostile
  // multi-megabyte issuer_name cannot make parsing unbounded.
  const bounded = issuer.slice(0, MAX_ISSUER_DN_LENGTH);
  const segments: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < bounded.length; i += 1) {
    const char = bounded[i];
    if (char === "\\" && i + 1 < bounded.length) {
      current += char + bounded[i + 1];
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

interface BoundedEntry {
  entry: CrtShEntry;
  seq: number;
  notBefore: string;
}

// Newest-first ordering, ties keep upstream order (matching the stable
// descending sort this replaces for the uncapped path).
function compareNewestFirst(a: BoundedEntry, b: BoundedEntry): number {
  if (a.notBefore !== b.notBefore) return a.notBefore < b.notBefore ? 1 : -1;
  return a.seq - b.seq;
}

// Select at most `maxEntries` newest entries without sorting the whole
// upstream array: an 8 MB body can carry millions of tiny JSON objects, and
// sorting all of them is the expensive part. A min-heap keyed by
// "worst kept entry" (oldest date, latest sequence on ties) keeps the scan
// linear with one comparison for the common case of an entry older than
// everything kept so far. Non-object elements are dropped.
export function selectNewestCertEntries(
  entries: CrtShEntry[],
  maxEntries: number = CERT_SEARCH_MAX_ENTRIES_PROCESSED,
): BoundedEntry[] {
  const cap = Math.max(0, Math.floor(maxEntries) || 0);
  if (cap === 0) return [];
  const wrap = (entry: CrtShEntry, seq: number): BoundedEntry => ({
    entry,
    seq,
    notBefore: boundedString(entry?.not_before, MAX_DATE_LENGTH) ?? "",
  });
  const isObjectEntry = (entry: unknown): entry is CrtShEntry =>
    typeof entry === "object" && entry !== null && !Array.isArray(entry);

  if (entries.length <= cap) {
    const selected: BoundedEntry[] = [];
    entries.forEach((entry, seq) => {
      if (isObjectEntry(entry)) selected.push(wrap(entry, seq));
    });
    return selected.sort(compareNewestFirst);
  }

  // Heap invariant: heap[0] is the worst kept entry (oldest not_before;
  // on ties the largest seq, i.e. the one the stable sort would drop first).
  const isWorse = (a: BoundedEntry, b: BoundedEntry): boolean =>
    a.notBefore < b.notBefore || (a.notBefore === b.notBefore && a.seq > b.seq);
  const heap: BoundedEntry[] = [];
  const siftUp = (index: number) => {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!isWorse(heap[i], heap[parent])) break;
      [heap[i], heap[parent]] = [heap[parent], heap[i]];
      i = parent;
    }
  };
  const siftDown = (index: number) => {
    let i = index;
    for (;;) {
      const left = i * 2 + 1;
      const right = left + 1;
      let worst = i;
      if (left < heap.length && isWorse(heap[left], heap[worst])) worst = left;
      if (right < heap.length && isWorse(heap[right], heap[worst])) worst = right;
      if (worst === i) break;
      [heap[i], heap[worst]] = [heap[worst], heap[i]];
      i = worst;
    }
  };

  entries.forEach((entry, seq) => {
    if (!isObjectEntry(entry)) return;
    const candidate = wrap(entry, seq);
    if (heap.length < cap) {
      heap.push(candidate);
      siftUp(heap.length - 1);
    } else if (candidate.notBefore > heap[0].notBefore) {
      // Strictly newer than the worst kept entry. Equal dates never
      // replace: the kept entry came first upstream, as in a stable sort.
      heap[0] = candidate;
      siftDown(0);
    }
  });
  return heap.sort(compareNewestFirst);
}

export function shapeCertResults(domain: string, entries: CrtShEntry[], limit: number, now = Date.now()) {
  const boundedLimit = Math.min(
    CERT_SEARCH_MAX_LIMIT,
    Math.max(0, Math.floor(limit) || 0),
  );
  const selected = selectNewestCertEntries(entries);
  let truncated = selected.length < entries.length;
  const subdomains = new Set<string>();
  const issuers = new Set<string>();
  let active = 0, expired = 0;
  const seen = new Set<string>();
  const certificates = [];
  for (const { entry } of selected) {
    const rawNames = typeof entry.name_value === "string"
      ? entry.name_value
      : typeof entry.common_name === "string"
        ? entry.common_name
        : "";
    if (rawNames.length > MAX_NAME_VALUE_LENGTH) truncated = true;
    const allNames = [...new Set(rawNames
      .slice(0, MAX_NAME_VALUE_LENGTH)
      .split("\n").map((n) => n.trim().toLowerCase()).filter(Boolean))];
    const names = allNames
      .filter((name) => name.length <= MAX_NAME_LENGTH)
      .slice(0, CERT_SEARCH_MAX_NAMES_PER_ENTRY);
    if (names.length < allNames.length) truncated = true;
    for (const name of names) {
      if (subdomains.has(name)) continue;
      if (subdomains.size >= CERT_SEARCH_MAX_UNIQUE_SUBDOMAINS) {
        truncated = true;
        continue;
      }
      subdomains.add(name);
    }
    const issuerDn = boundedString(entry.issuer_name, MAX_ISSUER_DN_LENGTH) ?? "";
    const issuer = issuerDn.slice(0, MAX_ISSUER_OUTPUT_LENGTH);
    const issuerOrg = (
      issuerField(issuerDn, "O") ?? issuerField(issuerDn, "CN") ?? issuer
    ).slice(0, MAX_ISSUER_ORG_LENGTH);
    if (issuerOrg && !issuers.has(issuerOrg)) {
      if (issuers.size >= CERT_SEARCH_MAX_ISSUERS) truncated = true;
      else issuers.add(issuerOrg);
    }
    const notAfter = boundedString(entry.not_after, MAX_DATE_LENGTH);
    const isExpired = notAfter ? Date.parse(notAfter) < now : false;
    if (isExpired) expired += 1; else active += 1;
    const id = typeof entry.id === "number" && Number.isFinite(entry.id) ? entry.id : null;
    const serialNumber = boundedString(entry.serial_number, MAX_SERIAL_LENGTH);
    const dedupeKey = `${id ?? ""}:${serialNumber ?? ""}:${names.join(",")}`;
    if (seen.has(dedupeKey) || certificates.length >= boundedLimit) continue;
    seen.add(dedupeKey);
    certificates.push({
      id,
      common_name: boundedString(entry.common_name, MAX_NAME_LENGTH),
      names,
      issuer: issuerOrg || null,
      issuer_name: issuer || null,
      not_before: boundedString(entry.not_before, MAX_DATE_LENGTH),
      not_after: notAfter,
      expired: isExpired,
      serial_number: serialNumber,
      entry_timestamp: boundedString(entry.entry_timestamp, MAX_DATE_LENGTH),
    });
  }
  return {
    domain,
    source: "crt.sh",
    source_url: `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}`,
    total_certificates: entries.length,
    processed_certificates: selected.length,
    truncated,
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
    output: { certificates: "Deduped CT records with names, issuer, validity and expired flag", unique_subdomains: "Names seen in CT logs (bounded)", issuers: "Certificate authorities seen (bounded)", truncated: "True when a size cap dropped records or names", source: "crt.sh" },
  },
  async run(input, env) {
    const domain = normalizeDomain(input.domain);
    const limit = Math.min(CERT_SEARCH_MAX_LIMIT, Math.max(1, Math.round(Number(input.limit ?? 50) || 50)));
    // v2: bounded result shape (processed_certificates/truncated); never
    // serve a pre-cap cached payload.
    const cacheKey = `cert:v2:${domain}:${limit}`;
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
    const text = await readBoundedResponseText(response);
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
