import { validatePreviewUrl } from "../responsive";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { readResponseBytesTruncated } from "./shared";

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
    .replace(/&#(\d{1,10});/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ""; } });
}

// Extraction bounds. The fetched body is capped at MAX_BODY_BYTES, but
// regexes like /<script[\s\S]*?<\/script>/ backtrack quadratically on
// a body full of unclosed tags, so extraction is a linear scanner with
// explicit caps on tag length, candidates examined, and link text.
// Real pages sit far below every cap; attacker-shaped pages fail into
// truncated extraction instead of unbounded CPU.
const MAX_TAG_CHARS = 4_096;
const MAX_META_TAG_CHARS = 8_192;
const MAX_LINK_TEXT_CHARS = 8_192;
const MAX_META_EXAMINED = 200;
const MAX_ANCHORS_EXAMINED = 2_000;
const BLOCK_TAGS = new Set(["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "header", "footer"]);

/** Remove script/style/noscript/comment blocks in one linear pass.
 * An unclosed block is left in place (its tag is stripped later), and
 * each block type is searched for a close tag at most once per opening,
 * so unclosed-tag floods cannot rescan the body. */
function stripBlocks(html: string): string {
  const lower = html.toLowerCase();
  const dead = new Set<string>();
  const parts: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) { parts.push(html.slice(i)); break; }
    let consumed = false;
    for (const tag of ["script", "style", "noscript"]) {
      if (dead.has(tag) || !lower.startsWith(`<${tag}`, lt)) continue;
      const close = lower.indexOf(`</${tag}>`, lt + tag.length + 1);
      if (close === -1) { dead.add(tag); break; }
      parts.push(html.slice(i, lt), " ");
      i = close + tag.length + 3;
      consumed = true;
      break;
    }
    if (consumed) continue;
    if (!dead.has("comment") && lower.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      if (close === -1) dead.add("comment");
      else {
        parts.push(html.slice(i, lt), " ");
        i = close + 3;
        continue;
      }
    }
    parts.push(html.slice(i, lt + 1));
    i = lt + 1;
  }
  return parts.join("");
}

/** Strip tags linearly: block-level closes and <br> become newlines,
 * every other tag becomes a space. A "<" whose ">" is missing or beyond
 * the tag cap is literal text; the next ">" position is cached so a
 * flood of "<" before one distant ">" stays linear. */
function stripTags(html: string): string {
  const parts: string[] = [];
  let i = 0;
  let nextGt = -2; // -2 = unknown, -1 = none left
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) { parts.push(html.slice(i)); break; }
    if (nextGt === -2 || (nextGt !== -1 && nextGt < lt)) nextGt = html.indexOf(">", lt + 1);
    if (nextGt === -1 || nextGt - lt > MAX_TAG_CHARS) {
      parts.push(html.slice(i, lt + 1));
      i = lt + 1;
      continue;
    }
    parts.push(html.slice(i, lt));
    const inner = html.slice(lt + 1, nextGt).trim().toLowerCase();
    const closing = inner.startsWith("/") ? inner.slice(1).trim() : null;
    if (closing !== null && BLOCK_TAGS.has(closing)) parts.push("\n");
    else if (/^br\s*\/?$/.test(inner)) parts.push("\n");
    else parts.push(" ");
    i = nextGt + 1;
  }
  return parts.join("");
}

