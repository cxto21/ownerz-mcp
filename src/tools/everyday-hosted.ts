import { EVERYDAY_TOOLS, type EverydayToolDef } from "../everyday-definitions";
import { validatePreviewUrl } from "../responsive";
import { OwnerzError, type Env } from "../types";
import { freeManifest } from "./free-shared";
import type { ToolModule } from "./types";
import { fetchZorRaw } from "./zor-proxy";
import { normalizeDomain, readBoundedResponseText } from "./cert-search";
import { normalizeAddress } from "../wallet";
import { resolveNetworkConfig, type Network } from "../network";

async function rpc(env: Env, method: string, params: unknown, network: Network): Promise<any> {
  const rpcUrl = resolveNetworkConfig(env, network).rpcUrl;
  if (!rpcUrl) throw new OwnerzError("provider_failed", "No Starknet RPC configured for that network", 502);
  let response: Response;
  try {
    response = await fetch(rpcUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch { throw new OwnerzError("provider_failed", "Starknet RPC request failed", 502); }
  const text = await readBoundedResponseText(response, 2_000_000, {
    tooLarge: "Starknet RPC response too large", unreadable: "Starknet RPC response unreadable",
  });
  let body: any;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!response.ok || !body || body.error) {
    throw new OwnerzError("provider_failed", String(body?.error?.message ?? "Starknet RPC request failed").slice(0, 200), 502);
  }
  return body.result;
}

const hosted = EVERYDAY_TOOLS.filter((t) => t.kind === "hosted");
const def = (id: string): EverydayToolDef => hosted.find((t) => t.id === id)!;
const str = (input: Record<string, unknown>, key: string, max = 100_000): string => {
  const value = input[key];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new OwnerzError("invalid_input", `${key} must be text`);
  if (value.length > max) throw new OwnerzError("invalid_input", `${key} is too long`);
  return value;
};
const num = (input: Record<string, unknown>, key: string, fallback: number): number => {
  const raw = input[key];
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (typeof raw !== "number" && typeof raw !== "string") throw new OwnerzError("invalid_input", `${key} must be a number`);
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new OwnerzError("invalid_input", `${key} must be a finite number`);
  return value;
};
const csvCell = (value: unknown) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};
const toCsv = (rows: Record<string, unknown>[]) => {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  return [headers.join(","), ...rows.map((row) => headers.map((h) => csvCell(row[h])).join(","))].join("\n");
};

async function fetchJson(url: string, maxBytes = 1_000_000, headers: Record<string, string> = {}): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new OwnerzError("provider_failed", "Public data source did not answer. Try again shortly.", 502);
  }
  if (response.status === 429) throw new OwnerzError("provider_rate_limited", "Public data source is rate limited. Try again shortly.", 429);
  if (!response.ok) throw new OwnerzError("provider_failed", `Public data source returned HTTP ${response.status}.`, 502);
  const text = await readBoundedResponseText(response, maxBytes, {
    tooLarge: "Public data response was too large.",
    unreadable: "Public data response could not be read.",
  });
  try { return JSON.parse(text); } catch { throw new OwnerzError("provider_failed", "Public data source returned invalid JSON.", 502); }
}

