import { validatePreviewUrl } from "../responsive";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

// ZOR, rebuilt at Ownerz level. The original ZOR (cxto21/zor, first STRK20
// hackathon) was an anonymous browsing proxy: pay STRK, get a session token,
// browse through a Cloudflare Worker that stripped cf-* headers and rewrote
// HTML so links stayed inside the proxy. What survives here is the core
// idea — the request leaves from Ownerz, not from the caller's IP, paid per
// use — rebuilt on the current architecture: Ownerz credits (topped up
// publicly or privately via STRK20) replace per-user deposit addresses,
// master accounts and session tokens in query strings. What is deliberately
// NOT rebuilt: a full browsing proxy that strips X-Frame-Options/CSP and
// rewrites arbitrary sites (clickjacking/abuse surface, broken JS), raw
// socket "stealth fetch", and any master private/viewing key in the Worker.
// This tool fetches one public URL server-side and returns clean text,
// metadata and links for agents. No cookies or credentials are forwarded,
// JavaScript is not executed, and the target sees Ownerz egress. Ownerz
// itself sees the requested URL: this is IP shielding from the target,
// not anonymity from Ownerz.
const FETCH_TIMEOUT_MS = 12_000;
const MAX_BODY_BYTES = 1_000_000;
const MAX_TEXT_CHARS = 20_000;
const MAX_LINKS = 100;
const MAX_REDIRECTS = 3;

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ""; } });
}

export function extractReadable(html: string, baseUrl: string) {
  const title = decodeEntities((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim()) || null;
  const description = decodeEntities(
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i)?.[1] ?? "",
  ).trim() || null;
  const links: { text: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (links.length >= MAX_LINKS) break;
    let absolute: string;
    try { absolute = new URL(match[1], baseUrl).toString(); } catch { continue; }
    if (!/^https?:/.test(absolute) || seen.has(absolute)) continue;
    seen.add(absolute);
    links.push({ text: decodeEntities(match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 200), url: absolute });
  }
  const text = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  ).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return { title, description, links, text };
}

async function readCapped(response: Response, maxBodyBytes: number = MAX_BODY_BYTES): Promise<{ text: string; bytes: number; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: "", bytes: 0, truncated: false };
  const chunks: Uint8Array[] = [];
  let bytes = 0, truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > maxBodyBytes) {
      chunks.push(value.subarray(0, value.length - (bytes - maxBodyBytes)));
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  return { text: new TextDecoder("utf-8", { fatal: false }).decode(merged), bytes: Math.min(bytes, maxBodyBytes), truncated };
}

async function readCappedBytes(response: Response, maxBodyBytes: number): Promise<{ data: Uint8Array; bytes: number; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { data: new Uint8Array(), bytes: 0, truncated: false };
  const chunks: Uint8Array[] = [];
  let bytes = 0, truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > maxBodyBytes) {
      chunks.push(value.subarray(0, value.length - (bytes - maxBodyBytes)));
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
  return { data: merged, bytes: Math.min(bytes, maxBodyBytes), truncated };
}

/** Raw proxied GET with the same SSRF guard, redirect revalidation, clean
 * headers (no cookies/credentials) and hard body cap as zor_proxy.
 * Used by the ZOR browser view for HTML, CSS and images. */