export function extractReadable(rawHtml: string, baseUrl: string) {
  // The fetched body is already capped at MAX_BODY_BYTES; repeat the cap
  // here so direct callers cannot feed unbounded HTML into extraction.
  const html = rawHtml.slice(0, MAX_BODY_BYTES);
  const lower = html.toLowerCase();

  let title: string | null = null;
  const titleStart = lower.indexOf("<title");
  if (titleStart !== -1) {
    const tagEnd = html.indexOf(">", titleStart);
    if (tagEnd !== -1 && tagEnd - titleStart <= MAX_META_TAG_CHARS) {
      const close = lower.indexOf("</title>", tagEnd + 1);
      if (close !== -1) {
        title = decodeEntities(html.slice(tagEnd + 1, close).replace(/\s+/g, " ").trim()).slice(0, 512) || null;
      }
    }
  }

  // Description meta: bounded candidates and tag length; a name-first
  // match anywhere wins over a content-first match, as before.
  let description: string | null = null;
  let contentFirst: string | null = null;
  let metaCursor = 0;
  for (let examined = 0; examined < MAX_META_EXAMINED; examined += 1) {
    const start = lower.indexOf("<meta", metaCursor);
    if (start === -1) break;
    metaCursor = start + 5;
    const tagEnd = html.indexOf(">", start);
    if (tagEnd === -1 || tagEnd - start > MAX_META_TAG_CHARS) continue;
    const tag = html.slice(start, tagEnd + 1);
    const nameFirst = tag.match(/name=["']description["'][^>]*?content=["']([^"']*)["']/i);
    if (nameFirst) { description = decodeEntities(nameFirst[1]).trim().slice(0, 1_024) || null; break; }
    if (contentFirst === null) {
      const match = tag.match(/content=["']([^"']*)["'][^>]*?name=["']description["']/i);
      if (match) contentFirst = decodeEntities(match[1]).trim().slice(0, 1_024) || null;
    }
  }
  description = description ?? contentFirst;

  const links: { text: string; url: string }[] = [];
  const seen = new Set<string>();
  let anchorCursor = 0;
  for (let examined = 0; examined < MAX_ANCHORS_EXAMINED && links.length < MAX_LINKS; examined += 1) {
    const start = lower.indexOf("<a", anchorCursor);
    if (start === -1) break;
    anchorCursor = start + 2;
    if (!/\s/.test(html[start + 2] ?? "")) continue;
    const tagEnd = html.indexOf(">", start);
    if (tagEnd === -1 || tagEnd - start > MAX_TAG_CHARS) continue;
    const href = html.slice(start, tagEnd + 1).match(/\shref=["']([^"'#]+)["']/i)?.[1];
    if (!href) continue;
    const closeWindow = lower.slice(tagEnd + 1, tagEnd + 1 + MAX_LINK_TEXT_CHARS);
    const closeOffset = closeWindow.indexOf("</a>");
    if (closeOffset === -1) continue;
    anchorCursor = tagEnd + 1 + closeOffset + 4;
    let absolute: string;
    try { absolute = new URL(href, baseUrl).toString(); } catch { continue; }
    if (!/^https?:/.test(absolute) || absolute.length > 2_048 || seen.has(absolute)) continue;
    seen.add(absolute);
    const linkText = html.slice(tagEnd + 1, tagEnd + 1 + closeOffset);
    links.push({ text: decodeEntities(stripTags(linkText).replace(/\s+/g, " ").trim()).slice(0, 200), url: absolute });
  }

  const text = decodeEntities(stripTags(stripBlocks(html)))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return { title, description, links, text };
}

// Session budgets arrive as numbers from accounting code; a non-finite
// budget fails closed to zero bytes instead of disabling the cap through
// NaN comparisons.
function sanitizeBodyCap(value: number | undefined): number {
  if (value === undefined) return MAX_BODY_BYTES;
  return Number.isFinite(value) ? Math.min(MAX_BODY_BYTES, Math.max(0, Math.floor(value))) : 0;
}

/** Raw proxied GET with the same SSRF guard, redirect revalidation, clean
 * headers (no cookies/credentials) and hard body cap as zor_proxy.
 * Used by the ZOR browser view for HTML, CSS and images. */
export async function fetchZorRaw(rawUrl: string, opts: { maxBodyBytes?: number; accept?: string; allow?: RegExp } = {}) {
  const validated = validatePreviewUrl(rawUrl);
  if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
  const maxBodyBytes = sanitizeBodyCap(opts.maxBodyBytes);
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
      let redirectTarget: string;
      try {
        redirectTarget = new URL(location, current).toString();
      } catch {
        throw new OwnerzError("invalid_input", "Redirect blocked: invalid redirect URL");
      }
      const next = validatePreviewUrl(redirectTarget);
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
    throw new OwnerzError("unsupported_content", `Target sent ${contentType.slice(0, 256) || "unknown content type"}.`, 415);
  }
  const { data, bytes, truncated } = await readResponseBytesTruncated(response, maxBodyBytes);
  return {
    url: validated.url.toString(), final_url: current.toString(), status: response.status,
    content_type: contentType.slice(0, 256), data, text: new TextDecoder("utf-8", { fatal: false }).decode(data),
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
    if (input.url !== null && input.url !== undefined && typeof input.url !== "string") {
      throw new OwnerzError("invalid_input", "url must be a string");
    }
    if (input.max_chars !== null && input.max_chars !== undefined
      && typeof input.max_chars !== "number" && typeof input.max_chars !== "string") {
      throw new OwnerzError("invalid_input", "max_chars must be a number");
    }
    return fetchZorProxy(String(input.url ?? ""), Number(input.max_chars ?? MAX_TEXT_CHARS));
  },
};

/** One proxied fetch. Session mode passes a smaller body cap so the
 * session bandwidth budget is a hard bound, never an estimate. */
export async function fetchZorProxy(rawUrl: string, rawMaxChars: number, maxBodyBytes: number = MAX_BODY_BYTES) {
    const validated = validatePreviewUrl(rawUrl);
    if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
    const maxChars = Number.isFinite(rawMaxChars)
      ? Math.min(MAX_TEXT_CHARS, Math.max(1_000, Math.round(rawMaxChars) || MAX_TEXT_CHARS))
      : MAX_TEXT_CHARS;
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
      throw new OwnerzError("unsupported_content", `ZOR proxy returns text pages; target sent ${contentType.slice(0, 256) || "unknown content type"}. Credits refunded.`, 415);
    }
    const capped = await readResponseBytesTruncated(response, sanitizeBodyCap(maxBodyBytes));
    const body = new TextDecoder("utf-8", { fatal: false }).decode(capped.data);
    const { bytes, truncated } = capped;
    const isHtml = /html/i.test(contentType);
    const readable = isHtml
      ? extractReadable(body, current.toString())
      : { title: null, description: null, links: [] as { text: string; url: string }[], text: body.trim() };
    return {
      url: validated.url.toString(),
      final_url: current.toString(),
      status: response.status,
      content_type: contentType.slice(0, 256),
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
