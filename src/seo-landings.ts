import { webCatalog } from "./app-catalog";
import { siteHeadHtml } from "./site-meta";
import { navbarHtml, footerHtml, NAVBAR_CSS } from "./navbar";

// Search-intent landings: one indexable, server-rendered page per public
// utility tool, so a query like "convert mp4 to mp3" lands on a page that
// answers it and opens the tool directly. Free tools say free; paid tools
// say the exact credit price and quote-before-charge. Nothing here invents
// ratings, reviews or prices: price text comes from the catalog manifest.
const INTENT: Record<string, { slug: string; h1: string; query: string }> = {
  mp4_to_mp3: { slug: "convert-mp4-to-mp3", h1: "Convert MP4 to MP3 online, free", query: "convert mp4 to mp3" },
  pdf_to_text: { slug: "pdf-to-text", h1: "Extract text from a PDF online", query: "pdf to text" },
  text_to_pdf: { slug: "text-to-pdf", h1: "Convert text to PDF online", query: "text to pdf" },
  markdown_to_pdf: { slug: "markdown-to-pdf", h1: "Convert Markdown to PDF online", query: "markdown to pdf" },
  pdf_to_markdown: { slug: "pdf-to-markdown", h1: "Convert PDF to Markdown online", query: "pdf to markdown" },
  ocr_image: { slug: "ocr-image-to-text", h1: "OCR: extract text from an image online", query: "image to text ocr" },
  remove_background: { slug: "remove-image-background", h1: "Remove an image background online", query: "remove background from image" },
  image_resize: { slug: "resize-image-online", h1: "Resize and compress an image online, free", query: "resize image online" },
  extract_palette: { slug: "image-color-palette", h1: "Extract a color palette from an image, free", query: "image color palette extractor" },
  qr_generate: { slug: "qr-code-generator", h1: "QR code generator, free", query: "qr code generator" },
  clean_metadata: { slug: "remove-file-metadata", h1: "Remove metadata from a file online, free", query: "remove exif metadata online" },
  transcribe_video: { slug: "transcribe-video-to-text", h1: "Transcribe video or audio to text online", query: "transcribe video to text" },
  website_screenshot: { slug: "website-screenshot", h1: "Take a website screenshot online", query: "website screenshot online" },
  responsive_preview: { slug: "responsive-design-preview", h1: "Responsive design preview, free", query: "responsive design tester" },
  redact_pii: { slug: "redact-personal-data", h1: "Redact personal data from text online", query: "redact pii online" },
  detect_pii: { slug: "detect-personal-data", h1: "Detect personal data in text, free", query: "pii detector" },
  secret_scan: { slug: "scan-text-for-secrets", h1: "Scan text for leaked secrets, free", query: "secret scanner online" },
  json_validate_repair: { slug: "json-validator", h1: "Validate and repair JSON online, free", query: "json validator" },
  summarize: { slug: "summarize-text-online", h1: "Summarize text online", query: "text summarizer" },
  wikipedia_search: { slug: "wikipedia-search", h1: "Search Wikipedia, free", query: "wikipedia search" },
  cert_search: { slug: "certificate-transparency-search", h1: "Certificate transparency search, free", query: "certificate transparency search" },
  proton_translate: { slug: "private-translate", h1: "Translate text privately with Proton Lumo", query: "private translator" },
  private_agent: { slug: "private-ai-agent", h1: "Private AI agent chat with Proton Lumo", query: "private ai agent" },
  payment_links: { slug: "private-payment-links", h1: "Create a private payment link", query: "payment link generator" },
  private_channels: { slug: "private-encrypted-chat", h1: "Create a private encrypted chat link", query: "private encrypted chat" },
  zor_proxy: { slug: "private-web-fetch", h1: "Fetch a web page privately", query: "private web proxy fetch" },
};
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export function seoTools() {
  return webCatalog().filter((t) => INTENT[t.id]).map((t) => ({ ...t, ...INTENT[t.id] }));
}
export function seoToolBySlug(slug: string) { return seoTools().find((t) => t.slug === slug); }
const isFree = (t: ReturnType<typeof seoTools>[number]) => t.baseCredits === 0 && t.variableCredits === 0;
function priceText(t: ReturnType<typeof seoTools>[number]) {
  if (!isFree(t)) return `Paid tool: ${t.priceLabel}. Running it requires wallet sign-in and Ownerz credits (100 credits = $1), quoted before anything is charged; new wallets get 125 trial credits. This page is free to read, execution is not free.`;
  return t.execution === "local" ? "Free, runs locally in your browser. No payment and no sign-in needed." : "Free to run, no payment needed. Hosted execution requires wallet sign-in (no email).";
}
function faq(t: ReturnType<typeof seoTools>[number]) {
  return [
    [`How do I ${t.query}?`, `Open the tool, add your input, and run it. ${t.description}`],
    [`Is ${t.title} free?`, priceText(t)],
    ["Do I need an account or email?", isFree(t) && t.execution === "local" ? "No. This tool runs locally in your browser tab, with no sign-in and no payment." : "No email or name, but hosted execution requires Starknet wallet sign-in" + (isFree(t) ? "; running it is free." : " and enough Ownerz credits for the quoted price.")],
    ["What happens to my file or text?", `Privacy level: ${t.privacyLevel}. Provider: ${t.provider}. Retention: ${t.retention}. The tool page states this before you run it, and hosted results are encrypted for one hour.`],
  ] as const;
}
const CSS = `*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef2ff;background:#050716 url(/assets/ownerz_cosmic_background.png?v=0.32.25) center/cover fixed}main{max-width:880px;margin:0 auto;padding:28px 18px 10px}h1{font-size:clamp(30px,6vw,52px);line-height:1.05;margin:26px 0 12px}.lead{font-size:18px;line-height:1.6;color:#c6d0f2}.cta{display:inline-block;margin:18px 0;padding:15px 26px;border-radius:999px;background:linear-gradient(145deg,#7dffd4,#8fd8ff);color:#07102e;font-weight:800;text-decoration:none}.card{background:rgba(10,16,48,.62);border:1px solid rgba(143,216,255,.35);border-radius:18px;padding:18px;margin:14px 0;backdrop-filter:blur(12px)}a{color:#8fd8ff}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.grid a{text-decoration:none;color:#eef2ff}.muted{color:#aebadd}`;
function shell(origin: string, path: string, title: string, desc: string, body: string, jsonLd: unknown) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${siteHeadHtml({ page: title, description: desc, origin, path })}<script type="application/ld+json">${JSON.stringify(jsonLd).replaceAll("<", "\\u003c")}</script><style>${NAVBAR_CSS}${CSS}</style></head><body><main>${navbarHtml("/app")}${body}</main>${footerHtml()}</body></html>`;
}
export function seoLandingPage(origin: string, slug: string): string | null {
  const t = seoToolBySlug(slug); if (!t) return null;
  const path = `/${t.slug}`, url = `${origin}${path}`;
  const desc = `${t.h1}. ${t.description} ${priceText(t)}`.slice(0, 300);
  const related = seoTools().filter((x) => x.family === t.family && x.id !== t.id).slice(0, 6);
  const faqs = faq(t);
  const body = `<nav aria-label="Breadcrumb"><a href="/">Ownerz</a> / <a href="/free-tools">Tools</a> / ${esc(t.title)}</nav>
