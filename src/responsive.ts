// Responsive preview framing check. The preview itself runs locally in
// the browser with plain iframes: Ownerz never proxies the target site
// and never strips X-Frame-Options / CSP frame-ancestors, because
// defeating a site's framing policy would be both dishonest and a
// clickjacking hole. This module only answers one question for the UI:
// does the target allow being framed by this origin? It reads response
// headers only, never the body, and refuses non-public destinations so
// the endpoint cannot be used as an SSRF probe.

export const RESPONSIVE_DEVICES = [
  { id: "phone-360", label: "Phone · 360", width: 360, height: 740 },
  { id: "phone-390", label: "Phone · 390", width: 390, height: 844 },
  { id: "tablet-768", label: "Tablet · 768", width: 768, height: 1024 },
  { id: "laptop-1280", label: "Laptop · 1280", width: 1280, height: 800 },
  { id: "desktop-1440", label: "Desktop · 1440", width: 1440, height: 900 },
] as const;

const BLOCKED_HOST_SUFFIXES = [".local", ".internal", ".localhost", ".home", ".lan", ".corp"];

function isPrivateIpv4(host: string): boolean {
  const match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const [a, b] = [Number(match[1]), Number(match[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!h.includes(":")) return false;
  return h === "::1" || h === "::" || h.startsWith("fe8") || h.startsWith("fe9") ||
    h.startsWith("fea") || h.startsWith("feb") || h.startsWith("fc") || h.startsWith("fd") ||
    h.startsWith("::ffff:127.") || h.startsWith("::ffff:10.") || h.startsWith("::ffff:192.168.");
}

// Screenshot mode mirrors the website_screenshot tool gate exactly: live
// only when the Browser Rendering binding exists and the flag is on.
export function screenshotMode(env: { BROWSER?: unknown; SCREENSHOT_ENABLED?: string }): string {
  return env.BROWSER && env.SCREENSHOT_ENABLED === "true"
    ? "live_browser_rendering"
    : "gated_browser_rendering_binding_not_enabled";
}

export type PreviewUrlResult =
  | { ok: true; url: URL }
  | { ok: false; error: string };

export function validatePreviewUrl(raw: string): PreviewUrlResult {
  let input = (raw ?? "").trim();
  if (!input) return { ok: false, error: "Enter a URL first." };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(input)) input = `https://${input}`;
  let url: URL;
  try { url = new URL(input); } catch { return { ok: false, error: "That does not look like a valid URL." }; }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "Only http and https URLs can be previewed." };
  }
  if (url.username || url.password) return { ok: false, error: "URLs with embedded credentials are not previewed." };
  const host = url.hostname.toLowerCase();
  if (!host || host === "localhost" || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, error: "Local and internal addresses cannot be previewed." };
  }
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return { ok: false, error: "Private IP addresses cannot be previewed." };
  }
  if (!host.includes(".") && !host.includes(":")) {
    return { ok: false, error: "Enter a public domain, for example example.com." };
  }
  return { ok: true, url };
}

export type FramingVerdict = {
  frameable: boolean | null; // null = could not determine from headers
  reason: string;
  xFrameOptions: string | null;
  frameAncestors: string | null;
};