async function currency(input: Record<string, unknown>, env: Env) {
  const amount = num(input, "amount", 1);
  const from = str(input, "from", 3).trim().toUpperCase() || "USD";
  const to = str(input, "to", 3).trim().toUpperCase() || "EUR";
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) throw new OwnerzError("invalid_input", "Use 3-letter currency codes");
  if (from === to) return { amount, from, to, rate: 1, converted: amount, reference: true };
  const cacheKey = `everyday:fx:${from}:${to}`;
  let rate: number | null = null;
  let date: string | null = null;
  try {
    const cached = await env.KV.get(cacheKey, "json") as any;
    if (cached && Number.isFinite(cached.rate)) { rate = cached.rate; date = cached.date ?? null; }
  } catch { /* cache is optional */ }
  if (rate === null) {
    const data = await fetchJson(`https://api.frankfurter.dev/v2/rates?base=${from}&quotes=${to}`, 100_000);
    const rows = Array.isArray(data) ? data : data?.rates ? [{ quote: to, rate: data.rates[to], date: data.date }] : [];
    const row = rows.find((r: any) => String(r.quote ?? r.currency ?? "").toUpperCase() === to) ?? rows[0];
    rate = Number(row?.rate);
    date = typeof row?.date === "string" ? row.date : typeof data?.date === "string" ? data.date : null;
    if (!Number.isFinite(rate) || rate <= 0) throw new OwnerzError("provider_failed", "Reference rate unavailable for that pair.", 502);
    try { await env.KV.put(cacheKey, JSON.stringify({ rate, date }), { expirationTtl: 3600 }); } catch { /* optional */ }
  }
  return {
    amount, from, to, rate, converted: amount * rate, date, reference: true,
    note: "Central-bank reference rate, not a trading or settlement rate.",
  };
}

const UNITS: Record<string, Record<string, number>> = {
  length: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  mass: { mg: 0.000001, g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237 },
  volume: { ml: 0.001, l: 1, gal: 3.785411784, cup: 0.2365882365, floz: 0.0295735295625 },
  data: { b: 1, kb: 1000, mb: 1_000_000, gb: 1_000_000_000, kib: 1024, mib: 1048576, gib: 1073741824 },
  area: { mm2: 0.000001, cm2: 0.0001, m2: 1, km2: 1000000, ha: 10000, acre: 4046.8564224, ft2: 0.09290304, mi2: 2589988.110336 },
  speed: { "m/s": 1, "km/h": 0.2777777778, mph: 0.44704, knot: 0.5144444444 },
};
function unit(input: Record<string, unknown>) {
  const amount = num(input, "amount", 1);
  const from = str(input, "from", 16).trim().toLowerCase();
  const to = str(input, "to", 16).trim().toLowerCase();
  if ((from === "c" || from === "f" || from === "k") && (to === "c" || to === "f" || to === "k")) {
    const celsius = from === "c" ? amount : from === "f" ? (amount - 32) * 5 / 9 : amount - 273.15;
    const converted = to === "c" ? celsius : to === "f" ? celsius * 9 / 5 + 32 : celsius + 273.15;
    return { amount, from, to, converted, category: "temperature" };
  }
  for (const [category, table] of Object.entries(UNITS)) {
    if (from in table && to in table) return { amount, from, to, converted: amount * table[from] / table[to], category };
  }
  throw new OwnerzError("invalid_input", "Units must belong to the same category: length, mass, volume, area, data, speed or temperature (c/f/k)");
}

function timezone(input: Record<string, unknown>) {
  const raw = str(input, "datetime", 64).trim();
  const from = str(input, "from", 64).trim() || "UTC";
  const to = str(input, "to", 64).trim() || "UTC";
  const date = new Date(raw);
  if (!raw || Number.isNaN(date.getTime())) throw new OwnerzError("invalid_input", "datetime must be an ISO date-time");
  const format = (zone: string) => {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: zone, dateStyle: "full", timeStyle: "long",
      }).format(date);
    } catch { throw new OwnerzError("invalid_input", `Unknown timezone: ${zone}`); }
  };
  return { input: raw, from, from_formatted: format(from), to, to_formatted: format(to), utc: date.toISOString() };
}

function wordCounter(input: Record<string, unknown>) {
  const text = str(input, "text", 200_000);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const sentences = (text.match(/[^.!?]+[.!?]+/g) ?? []).length;
  return {
    words, characters: text.length, characters_no_spaces: text.replace(/\s/g, "").length,
    lines: text ? text.split(/\r\n|\r|\n/).length : 0, sentences,
    paragraphs: text.trim() ? text.trim().split(/\n\s*\n/).length : 0,
    reading_minutes: Math.ceil(words / 200), speaking_minutes: Math.ceil(words / 130),
  };
}

