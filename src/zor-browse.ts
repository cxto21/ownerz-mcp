// ZOR browser view transform: proxied HTML rendered in a sandboxed
// iframe (srcdoc) inside the Ownerz modal, like the original ZOR
// browsing proxy but rebuilt safely.
//
// Honest limits, by design:
// - Page JavaScript is stripped and never runs. The only script in the
//   frame is Ownerz's own click interceptor, injected after stripping,
//   inside sandbox="allow-scripts" (no same-origin, no forms, no
//   popups, no top navigation).
// - Forms are disabled: submitting credentials through a proxy would be
//   a credential-harvesting surface, so inputs render but cannot send.
// - Links are rewritten to data-zor-url and routed back through the
//   authenticated Ownerz session fetch; the target only ever sees
//   Ownerz egress. No cookies or credentials are forwarded either way.
// - Images are proxied as blobs by the parent page (data-zor-img), so
//   image hosts do not see the user's IP either. External stylesheets
//   are fetched server-side and inlined (capped), same reason. Inline
//   <style> blocks and style attributes keep their layout rules but
//   lose url()/@import references, and residual src/href/poster/ping/
//   background attributes are stripped, so the frame itself loads
//   nothing from the network.
// - JS-rendered sites show their static HTML. This is a reading
//   browser, not a full browser engine and not a VPN/Tor replacement.
//
// Bounds (Starknet L1 PQC best practices): input is capped before any
// processing and the transform is a single linear scan. The previous
// regex pipeline was quadratic on pathological input (e.g. 100k
// unclosed <script> tags), which is a CPU denial-of-service surface
// on attacker-controlled HTML. Tags longer than MAX_TAG_CHARS lose
// their attributes (fail closed: an inert tag, never a live one).

export const MAX_BROWSE_HTML_CHARS = 1_000_000;
export const MAX_BROWSE_TITLE_CHARS = 300;
const MAX_TAG_CHARS = 8_192;
const MAX_URL_CHARS = 8_192;
const MAX_STYLESHEETS = 5;
const MAX_IMAGES = 24;

const INTERCEPTOR = `<script>
document.addEventListener("click", function (event) {
  var link = event.target.closest ? event.target.closest("a[data-zor-url]") : null;
  if (link) {
    event.preventDefault();
    parent.postMessage({ type: "zor-navigate", url: link.getAttribute("data-zor-url") }, "*");
  }
}, true);
document.addEventListener("submit", function (event) { event.preventDefault(); }, true);
<\/script>`;