// Evaluate X-Frame-Options and CSP frame-ancestors for our origin.
// CSP frame-ancestors, when present, wins over X-Frame-Options in
// modern browsers.
export function evaluateFraming(headers: Headers, ourOrigin: string): FramingVerdict {
  const xfo = headers.get("x-frame-options")?.trim().toLowerCase() ?? null;
  const csp = headers.get("content-security-policy") ?? "";
  const directive = csp.split(";").map((part) => part.trim())
    .find((part) => part.toLowerCase().startsWith("frame-ancestors"));
  const frameAncestors = directive ? directive.slice("frame-ancestors".length).trim() : null;

  if (frameAncestors !== null) {
    const sources = frameAncestors.split(/\s+/).filter(Boolean).map((s) => s.toLowerCase());
    if (sources.includes("'none'")) {
      return { frameable: false, reason: "The site sends CSP frame-ancestors 'none', so browsers refuse to embed it anywhere.", xFrameOptions: xfo, frameAncestors };
    }
    if (sources.includes("*")) {
      return { frameable: true, reason: "The site allows framing from any origin (frame-ancestors *).", xFrameOptions: xfo, frameAncestors };
    }
    const our = new URL(ourOrigin);
    const allowed = sources.some((source) => {
      if (source === "'self'") return false; // we are not the target origin
      if (source === "https:" || source === "http:") return our.protocol === source;
      try {
        const candidate = new URL(source.includes("://") ? source : `https://${source.replace(/^\*\./, "x.")}`);
        if (source.startsWith("*.")) return our.hostname.endsWith(source.slice(1));
        return candidate.hostname === our.hostname;
      } catch { return false; }
    });
    return allowed
      ? { frameable: true, reason: "The site's frame-ancestors policy allows this origin.", xFrameOptions: xfo, frameAncestors }
      : { frameable: false, reason: `The site restricts framing with CSP frame-ancestors ${frameAncestors}, which does not include Ownerz.`, xFrameOptions: xfo, frameAncestors };
  }

  if (xfo) {
    if (xfo.includes("deny")) {
      return { frameable: false, reason: "The site sends X-Frame-Options: DENY, so browsers refuse to embed it.", xFrameOptions: xfo, frameAncestors };
    }
    if (xfo.includes("sameorigin")) {
      return { frameable: false, reason: "The site sends X-Frame-Options: SAMEORIGIN, so only the site itself can embed it.", xFrameOptions: xfo, frameAncestors };
    }
    return { frameable: null, reason: `The site sends X-Frame-Options: ${xfo}; the browser will decide.`, xFrameOptions: xfo, frameAncestors };
  }

  return { frameable: true, reason: "No framing restriction found in the response headers.", xFrameOptions: null, frameAncestors: null };
}

export type FrameCheckResult = FramingVerdict & {
  url: string;
  finalUrl: string;
  status: number | null;
  checkedAt: string;
};

// Header-only check with manual redirects, revalidating every hop so a
// public URL cannot bounce the Worker into a private destination.
export async function checkFraming(
  rawUrl: string,
  ourOrigin: string,
  fetchFn: typeof fetch = fetch,
): Promise<FrameCheckResult | { error: string }> {
  const validated = validatePreviewUrl(rawUrl);
  if (!validated.ok) return { error: validated.error };
  let current = validated.url;
  for (let hop = 0; hop <= 3; hop++) {
    let response: Response;
    try {
      // GET with a 1-byte range: some servers answer HEAD without the
      // framing headers they send on GET, which would misreport.
      response = await fetchFn(current.toString(), {
        method: "GET",
        headers: { "user-agent": "OwnerzResponsivePreview/1.0 (+https://ownerz.pages.dev)", range: "bytes=0-0" },
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
      });
      await response.body?.cancel().catch(() => {});
    } catch {
      // Some servers reject HEAD; one GET retry, body discarded unread.
      try {
        response = await fetchFn(current.toString(), {
          method: "GET",
          redirect: "manual",
          headers: { "user-agent": "OwnerzResponsivePreview/1.0 (+https://ownerz.pages.dev)", range: "bytes=0-0" },
          signal: AbortSignal.timeout(6000),
        });
        await response.body?.cancel().catch(() => {});
      } catch {
        return {
          frameable: null,
          reason: "Ownerz could not reach that URL from the server to check its framing headers. The preview below may still load in your browser.",
          xFrameOptions: null, frameAncestors: null,
          url: validated.url.toString(), finalUrl: current.toString(), status: null,
          checkedAt: new Date().toISOString(),
        };
      }
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location && hop < 3) {
      const next = validatePreviewUrl(new URL(location, current).toString());
      if (!next.ok) return { error: `Redirect blocked: ${next.error}` };
      current = next.url;
      continue;
    }
    const verdict = evaluateFraming(response.headers, ourOrigin);
    if (verdict.frameable === true && response.status !== 200 && response.status !== 206) {
      verdict.frameable = null;
      verdict.reason = `The site answered HTTP ${response.status} to the header check, so framing could not be confirmed. The frames below load directly in your browser; if they stay blank, the site likely blocks embedding.`;
    }
    return {
      ...verdict,
      url: validated.url.toString(),
      finalUrl: current.toString(),
      status: response.status,
      checkedAt: new Date().toISOString(),
    };
  }
  return { error: "Too many redirects." };
}
