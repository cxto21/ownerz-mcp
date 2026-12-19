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
//   are fetched server-side and inlined (capped), same reason.
// - JS-rendered sites show their static HTML. This is a reading
//   browser, not a full browser engine and not a VPN/Tor replacement.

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
  try {
    const url = new URL(raw.replaceAll("&amp;", "&"), base);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch { return null; }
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
  let html = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<(object|embed|base|meta[^>]+http-equiv=["']?refresh)[^>]*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(srcdoc|formaction|xlink:href)\s*=\s*("[^"]*"|'[^']*')/gi, "");

  // External stylesheets -> placeholders the server inlines after a
  // capped, SSRF-guarded fetch. Other <link> tags are dropped so the
  // frame never loads anything directly.
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    const rel = tag.match(/rel=["']([^"']*)["']/i)?.[1] ?? "";
    const href = tag.match(/href=["']([^"']*)["']/i)?.[1] ?? "";
    if (/stylesheet/i.test(rel) && href && stylesheets.length < 5) {
      const abs = absolute(href, baseUrl);
      if (abs) {
        stylesheets.push(abs);
        return `<!--zor-css-${stylesheets.length - 1}-->`;
      }
    }
    return "";
  });

  // Images -> data-zor-img, proxied as blobs by the parent. src/srcset
  // are removed so the frame itself loads nothing from the network.
  html = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tag.match(/\ssrc=["']([^"']*)["']/i)?.[1] ?? "";
    const abs = src ? absolute(src, baseUrl) : null;
    let out = tag.replace(/\s(src|srcset|sizes)\s*=\s*("[^"]*"|'[^']*')/gi, "");
    if (abs && images.length < 24) {
      if (!images.includes(abs)) images.push(abs);
      out = out.replace(/<img/i, `<img data-zor-img="${abs.replaceAll('"', "&quot;")}"`);
    }
    return out;
  });

  // Links -> routed through the proxy session by the parent page.
  html = html.replace(/<a\b([^>]*)>/gi, (tag, attrs: string) => {
    const href = attrs.match(/\shref=["']([^"']*)["']/i)?.[1] ?? "";
    const abs = href && !href.startsWith("#") ? absolute(href, baseUrl) : null;
    const cleaned = attrs
      .replace(/\shref\s*=\s*("[^"]*"|'[^']*')/gi, "")
      .replace(/\starget\s*=\s*("[^"]*"|'[^']*')/gi, "");
    return abs
      ? `<a${cleaned} href="#" data-zor-url="${abs.replaceAll('"', "&quot;")}">`
      : `<a${cleaned}>`;
  });

  // Forms render but cannot submit: no action, disabled submit controls.
  html = html
    .replace(/<form\b[^>]*>/gi, '<form data-zor-disabled="true">')
    .replace(/<button\b([^>]*type=["']submit["'][^>]*)>/gi, "<button$1 disabled>")
    .replace(/<input\b([^>]*type=["']submit["'][^>]*)>/gi, "<input$1 disabled>");

  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() || null;
  const banner = `<div style="font:12px system-ui,sans-serif;background:#0b1030;color:#cbd6f5;padding:6px 10px;border-bottom:1px solid #43508a">ZOR proxied view · scripts and forms disabled · links stay inside your session</div>`;
  if (/<body[^>]*>/i.test(html)) html = html.replace(/<body[^>]*>/i, (m) => m + banner);
  else html = banner + html;
  if (/<\/body>/i.test(html)) html = html.replace(/<\/body>/i, INTERCEPTOR + "</body>");
  else html += INTERCEPTOR;
  return { html, title, stylesheets, images };
}