function textCleaner(input: Record<string, unknown>) {
  let text = str(input, "text", 200_000);
  const mode = str(input, "mode", 32).trim().toLowerCase() || "clean";
  if (mode === "clean") text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  else if (mode === "dedupe-lines") text = [...new Set(text.split(/\r?\n/))].join("\n");
  else if (mode === "sort-lines") text = text.split(/\r?\n/).sort((a, b) => a.localeCompare(b)).join("\n");
  else if (mode === "uppercase") text = text.toUpperCase();
  else if (mode === "lowercase") text = text.toLowerCase();
  else if (mode === "title") text = text.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase());
  else if (mode === "slug") text = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  else if (mode === "strip-html") text = text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  else throw new OwnerzError("invalid_input", "mode must be clean, dedupe-lines, sort-lines, uppercase, lowercase, title, slug or strip-html");
  return { mode, text, characters: text.length };
}

const metaValue = (html: string, names: string[]) => {
  for (const name of names) {
    const re = new RegExp(`<meta[^>]+(?:name|property)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*content=["']([^"']*)["']`, "i");
    const alt = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i");
    const match = html.match(re) ?? html.match(alt);
    if (match) return match[1].slice(0, 2000);
  }
  return null;
};

async function seoPreview(input: Record<string, unknown>) {
  const url = str(input, "url", 2048);
  const page = await fetchZorRaw(url, { maxBodyBytes: 1_000_000, allow: /text\/html|application\/xhtml/i });
  const html = page.text;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1].replace(/\s+/g, " ").trim().slice(0, 500) ?? null;
  const canonical = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)?.[1]
    ?? html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i)?.[1] ?? null;
  const result = {
    url: page.url, final_url: page.final_url, status: page.status, title,
    description: metaValue(html, ["description"]),
    robots: metaValue(html, ["robots"]),
    canonical: canonical?.slice(0, 2048) ?? null,
    og: {
      title: metaValue(html, ["og:title"]), description: metaValue(html, ["og:description"]),
      image: metaValue(html, ["og:image"]), type: metaValue(html, ["og:type"]), url: metaValue(html, ["og:url"]),
    },
    twitter: {
      card: metaValue(html, ["twitter:card"]), title: metaValue(html, ["twitter:title"]),
      description: metaValue(html, ["twitter:description"]), image: metaValue(html, ["twitter:image"]),
    },
    h1_count: Math.min(1000, (html.match(/<h1[\s>]/gi) ?? []).length),
    images_missing_alt: Math.min(1000, (html.match(/<img(?![^>]*\balt=)[^>]*>/gi) ?? []).length),
    truncated: page.truncated,
  };
  const warnings: string[] = [];
  if (!result.title) warnings.push("Missing title");
  if (result.title && (result.title.length < 15 || result.title.length > 70)) warnings.push("Title length outside 15-70 characters");
  if (!result.description) warnings.push("Missing meta description");
  if (!result.og.image) warnings.push("Missing Open Graph image");
  if (!result.canonical) warnings.push("Missing canonical link");
  if (result.h1_count !== 1) warnings.push(`Expected one H1, found ${result.h1_count}`);
  return { ...result, warnings };
}