function absolute(raw: string, base: string): string | null {
  if (!raw || raw.length > MAX_URL_CHARS) return null;
  try {
    const url = new URL(raw.replaceAll("&amp;", "&"), base);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch { return null; }
}

/** Attribute value from a single tag (already length-bounded by caller
 * slicing), or "" when absent. An unclosed quoted value fails closed
 * to "" instead of falling through to the unquoted form, so a value
 * truncated by the tag cap can never become a live URL. */
function attrValue(tag: string, name: string): string {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*`, "i"));
  if (!match || match.index === undefined) return "";
  const rest = tag.slice(match.index + match[0].length);
  const quote = rest[0];
  if (quote === '"' || quote === "'") {
    const close = rest.indexOf(quote, 1);
    return close === -1 ? "" : rest.slice(1, close);
  }
  return rest.match(/^[^\s>]+/)?.[0] ?? "";
}

const ATTR_VALUE = String.raw`(?:"[^"]{0,8192}"|'[^']{0,8192}'|[^\s>]{1,8192})`;
function stripAttrs(tag: string, names: string): string {
  return tag.replace(new RegExp(`\\s(?:${names})\\s*=\\s*${ATTR_VALUE}`, "gi"), "");
}

/** CSS keeps layout, loses network references. Manual linear scan:
 * regexes over unclosed url(/@import runs backtrack quadratically. */
export function sanitizeCss(css: string): string {
  const lower = css.toLowerCase();
  const out: string[] = [];
  let i = 0;
  let noImport = false;
  let noUrl = false;
  while (i < css.length) {
    const imp = noImport ? -1 : lower.indexOf("@import", i);
    if (imp === -1) noImport = true;
    const url = noUrl ? -1 : lower.indexOf("url", i);
    if (url === -1) noUrl = true;
    if (imp === -1 && url === -1) { out.push(css.slice(i)); break; }
    if (imp !== -1 && (url === -1 || imp < url)) {
      out.push(css.slice(i, imp));
      const semi = css.indexOf(";", imp);
      const brace = css.indexOf("}", imp);
      i = semi === -1 ? (brace === -1 ? css.length : brace)
        : (brace !== -1 && brace < semi ? brace : semi + 1);
      continue;
    }
    // url must be a function token: url, optional space, "(".
    let j = url + 3;
    while (j < css.length && (css[j] === " " || css[j] === "\t")) j++;
    if (css[j] !== "(") { out.push(css.slice(i, url + 3)); i = url + 3; continue; }
    out.push(css.slice(i, url), "none");
    const close = css.indexOf(")", j);
    i = close === -1 ? css.length : close + 1;
  }
  return out.join("");
}

function sanitizeStyleAttr(tag: string): string {
  return tag.replace(/\sstyle\s*=\s*("[^"]{0,8192}"|'[^']{0,8192}')/gi, (whole, quoted: string) => {
    const quote = quoted[0];
    return ` style=${quote}${sanitizeCss(quoted.slice(1, -1))}${quote}`;
  });
}

/** Attributes that can make the frame load or send anything, plus
 * event handlers. Applied to every tag that is not rebuilt below. */
function stripDangerousAttrs(tag: string): string {
  return sanitizeStyleAttr(stripAttrs(
    tag.replace(/\son\w{1,64}\s*=\s*(?:"[^"]{0,8192}"|'[^']{0,8192}'|[^\s>]{1,8192})/gi, ""),
    "src|srcset|sizes|href|xlink:href|poster|background|ping|formaction|srcdoc|action|manifest|data|codebase",
  ));
}

export interface BrowseTransform {
  html: string;
  title: string | null;
  stylesheets: string[];
  images: string[];
}

export function transformBrowseHtml(rawHtml: string, baseUrl: string): BrowseTransform {
  const stylesheets: string[] = [];
  const images: string[] = [];
  let title: string | null = null;
  const html = (typeof rawHtml === "string" ? rawHtml : "").slice(0, MAX_BROWSE_HTML_CHARS);
  const lower = html.toLowerCase();
  const out: string[] = [];
  let pos = 0;

  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) { out.push(html.slice(pos)); break; }
    if (lt > pos) out.push(html.slice(pos, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      pos = end === -1 ? html.length : end + 3;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break; // unterminated tag at EOF: dropped, as browsers do
    const tag = html.slice(lt, gt + 1);
    const nameMatch = tag.match(/^<(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)/);
    if (!nameMatch) { out.push(tag); pos = gt + 1; continue; }
    const closing = nameMatch[1] === "/";
    const name = nameMatch[2].toLowerCase();
    pos = gt + 1;
    if (closing) {
      if (!["script", "iframe", "style"].includes(name)) out.push(`</${name}>`);
      continue;
    }

    // Block elements whose content is dropped or sanitized wholesale.
    if (name === "script" || name === "iframe" || name === "style" || name === "title") {
      const closeIdx = lower.indexOf(`</${name}`, pos);
      const contentEnd = closeIdx === -1 ? html.length : closeIdx;
      const content = html.slice(pos, contentEnd);
      if (name === "style") out.push(`<style>${sanitizeCss(content)}</style>`);
      if (name === "title") {
        const text = content.slice(0, 2_000).replace(/<[^>]{0,512}>/g, " ").replace(/\s+/g, " ").trim();
        title ??= text ? text.slice(0, MAX_BROWSE_TITLE_CHARS) : null;
        out.push(`<title>${content.slice(0, 2_000)}</title>`);
      }
      if (closeIdx === -1) { pos = html.length; continue; }
      const closeGt = html.indexOf(">", closeIdx);
      pos = closeGt === -1 ? html.length : closeGt + 1;
      continue;
    }

    const bounded = tag.slice(0, MAX_TAG_CHARS);
    const oversized = tag.length > MAX_TAG_CHARS;
    switch (name) {
      case "object":
      case "embed":
      case "base":
        break; // dropped: plugin/navigation-base surfaces
      case "meta": {
        const equiv = attrValue(bounded, "http-equiv");
        if (!/refresh/i.test(equiv) && !oversized) out.push(stripDangerousAttrs(tag));
        break;
      }
      case "link": {
        // External stylesheets -> placeholders the server inlines after a
        // capped, SSRF-guarded fetch. Other <link> tags are dropped so
        // the frame never loads anything directly.
        const rel = attrValue(bounded, "rel");
        const href = attrValue(bounded, "href");
        const abs = /stylesheet/i.test(rel) && href && stylesheets.length < MAX_STYLESHEETS
          ? absolute(href, baseUrl) : null;
        if (abs) {
          stylesheets.push(abs);
          out.push(`<!--zor-css-${stylesheets.length - 1}-->`);
        }
        break;
      }
      case "img": {
        // Images -> data-zor-img, proxied as blobs by the parent.
        const abs = absolute(attrValue(bounded, "src"), baseUrl);
        let img = oversized ? "<img>" : stripDangerousAttrs(tag);
        if (abs && images.length < MAX_IMAGES) {
          if (!images.includes(abs)) images.push(abs);
          img = img.replace(/<img/i, `<img data-zor-img="${abs.replaceAll('"', "&quot;")}"`);
        }
        out.push(img);
        break;
      }
      case "a": {
        // Links -> routed through the proxy session by the parent page.
        const href = attrValue(bounded, "href");
        const abs = href && !href.startsWith("#") ? absolute(href, baseUrl) : null;
        const cleaned = oversized ? "" : stripDangerousAttrs(tag).slice(2, -1);
        out.push(abs
          ? `<a${cleaned} href="#" data-zor-url="${abs.replaceAll('"', "&quot;")}">`
          : `<a${cleaned}>`);
        break;
      }
      case "form":
        out.push('<form data-zor-disabled="true">');
        break;
      case "button":
      case "input": {
        const isSubmit = /submit/i.test(attrValue(bounded, "type"));
        const cleaned = oversized ? `<${name}>` : stripDangerousAttrs(tag);
        out.push(isSubmit ? cleaned.replace(/>$/, " disabled>") : cleaned);
        break;
      }
      default:
        out.push(oversized ? `<${name}>` : stripDangerousAttrs(tag));
    }
  }

  let result = out.join("");
  const banner = `<div style="font:12px system-ui,sans-serif;background:#0b1030;color:#d2ddf7;padding:6px 10px;border-bottom:1px solid #5b70a8">ZOR proxied view · scripts and forms disabled · links stay inside your session</div>`;
  if (/<body[^>]{0,8192}>/i.test(result)) result = result.replace(/<body[^>]{0,8192}>/i, (m) => m + banner);
  else result = banner + result;
  if (/<\/body>/i.test(result)) result = result.replace(/<\/body>/i, INTERCEPTOR + "</body>");
  else result += INTERCEPTOR;
  return { html: result, title, stylesheets, images };
}
