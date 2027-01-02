import { webCatalog } from "./app-catalog";
import { toolPath } from "./tool-routes";
import { siteHeadHtml } from "./site-meta";
import { navbarHtml, footerHtml, NAVBAR_CSS } from "./navbar";

// Search-intent landings: one indexable, server-rendered page per public
// utility tool, so a query like "convert mp4 to mp3" lands on a page that
// answers it and opens the tool directly. Free tools say free; paid tools
// say the exact credit price and quote-before-charge. Nothing here invents
// ratings, reviews or prices: price text comes from the catalog manifest.
const INTENT: Record<string, { slug: string; h1: string; query: string }> = {
  image_filter: { slug: "image-filters-online", h1: "Image filters online, free and local", query: "image filters online" },
  image_crop: { slug: "crop-image-online", h1: "Crop an image online, free and local", query: "crop image online" },
  image_resize_compress: { slug: "compress-image-online", h1: "Resize and compress an image online, free", query: "compress image online" },
  image_convert: { slug: "convert-image-format-online", h1: "Convert image format online, free", query: "convert png to jpg online" },
  image_watermark: { slug: "watermark-image-online", h1: "Add a text watermark to an image online, free", query: "watermark image online" },
  image_blur_region: { slug: "blur-part-of-image-online", h1: "Blur part of an image online, free and local", query: "blur part of image online" },
  audio_effects: { slug: "audio-effects-online", h1: "Audio effects online, free and local", query: "audio effects online" },
  audio_trim: { slug: "trim-audio-online", h1: "Trim audio online, free and local", query: "trim audio online" },
  audio_normalize: { slug: "normalize-audio-online", h1: "Normalize audio online, free and local", query: "normalize audio online" },
  audio_convert_wav: { slug: "convert-audio-to-wav-online", h1: "Convert audio to WAV online, free", query: "convert mp3 to wav online" },
  video_trim: { slug: "trim-video-online", h1: "Trim a video online, free and local", query: "trim video online" },
  video_mute: { slug: "mute-video-online", h1: "Mute a video online, free and local", query: "mute video online" },
  video_speed: { slug: "change-video-speed-online", h1: "Change video speed online, free and local", query: "change video speed online" },
  video_poster: { slug: "extract-video-poster-frame", h1: "Extract a video poster frame online, free", query: "extract frame from video online" },
  video_extract_audio: { slug: "extract-audio-from-video-online", h1: "Extract audio from a video online, free", query: "extract audio from video online" },
  video_resize_compress: { slug: "compress-video-online", h1: "Resize and compress a video online, free", query: "compress video online" },
  mp4_to_mp3: { slug: "convert-mp4-to-mp3", h1: "Convert MP4 to MP3 online, free", query: "convert mp4 to mp3" },
  pdf_to_text: { slug: "pdf-to-text", h1: "Extract text from a PDF online", query: "pdf to text" },
  invoice_pdf: { slug: "invoice-pdf-generator", h1: "Invoice PDF generator", query: "invoice pdf generator" },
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
  jwt_decode: { slug: "jwt-decoder", h1: "Decode a JWT online, free", query: "jwt decoder" },
  regex_test: { slug: "regex-tester", h1: "Test a regular expression online, free", query: "regex tester" },
  text_diff: { slug: "text-diff", h1: "Diff two texts online, free", query: "text diff checker" },
  cron_explain: { slug: "cron-expression-explainer", h1: "Explain a cron expression online, free", query: "cron expression explainer" },
  csv_json_convert: { slug: "csv-to-json-converter", h1: "Convert CSV to JSON online, free", query: "csv to json converter" },
  url_safety_check: { slug: "url-safety-checker", h1: "Check a URL for safety signals, free", query: "url safety checker" },
  summarize: { slug: "summarize-text-online", h1: "Summarize text online", query: "text summarizer" },
  wikipedia_search: { slug: "wikipedia-search", h1: "Search Wikipedia, free", query: "wikipedia search" },
  file_reputation: { slug: "file-hash-reputation-check", h1: "Ownerz Hashlookup, free", query: "sha256 malware hash check" },
  cert_search: { slug: "certificate-transparency-search", h1: "Certificate transparency search, free", query: "certificate transparency search" },
  proton_translate: { slug: "private-translate", h1: "Translate text privately with Proton Lumo", query: "private translator" },
  private_agent: { slug: "private-ai-agent", h1: "Private AI agent chat with Proton Lumo", query: "private ai agent" },
  payment_links: { slug: "private-payment-links", h1: "Create a private payment link", query: "payment link generator" },
  private_channels: { slug: "private-encrypted-chat", h1: "Create a private encrypted chat link", query: "private encrypted chat" },
  zor_proxy: { slug: "private-web-fetch", h1: "Fetch a web page privately", query: "private web proxy fetch" },
  verify_receipt: { slug: "verify-ownerz-receipt", h1: "Verify an Ownerz receipt, free", query: "verify signed receipt" },
  agent_discovery: { slug: "discover-starknet-agents", h1: "Discover Starknet ERC-8004 agents, free", query: "discover starknet agents" },
  tool_discovery: { slug: "discover-agent-tools", h1: "Discover agent tools, free", query: "discover agent tools" },
  chinchon_scorekeeper: { slug: "chinchon-scorekeeper", h1: "Chinchon scorekeeper, free and local", query: "chinchon scorekeeper" },
  local_node: { slug: "run-javascript-online", h1: "Run JavaScript online locally, free", query: "run javascript online" },
  paid_file_unlock: { slug: "sell-a-file-download", h1: "Sell a file download with a paid unlock link", query: "sell digital file download" },
  soulbound_badges: { slug: "soulbound-badge-generator", h1: "Create a soulbound badge claim link", query: "soulbound badge generator" },
  usernames: { slug: "private-username-credential", h1: "Register a private @username credential", query: "private username credential" },
  hosted_memory: { slug: "encrypted-hosted-memory", h1: "Store encrypted hosted memory", query: "encrypted hosted memory" },
  project_memory: { slug: "project-memory-for-agents", h1: "Project memory boards for agents", query: "project memory for agents" },
  privacy_bridge: { slug: "privacy-bridge-testnet", h1: "Privacy Bridge: EVM USDC to STRK20 pool (testnet)", query: "privacy bridge strk20" },
  get_balance: { slug: "check-ownerz-credit-balance", h1: "Check your Ownerz credit balance", query: "check credit balance" },
  context_status: { slug: "private-brain-status", h1: "Private Brain vault status, local and free", query: "private brain vault status" },
  context_search: { slug: "private-brain-search", h1: "Search your private vault locally, free", query: "search private vault locally" },
  context_pack: { slug: "private-brain-context-pack", h1: "Build a local context pack with citations, free", query: "build context pack citations" },
  remember: { slug: "private-brain-remember", h1: "Remember locally in your own vault, free", query: "local private memory" },
  recall: { slug: "private-brain-recall", h1: "Recall private memories locally, free", query: "recall private memories" },
  forget: { slug: "private-brain-forget", h1: "Delete a private memory locally, free", query: "delete private memory" },
  export_context: { slug: "export-private-brain", h1: "Export your Private Brain locally, free", query: "export private brain" },
};
// First path segments already owned by product/API/asset routes. A generated
// SEO slug must never shadow one (routes are registered after these in
// index.ts, but a collision would silently make one surface unreachable).
export const RESERVED_SEO_SLUGS = new Set([
  "", "app", "free-tools", "sitemap.xml", "robots.txt", "agents", "8004",
  "tools", "8257", "api", "links", "pay", "unlock", "u", "badges", "claim",
  "channel", "status", "pricing", "developers", "support", "terms",
  "privacy", "health", "llms.txt", "agent-install.md", "auth.md", "skills",
  "oauth", "mcp", "a2a", "assets", "public", "favicon.ico", "s",
  "manifest.webmanifest", "preview-flap", "preview-butterfly",
  "preview-orbital", "preview-scroll", "season-1", "season", "ownerz-season-1",
  "projects", "vault", "trade", "marketplace", "blind-relay", "agent", "chats", "media-studio", "expiring", "renewals", "everyday", "chinchon", "b", "p", "f", "book",
]);
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "tool";
const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export function seoTools() {
  // Automatic coverage: every catalog tool gets a landing. Curated INTENT
  // entries win; any future tool without one is generated from its manifest
  // title/keywords, so adding a tool can never silently miss SEO coverage.
  const catalog = webCatalog();
  const toolIds = new Set(catalog.map((t) => t.id));
  const used = new Set<string>();
  return catalog.map((t) => {
    const curated = INTENT[t.id];
    let slug = curated?.slug ?? slugify(t.title);
    if (RESERVED_SEO_SLUGS.has(slug) || toolIds.has(slug) || slug.startsWith("alt")) slug = `tool-${slug}`;
    if (used.has(slug)) slug = `${slug}-${slugify(t.id)}`;
    let n = 2; const base = slug;
    while (used.has(slug) || RESERVED_SEO_SLUGS.has(slug)) slug = `${base}-${n++}`;
    used.add(slug);
    const free = t.baseCredits === 0 && t.variableCredits === 0 && t.availability !== "gated";
    return { ...t, slug,
      h1: curated?.h1 ?? `${t.title}${free ? ", free" : " online"}`,
      query: curated?.query ?? (t.taskKeywords?.slice(0, 4).join(" ") || t.title.toLowerCase()) };
  });
}
export function seoToolBySlug(slug: string) { return seoTools().find((t) => t.slug === slug); }
const isFree = (t: ReturnType<typeof seoTools>[number]) => t.baseCredits === 0 && t.variableCredits === 0 && t.availability !== "gated";
const isGated = (t: ReturnType<typeof seoTools>[number]) => t.availability === "gated";
const isMainnetOnly = (t: ReturnType<typeof seoTools>[number]) =>
  t.networks?.length === 1 && t.networks[0] === "starknet-mainnet";