async function brokenLinks(input: Record<string, unknown>) {
  const url = str(input, "url", 2048);
  const limit = Math.min(50, Math.max(1, Math.floor(num(input, "limit", 25))));
  const page = await fetchZorRaw(url, { maxBodyBytes: 1_000_000, allow: /text\/html|application\/xhtml/i });
  const hrefs = [...page.text.matchAll(/<a[^>]+href=["']([^"'#]+)["']/gi)].map((m) => m[1]);
  const unique: string[] = [];
  for (const href of hrefs) {
    try {
      const resolved = new URL(href, page.final_url);
      if (!/^https?:$/.test(resolved.protocol)) continue;
      const clean = resolved.toString();
      if (!unique.includes(clean)) unique.push(clean);
    } catch { /* invalid links counted below */ }
    if (unique.length >= limit) break;
  }
  const results: { url: string; status: number | null; ok: boolean; error?: string }[] = [];
  for (let i = 0; i < unique.length; i += 5) {
    const batch = unique.slice(i, i + 5);
    results.push(...await Promise.all(batch.map(async (link) => {
      const validated = validatePreviewUrl(link);
      if (!validated.ok) return { url: link, status: null, ok: false, error: validated.error };
      try {
        const response = await fetch(validated.url, {
          method: "GET", redirect: "manual",
          headers: { "user-agent": "OwnerzLinkChecker/1.0" },
          signal: AbortSignal.timeout(8_000),
        });
        await response.body?.cancel().catch(() => undefined);
        return { url: link, status: response.status, ok: response.status < 400 };
      } catch {
        return { url: link, status: null, ok: false, error: "No response" };
      }
    })));
  }
  return {
    url: page.final_url, checked: results.length, broken: results.filter((r) => !r.ok).length,
    results, truncated: hrefs.length > unique.length,
    note: "Redirects are reported by status and not followed for each link.",
  };
}

async function dnsTxt(name: string): Promise<string[]> {
  const data = await fetchJson(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
    200_000, { accept: "application/dns-json" },
  );
  const answers = Array.isArray(data?.Answer) ? data.Answer : [];
  return answers.filter((a: any) => Number(a.type) === 16).slice(0, 20).map((a: any) =>
    String(a.data ?? "").replace(/"\s+"/g, "").replace(/^"|"$/g, "").slice(0, 4096));
}

async function emailAuth(input: Record<string, unknown>) {
  const domain = normalizeDomain(str(input, "domain", 253));
  const selector = str(input, "selector", 63).trim().toLowerCase() || "default";
  if (!/^[a-z0-9_-]+$/.test(selector)) throw new OwnerzError("invalid_input", "selector must be a DKIM selector label");
  const [root, dmarc, dkim] = await Promise.all([
    dnsTxt(domain), dnsTxt(`_dmarc.${domain}`), dnsTxt(`${selector}._domainkey.${domain}`),
  ]);
  const spf = root.filter((r) => /^v=spf1\b/i.test(r));
  const dmarcRecords = dmarc.filter((r) => /^v=DMARC1\b/i.test(r));
  const dkimRecords = dkim.filter((r) => /(?:^|;)\s*(?:v=DKIM1|p=)/i.test(r));
  const warnings: string[] = [];
  if (spf.length !== 1) warnings.push(`Expected one SPF record, found ${spf.length}`);
  if (spf[0] && /\+all\b/.test(spf[0])) warnings.push("SPF +all allows anyone to send as this domain");
  if (!dmarcRecords.length) warnings.push("No DMARC record found");
  if (dmarcRecords[0] && /p=none\b/i.test(dmarcRecords[0])) warnings.push("DMARC policy is monitor-only (p=none)");
  if (!dkimRecords.length) warnings.push(`No DKIM record for selector ${selector}`);
  return { domain, selector, spf, dmarc: dmarcRecords, dkim: dkimRecords, warnings };
}