export async function fetchZorRaw(rawUrl: string, opts: { maxBodyBytes?: number; accept?: string; allow?: RegExp } = {}) {
  const validated = validatePreviewUrl(rawUrl);
  if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
  const maxBodyBytes = Math.min(MAX_BODY_BYTES, Math.max(1, Math.floor(opts.maxBodyBytes ?? MAX_BODY_BYTES)));
  let current = validated.url;
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      response = await fetch(current.toString(), {
        method: "GET", redirect: "manual",
        headers: {
          accept: opts.accept ?? "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
          "user-agent": "OwnerzZorProxy/1.0 (+https://ownerz-mcp.naiam-founders.workers.dev)",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new OwnerzError("provider_failed", "The target did not answer in time.", 502);
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel().catch(() => {});
      if (hop === MAX_REDIRECTS) throw new OwnerzError("provider_failed", "Too many redirects.", 502);
      const next = validatePreviewUrl(new URL(location, current).toString());
      if (!next.ok) throw new OwnerzError("invalid_input", `Redirect blocked: ${next.error}`);
      current = next.url;
      continue;
    }
    break;
  }
  if (!response) throw new OwnerzError("provider_failed", "No response from target.", 502);
  const contentType = response.headers.get("content-type") ?? "";
  if (opts.allow && !opts.allow.test(contentType)) {
    await response.body?.cancel().catch(() => {});
    throw new OwnerzError("unsupported_content", `Target sent ${contentType || "unknown content type"}.`, 415);
  }
  const { data, bytes, truncated } = await readCappedBytes(response, maxBodyBytes);
  return {
    url: validated.url.toString(), final_url: current.toString(), status: response.status,
    content_type: contentType, data, text: new TextDecoder("utf-8", { fatal: false }).decode(data),
    bytes_read: bytes, truncated,
  };
}

export const zorProxyTool: ToolModule = {
  manifest: {
    id: "zor_proxy", family: "security", title: "ZOR proxy fetch",
    description: "Fetch a public URL through Ownerz and get clean text, title, description and links. The target sees Ownerz egress, not your IP; no cookies or credentials are forwarded and JavaScript is not executed. Ownerz sees the requested URL. 2 credits per fetch, or buy a 10/30/60 minute ZOR session pack (buy_zor_session) and fetch inside it with zor_fetch.",
    taskKeywords: ["zor", "proxy", "fetch", "url", "web", "browse", "anonymous", "ip", "scrape", "read", "page"],
    baseCredits: 2, variableUnit: "fetch", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "ownerz",
    input: { url: "Public http/https URL", max_chars: "Text characters to return, 1000-20000 (default 20000)" },
    output: { text: "Clean readable text (scripts/styles stripped)", title: "Page title", links: "Absolute links found, up to 100", status: "Upstream HTTP status", final_url: "URL after redirects" },
  },
  async run(input) {
    return fetchZorProxy(String(input.url ?? ""), Number(input.max_chars ?? MAX_TEXT_CHARS));
  },
};

/** One proxied fetch. Session mode passes a smaller body cap so the
 * session bandwidth budget is a hard bound, never an estimate. */
export async function fetchZorProxy(rawUrl: string, rawMaxChars: number, maxBodyBytes: number = MAX_BODY_BYTES) {
    const validated = validatePreviewUrl(rawUrl);
    if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
    const maxChars = Math.min(MAX_TEXT_CHARS, Math.max(1_000, Math.round(rawMaxChars || MAX_TEXT_CHARS)));
    let current = validated.url;
    let response: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      try {
        response = await fetch(current.toString(), {
          method: "GET",
          redirect: "manual",
          headers: {
            accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
            "user-agent": "OwnerzZorProxy/1.0 (+https://ownerz-mcp.naiam-founders.workers.dev)",
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
      } catch {
        throw new OwnerzError("provider_failed", "The target did not answer in time; credits refunded.", 502);
      }
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel().catch(() => {});
        if (hop === MAX_REDIRECTS) throw new OwnerzError("provider_failed", "Too many redirects; credits refunded.", 502);
        const next = validatePreviewUrl(new URL(location, current).toString());
        if (!next.ok) throw new OwnerzError("invalid_input", `Redirect blocked: ${next.error}`);
        current = next.url;
        continue;
      }
      break;
    }
    if (!response) throw new OwnerzError("provider_failed", "No response from target; credits refunded.", 502);
    const contentType = response.headers.get("content-type") ?? "";
    if (!/(text\/html|text\/plain|application\/xhtml|application\/json)/i.test(contentType)) {
      await response.body?.cancel().catch(() => {});
      throw new OwnerzError("unsupported_content", `ZOR proxy returns text pages; target sent ${contentType || "unknown content type"}. Credits refunded.`, 415);
    }
    const { text: body, bytes, truncated } = await readCapped(response, Math.min(MAX_BODY_BYTES, Math.max(1, Math.floor(maxBodyBytes))));
    const isHtml = /html/i.test(contentType);
    const readable = isHtml
      ? extractReadable(body, current.toString())
      : { title: null, description: null, links: [] as { text: string; url: string }[], text: body.trim() };
    return {
      url: validated.url.toString(),
      final_url: current.toString(),
      status: response.status,
      content_type: contentType,
      title: readable.title,
      description: readable.description,
      text: readable.text.slice(0, maxChars),
      text_truncated: truncated || readable.text.length > maxChars,
      links: readable.links,
      bytes_read: bytes,
      fetched_at: new Date().toISOString(),
      privacy_note: "Target saw Ownerz egress, not your IP. No cookies or credentials forwarded; JavaScript not executed. Ownerz saw the requested URL.",
    };
  }