function priceText(t: ReturnType<typeof seoTools>[number]) {
  if (isGated(t)) return `Gated: ${t.title} is not available yet, so there is no price and no run to buy. Ownerz does not fake this result; the tool page states what it waits for. This page is free to read.`;
  // Slice 0.6: a mainnet-only tool states its real price and network;
  // it never promises free or testnet execution or trial credits.
  if (isMainnetOnly(t)) return `Mainnet only: ${t.priceLabel} in mainnet credits (100 credits ≈ ~$1 estimated reference), quoted before anything is charged. Ownerz pays a provider for every run, so this tool does not run on Sepolia testnet and trial credits cannot pay for it. Starknet mainnet is open on Ownerz: switch the network selector to mainnet and top up (caps USD 10 per intent, USD 20 per account per day, USD 200 global per day). This page is free to read; execution is not free.${t.id === "image_resize" ? " Resizing in the web app is local in your browser and free; the hosted agent path is the mainnet-only one." : ""}`;
  if (t.mainnet_only_modes?.length) return `Bring your own Lumo session key and you pay Proton directly; that mode runs on Sepolia or mainnet. Ownerz-key mode runs on mainnet with mainnet credits when configured. This page is free to read.`;
  if (!isFree(t)) return `Paid tool: ${t.priceLabel}. Running it requires wallet sign-in and Ownerz credits (100 credits ≈ ~$1 estimated reference), quoted before anything is charged; new wallets get 125 welcome/trial credits on Sepolia testnet (mainnet balances start at zero and are topped up). This page is free to read, execution is not free.`;
  return t.execution === "local" ? (t.runMode === "local-agent" ? "Free, runs in the local Ownerz agent on your device. No payment; the hosted service receives no vault or Drive access." : "Free, runs locally in your browser. No payment and no sign-in needed.") : "Free to run, no payment needed. Hosted execution requires wallet sign-in (no email).";
}
function faq(t: ReturnType<typeof seoTools>[number]) {
  return [
    [`How do I ${t.query}?`, isGated(t) ? `You cannot run it on Ownerz yet. ${t.description}` : `Open the tool, add your input, and run it. ${t.description}`],
    [`Is ${t.title} free?`, priceText(t)],
    ["Do I need an account or email?", isGated(t) ? "No account helps yet: the tool is gated and cannot run until it ships." : isFree(t) && t.execution === "local" ? t.runMode === "local-agent" ? "No email. It runs in the local Ownerz agent on your device, with no payment." : "No. This tool runs locally in your browser tab, with no sign-in and no payment." : "No email or name, but hosted execution requires Starknet wallet sign-in" + (isFree(t) ? "; running it is free." : " and enough Ownerz credits for the quoted price.")],
    ["What happens to my file or text?", `Privacy level: ${t.privacyLevel}. Provider: ${t.provider}. Retention: ${t.retention}. The tool page states this before you run it, and hosted results are encrypted for one hour.`],
  ] as const;
}
const CSS = `*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#eef3ff;background:#02040a url(/assets/ownerz_cosmic_background.png?v=0.32.25) center/cover fixed}main{max-width:880px;margin:0 auto;padding:28px 18px 10px}h1{font-size:clamp(30px,6vw,52px);line-height:1.05;margin:26px 0 12px}.lead{font-size:18px;line-height:1.6;color:#d2ddf7}.cta{display:inline-block;margin:18px 0;padding:15px 26px;border-radius:2px;background:linear-gradient(145deg,#99b0ff,#99b0ff);color:#050812;font-weight:800;text-decoration:none}.card{background:rgba(10,16,48,.62);border:1px solid rgba(112,145,255,.35);border-radius:2px;padding:18px;margin:14px 0;backdrop-filter:blur(12px)}a{color:#99b0ff}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}.grid a{text-decoration:none;color:#eef3ff}.muted{color:#a9b6d9}`;
function shell(origin: string, path: string, title: string, desc: string, body: string, jsonLd: unknown) {
  return `<!doctype html><html lang="en"><head>${siteHeadHtml({ page: title, description: desc, origin, path })}<script type="application/ld+json">${JSON.stringify(jsonLd).replaceAll("<", "\\u003c")}</script><style>${NAVBAR_CSS}${CSS}</style></head><body><main>${navbarHtml("/#catalog")}${body}</main>${footerHtml()}</body></html>`;
}
export function seoLandingPage(origin: string, slug: string): string | null {
  const t = seoToolBySlug(slug); if (!t) return null;
  const path = `/${t.slug}`, url = `${origin}${path}`;
  const desc = `${t.h1}. ${t.description} ${priceText(t)}`.slice(0, 300);
  const related = seoTools().filter((x) => x.family === t.family && x.id !== t.id).slice(0, 6);
  const faqs = faq(t);
  const body = `<nav aria-label="Breadcrumb"><a href="/">Ownerz</a> / <a href="/#catalog">Tools</a> / ${esc(t.title)}</nav>
<h1>${esc(t.h1)}</h1><p class="lead">${esc(t.description)}</p>
<p><strong>${esc(priceText(t))}</strong></p>
<a class="cta" href="${toolPath(t.id)}">${isGated(t) ? `See ${esc(t.title)} status` : `Use ${esc(t.title)} now`}</a>
<section class="card"><h2>How it works</h2><ol><li>${isGated(t) ? "Open the tool page to read the exact gate." : "Open the tool — it loads ready to use, no install."}</li><li>${isGated(t) ? "No input is accepted and no result is faked." : "Add your input. Limits and privacy are stated on the tool before you run it."}</li><li>${isGated(t) ? "Browse live tools from the catalog instead." : "Run it and download or copy the result."} ${isGated(t) ? "It ships only with a real model or provider, an exact quote, and caps." : isMainnetOnly(t) ? "Hosted execution is mainnet only: switch the network selector to mainnet, top up mainnet credits, and confirm the exact quote before any charge; Sepolia quotes are rejected with no charge." : isFree(t) ? (t.execution === "local" ? "It is free and local; no sign-in or payment step." : "It is free; wallet sign-in only, no payment step.") : "Sign in with your wallet and confirm the exact credit quote before any charge."}</li></ol>
<p class="muted">Execution: ${esc(t.execution)} · Privacy: ${esc(t.privacyLevel)} · Provider: ${esc(t.provider)} · Retention: ${esc(t.retention)} · Marginal cost: ${esc(String(t.marginal_cost ?? ""))} · Networks: ${esc((t.networks ?? []).join(", "))}</p></section>
<section class="card"><h2>Frequently asked questions</h2>${faqs.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join("")}</section>
${related.length ? `<section><h2>Related tools</h2><div class="grid">${related.map((r) => `<a class="card" href="/${r.slug}"><strong>${esc(r.h1)}</strong><br><span class="muted">${esc(r.priceLabel ?? "")}</span></a>`).join("")}</div></section>` : ""}`;
  const jsonLd = { "@context": "https://schema.org", "@graph": [
    { "@type": "WebApplication", name: `Ownerz ${t.title}`, url, applicationCategory: "UtilitiesApplication", operatingSystem: "Web", description: desc, ...(isGated(t) ? {} : { offers: { "@type": "Offer", price: isFree(t) ? "0" : String(t.baseCredits / 100), priceCurrency: "USD" } }) },
    { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Ownerz", item: `${origin}/` }, { "@type": "ListItem", position: 2, name: "Tools", item: `${origin}/#catalog` }, { "@type": "ListItem", position: 3, name: t.title, item: url }] },
    { "@type": "FAQPage", mainEntity: faqs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
  ] };
  return shell(origin, path, t.h1, desc, body, jsonLd);
}
export function sitemapXml(origin: string) {
  const paths = ["/", "/season-1", "/tools", "/agents", "/pricing", "/developers", "/support", ...seoTools().map((t) => `/${t.slug}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((p) => `<url><loc>${esc(origin + p)}</loc></url>`).join("")}</urlset>`;
}
export function robotsTxt(origin: string) {
  return `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /pay/\nDisallow: /claim/\nDisallow: /unlock/\nDisallow: /channel/\nDisallow: /oauth/\nDisallow: /alt\nSitemap: ${origin}/sitemap.xml\n`;
}

export const SEO_SLUG_ALIASES: Record<string,string> = { "image-crop-online": "crop-image-online" };