function emailHeaders(input: Record<string, unknown>) {
  const raw = str(input, "headers", 100_000);
  if (!raw.trim()) throw new OwnerzError("invalid_input", "headers are required");
  const unfolded = raw.replace(/\r?\n[ \t]+/g, " ");
  const fields = new Map<string, string[]>();
  for (const line of unfolded.split(/\r?\n/).slice(0, 500)) {
    const match = line.match(/^([A-Za-z0-9-]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    fields.set(key, [...(fields.get(key) ?? []), match[2].slice(0, 4000)]);
  }
  const auth = (fields.get("authentication-results") ?? []).join(" ");
  const verdict = (name: string) => auth.match(new RegExp(`\\b${name}=(\\w+)`, "i"))?.[1]?.toLowerCase() ?? null;
  const received = fields.get("received") ?? [];
  const warnings: string[] = [];
  for (const name of ["spf", "dkim", "dmarc"]) {
    const value = verdict(name);
    if (!value) warnings.push(`No ${name.toUpperCase()} result in Authentication-Results`);
    else if (value !== "pass") warnings.push(`${name.toUpperCase()} result is ${value}`);
  }
  const from = fields.get("from")?.[0] ?? null;
  const replyTo = fields.get("reply-to")?.[0] ?? null;
  if (from && replyTo && from.toLowerCase() !== replyTo.toLowerCase()) warnings.push("Reply-To differs from From");
  return {
    from, to: fields.get("to")?.[0] ?? null, subject: fields.get("subject")?.[0] ?? null,
    date: fields.get("date")?.[0] ?? null, message_id: fields.get("message-id")?.[0] ?? null,
    reply_to: replyTo, return_path: fields.get("return-path")?.[0] ?? null,
    authentication: { spf: verdict("spf"), dkim: verdict("dkim"), dmarc: verdict("dmarc"), raw: auth.slice(0, 4000) || null },
    received_hops: received.length, received: received.slice(0, 20), warnings,
    note: "Header analysis only. Authentication-Results is trustworthy only from your receiving provider.",
  };
}

const TOKEN_IDS: Record<string, string> = {
  STRK: "starknet", ETH: "ethereum", BTC: "bitcoin", USDC: "usd-coin", USDT: "tether", SOL: "solana",
};
async function tokenBrief(input: Record<string, unknown>, env: Env) {
  const raw = str(input, "token", 64).trim();
  const id = TOKEN_IDS[raw.toUpperCase()] ?? raw.toLowerCase();
  if (!/^[a-z0-9-]+$/.test(id)) throw new OwnerzError("invalid_input", "token must be a symbol such as STRK or a public market id");
  const cacheKey = `everyday:token:${id}`;
  try {
    const cached = await env.KV.get(cacheKey, "json") as any;
    if (cached?.id === id) return cached;
  } catch { /* optional */ }
  const data = await fetchJson(
    `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true&include_last_updated_at=true`,
    100_000,
  );
  const row = data?.[id];
  if (!row || !Number.isFinite(row.usd)) throw new OwnerzError("provider_failed", "No public market data for that token id.", 502);
  const result = {
    id, price_usd: row.usd, market_cap_usd: row.usd_market_cap ?? null,
    volume_24h_usd: row.usd_24h_vol ?? null, change_24h_percent: row.usd_24h_change ?? null,
    last_updated_at: row.last_updated_at ? new Date(row.last_updated_at * 1000).toISOString() : null,
    note: "Public market data only. Not financial advice.",
  };
  try { await env.KV.put(cacheKey, JSON.stringify(result), { expirationTtl: 300 }); } catch { /* optional */ }
  return result;
}

function starknetAddress(input: Record<string, unknown>) {
  const raw = str(input, "address", 80).trim();
  try { return normalizeAddress(raw); } catch { throw new OwnerzError("invalid_input", "address must be a Starknet address"); }
}
function networkOf(input: Record<string, unknown>) {
  const raw = str(input, "network", 32).trim().toLowerCase();
  return raw === "mainnet" || raw === "starknet-mainnet" ? "starknet-mainnet" as const : "starknet-sepolia" as const;
}
const STRK = "0x04718f5a0fc34cc1af16a099343ffbdc7f86cd9d5ff7c741b1562b82f9e004dc7";
const USDC: Record<string, string> = {
  "starknet-mainnet": "0x053c91253bc9682c0492bb10734ba43b4692a9562ee7e0d5ebb06f3e66866be",
  "starknet-sepolia": "0x0512feac6339ff7889822cb5aa2a86c848e9d392b2e3e237c008674feed8343",
};
const TRANSFER_SELECTOR = "0x99cd8bde557814842a3121e8ddfd433a539b8c9f14bf31ebf108d12e6196e9";

async function walletTransfers(input: Record<string, unknown>, env: Env) {
  const address = starknetAddress(input);
  const network = networkOf(input);
  const blocks = Math.min(50_000, Math.max(100, Math.floor(num(input, "blocks", 10_000))));
  const limit = Math.min(200, Math.max(1, Math.floor(num(input, "limit", 100))));
  const latestRaw = await rpc(env, "starknet_blockNumber", {}, network);
  const latest = Number(latestRaw);
  if (!Number.isFinite(latest)) throw new OwnerzError("provider_failed", "Could not read latest block.", 502);
  const fromBlock = Math.max(0, latest - blocks + 1);
  const rows: Record<string, unknown>[] = [];
  for (const [symbol, token, decimals] of [["STRK", STRK, 18], ["USDC", USDC[network], 6]] as const) {
    let continuation: string | undefined;
    for (let page = 0; page < 5 && rows.length < limit; page++) {
      const filter: Record<string, unknown> = {
        from_block: { block_number: fromBlock }, to_block: { block_number: latest },
        address: token, keys: [[TRANSFER_SELECTOR]], chunk_size: 100,
      };
      if (continuation) filter.continuation_token = continuation;
      const result: any = await rpc(env, "starknet_getEvents", { filter }, network);
      const events = Array.isArray(result?.events) ? result.events : [];
      for (const event of events) {
        const keys = Array.isArray(event.keys) ? event.keys : [];
        const data = Array.isArray(event.data) ? event.data : [];
        const from = String(keys[1] ?? data[0] ?? "").toLowerCase();
        const to = String(keys[2] ?? data[1] ?? "").toLowerCase();
        const norm = (v: string) => { try { return normalizeAddress(v); } catch { return v; } };
        if (norm(from) !== address && norm(to) !== address) continue;
        const amountParts = keys.length >= 3 ? data : data.slice(2);
        let atomic = 0n;
        try { atomic = BigInt(amountParts[0] ?? 0) + (BigInt(amountParts[1] ?? 0) << 128n); } catch { atomic = 0n; }
        rows.push({
          network, block: event.block_number ?? null, tx_hash: event.transaction_hash ?? null,
          token: symbol, direction: norm(to) === address ? "in" : "out",
          from: norm(from), to: norm(to), amount_atomic: atomic.toString(),
          amount: Number(atomic) / 10 ** decimals,
        });
        if (rows.length >= limit) break;
      }
      continuation = typeof result?.continuation_token === "string" ? result.continuation_token : undefined;
      if (!continuation) break;
    }
  }
  rows.sort((a, b) => Number(b.block ?? 0) - Number(a.block ?? 0));
  return {
    address, network, from_block: fromBlock, to_block: latest, rows,
    csv: toCsv(rows), truncated: rows.length >= limit,
    note: "Bounded public STRK/USDC transfer scan. This is not a complete wallet or tax history.",
  };
}

async function addressRisk(input: Record<string, unknown>, env: Env) {
  const address = starknetAddress(input);
  const network = networkOf(input);
  const [nonce, classHash] = await Promise.allSettled([
    rpc(env, "starknet_getNonce", { block_id: "latest", contract_address: address }, network),
    rpc(env, "starknet_getClassHashAt", { block_id: "latest", contract_address: address }, network),
  ]);
  const deployed = classHash.status === "fulfilled" && typeof classHash.value === "string";
  const signals: string[] = [];
  if (!deployed) signals.push("No contract class found at this address on the selected network");
  if (nonce.status === "fulfilled") signals.push(`Account nonce ${String(nonce.value)}`);
  return {
    address, network, deployed,
    class_hash: deployed ? classHash.value : null,
    nonce: nonce.status === "fulfilled" ? String(nonce.value) : null,
    risk: deployed ? "unknown" : "caution",
    signals,
    note: "Public on-chain signals only. Unknown does not mean safe; this is not a sanctions or fraud verdict.",
  };
}

function decodeKeyMaterial(raw: string, expected: number, field: string): Uint8Array {
  const value = raw.trim();
  let bytes: Uint8Array;
  if (/^(0x)?[0-9a-f]+$/i.test(value) && value.replace(/^0x/i, "").length % 2 === 0) {
    const hex = value.replace(/^0x/i, "");
    bytes = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  } else {
    try { bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0)); }
    catch { throw new OwnerzError("invalid_input", `${field} must be hex or base64`); }
  }
  if (bytes.length !== expected) throw new OwnerzError("invalid_input", `${field} must be ${expected} bytes`);
  return bytes;
}
async function signatureVerify(input: Record<string, unknown>) {
  const message = str(input, "message", 100_000);
  const publicKey = decodeKeyMaterial(str(input, "public_key", 200), 32, "public_key");
  const signature = decodeKeyMaterial(str(input, "signature", 400), 64, "signature");
  let valid = false;
  try {
    const key = await crypto.subtle.importKey("raw", publicKey as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    valid = await crypto.subtle.verify({ name: "Ed25519" }, key, signature as BufferSource, new TextEncoder().encode(message));
  } catch { valid = false; }
  return { algorithm: "Ed25519", valid, message_bytes: new TextEncoder().encode(message).length };
}

const RUNNERS: Record<string, (input: Record<string, unknown>, env: Env) => Promise<unknown> | unknown> = {
  currency_converter: currency,
  unit_converter: unit,
  timezone_converter: timezone,
  word_counter: wordCounter,
  text_cleaner: textCleaner,
  seo_meta_preview: seoPreview,
  broken_link_checker: brokenLinks,
  email_auth_check: emailAuth,
  email_header_analyzer: emailHeaders,
  wallet_history_csv: walletTransfers,
  token_market_brief: tokenBrief,
  address_risk_check: addressRisk,
  signature_verify: signatureVerify,
  tax_history_export: async (input, env) => {
    const result = await walletTransfers(input, env) as any;
    return {
      ...result,
      tax_note: "Transfer export for your accountant. Ownerz does not calculate tax, cost basis or gains.",
    };
  },
  ocr_searchable_pdf: () => {
    throw new OwnerzError("gated", "OCR searchable PDF is gated until page rendering plus OCR can be verified end to end. Use OCR image for single pages.", 501);
  },
};


const FIELDS: Record<string, Record<string,string>> = {
  currency_converter: { amount: "Amount", from: "From currency code", to: "To currency code" },
  unit_converter: { amount: "Amount", from: "From unit", to: "To unit" },
  timezone_converter: { datetime: "ISO date-time", from: "From IANA timezone", to: "To IANA timezone" },
  word_counter: { text: "Text" },
  text_cleaner: { text: "Text", mode: "Mode" },
  seo_meta_preview: { url: "Public URL" },
  broken_link_checker: { url: "Public URL", limit: "Max links (1-50)" },
  email_auth_check: { domain: "Domain", selector: "DKIM selector" },
  email_header_analyzer: { headers: "Raw email headers" },
  wallet_history_csv: { address: "Starknet address", network: "mainnet or sepolia", blocks: "Recent blocks to scan", limit: "Max rows" },
  token_market_brief: { token: "Token symbol or market id" },
  address_risk_check: { address: "Starknet address", network: "mainnet or sepolia" },
  signature_verify: { message: "Message", public_key: "Ed25519 public key (hex or base64)", signature: "Ed25519 signature (hex or base64)" },
  tax_history_export: { address: "Starknet address", network: "mainnet or sepolia", blocks: "Recent blocks to scan", limit: "Max rows" },
};
export const everydayHostedTools: ToolModule[] = hosted.map((tool) => ({
  manifest: freeManifest({
    id: tool.id,
    family: tool.family,
    title: tool.title,
    description: tool.description,
    taskKeywords: tool.keywords,
    input: FIELDS[tool.id] ?? {},
    output: { result: "Tool result" },
  }),
  run: async (input: Record<string, unknown>, env?: Env) => {
    const runner = RUNNERS[tool.id];
    if (!runner) throw new OwnerzError("gated", `${tool.title} is not available yet.`, 501);
    if (!env) throw new OwnerzError("provider_failed", "Hosted tool environment unavailable", 502);
    return runner(input, env);
  },
}));

export const everydayHostedIds = hosted.map((t) => t.id);
export { def as everydayHostedDef };