<h1>${esc(t.h1)}</h1><p class="lead">${esc(t.description)}</p>
<p><strong>${esc(priceText(t))}</strong></p>
<a class="cta" href="/app?tool=${t.id}">Use ${esc(t.title)} now</a>
<section class="card"><h2>How it works</h2><ol><li>Open the tool — it loads ready to use, no install.</li><li>Add your input. Limits and privacy are stated on the tool before you run it.</li><li>Run it and download or copy the result. ${isFree(t) ? (t.execution === "local" ? "It is free and local; no sign-in or payment step." : "It is free; wallet sign-in only, no payment step.") : "Sign in with your wallet and confirm the exact credit quote before any charge."}</li></ol>
<p class="muted">Execution: ${esc(t.execution)} · Privacy: ${esc(t.privacyLevel)} · Provider: ${esc(t.provider)} · Retention: ${esc(t.retention)}</p></section>
<section class="card"><h2>Frequently asked questions</h2>${faqs.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}</section>
${related.length ? `<section><h2>Related tools</h2><div class="grid">${related.map((r) => `<a class="card" href="/${r.slug}"><strong>${esc(r.h1)}</strong><br><span class="muted">${esc(r.priceLabel ?? "")}</span></a>`).join("")}</div></section>` : ""}`;
  const jsonLd = { "@context": "https://schema.org", "@graph": [
    { "@type": "WebApplication", name: `Ownerz ${t.title}`, url, applicationCategory: "UtilitiesApplication", operatingSystem: "Web", description: desc, offers: { "@type": "Offer", price: isFree(t) ? "0" : String(t.baseCredits / 100), priceCurrency: "USD" } },
    { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Ownerz", item: `${origin}/` }, { "@type": "ListItem", position: 2, name: "Tools", item: `${origin}/free-tools` }, { "@type": "ListItem", position: 3, name: t.title, item: url }] },
    { "@type": "FAQPage", mainEntity: faqs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ] };
  return shell(origin, path, t.h1, desc, body, jsonLd);
}
export function freeToolsPage(origin: string) {
  const tools = seoTools();
  const body = `<h1>Free and private online tools</h1><p class="lead">Convert, extract, redact and check files without an email account. Free tools need no payment; paid tools quote the exact credits first.</p><div class="grid">${tools.map((t) => `<a class="card" href="/${t.slug}"><strong>${esc(t.h1)}</strong><br><span class="muted">${esc(t.priceLabel ?? "")}</span></a>`).join("")}</div>`;
  return shell(origin, "/free-tools", "Free and private online tools", "Free private online tools: convert MP4 to MP3, PDF to text, OCR, remove metadata, QR codes and more. No email; free tools need no payment.", body,
    { "@context": "https://schema.org", "@type": "ItemList", itemListElement: tools.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.h1, url: `${origin}/${t.slug}` })) });
}
export function sitemapXml(origin: string) {
  const paths = ["/", "/app", "/free-tools", "/tools", "/agents", "/pricing", "/developers", "/support", ...seoTools().map((t) => `/${t.slug}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((p) => `<url><loc>${esc(origin + p)}</loc></url>`).join("")}</urlset>`;
}
export function robotsTxt(origin: string) {
  return `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /pay/\nDisallow: /claim/\nDisallow: /unlock/\nDisallow: /channel/\nDisallow: /oauth/\nDisallow: /alt\nSitemap: ${origin}/sitemap.xml\n`;
}
