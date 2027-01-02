// Web catalog metadata for /app: per-tool parameters plus web-only local
// tools, merged with the MCP catalog manifests so the grid and workspace
// are driven by one metadata source.

import { TOOLS } from "./tools/registry";
import { EVERYDAY_TOOLS } from "./everyday-definitions";
import { toolCostClassification, toolNetworkBadge } from "./tool-cost";
import { DEFAULT_GATE_THRESHOLD, isTrulyFreeUsable } from "./ux-p0";

export type WebParam = {
  name: string;
  type: "file" | "text" | "input" | "password" | "url" | "number" | "code" | "select" | "devices";
  label: string;
  accept?: string;
  placeholder?: string;
  optional?: boolean;
  defaultValue?: string;
  options?: { value: string; label: string }[];
  hint?: string;
  // Conditional field: only shown (and enabled) when another param has
  // this exact value. Hidden fields keep their saved value but are not
  // presented as applicable to the current selection.
  showWhen?: { param: string; equals?: string; equalsAny?: string[]; notEquals?: string };
  // Progressive disclosure: rendered inside a collapsed "More options"
  // group so the basic form fits one screen (P0 channels). Advanced
  // values still submit exactly as before.
  advanced?: boolean;
  // Label that follows another param's value, e.g. source vs destination.
  labelByValue?: { param: string; labels: Record<string, string> };
  min?: number;
  max?: number;
  step?: number;
};

// Per-tool web parameters. Everything else (title, description, price,
// privacy, provider, retention) comes from the catalog manifest.
const WEB_PARAMS: Record<string, WebParam[]> = {
  pdf_to_text: [{ name: "file", type: "file", label: "PDF file", accept: ".pdf,application/pdf", hint: "Maximum 5 MB / 100 pages." }],
  text_to_pdf: [
    { name: "text", type: "text", label: "Text", placeholder: "Paste the text for your PDF" },
    { name: "title", type: "input", label: "PDF title", optional: true, placeholder: "Ownerz document" },
  ],
  redact_pii: [{ name: "text", type: "text", label: "Text", placeholder: "Paste text with emails, phones, or cards to redact" }],
  summarize: [
    { name: "text", type: "text", label: "Text", placeholder: "Paste the text to summarize" },
    { name: "sentences", type: "number", label: "Sentences (1-12)", optional: true, defaultValue: "5" , min: 1, max: 12, step: 1 },
  ],
  extract_palette: [
    { name: "file", type: "file", label: "Image", accept: "image/*", hint: "Any image format; extracted locally in this tab. Agents get PNG palette extraction over MCP." },
    { name: "colors", type: "number", label: "Colors (2-12)", optional: true, defaultValue: "6" , min: 2, max: 12, step: 1 },
  ],
  remove_background: [{ name: "file", type: "file", label: "Image", accept: "image/*", hint: "JPEG, PNG, or WebP, maximum 5 MB, 4096px per side / 16 MP. Transparent PNG result." }],
  pdf_to_markdown: [{ name: "file", type: "file", label: "PDF file", accept: ".pdf,application/pdf", hint: "Maximum 5 MB / 100 pages." }],
  markdown_to_pdf: [
    { name: "text", type: "text", label: "Markdown", placeholder: "# Title\n\nPaste Markdown here" },
    { name: "title", type: "input", label: "PDF title", optional: true },
  ],
  image_resize: [
    { name: "file", type: "file", label: "Image", accept: "image/*", hint: "Resized locally in this tab, free. Agents pay 2 credits hosted." },
    { name: "width", type: "number", label: "Target width (px)", optional: true, defaultValue: "1024" , min: 16, max: 2048, step: 1 },
    { name: "format", type: "select", label: "Format", defaultValue: "webp", options: [
      { value: "webp", label: "WebP" }, { value: "jpeg", label: "JPEG" }, { value: "png", label: "PNG" }] },
    { name: "quality", type: "number", label: "Quality (1-100)", optional: true, defaultValue: "82" , min: 1, max: 100, step: 1 },
  ],
  qr_generate: [
    { name: "text", type: "input", label: "Text or URL", placeholder: "https://example.com" },
    { name: "size", type: "number", label: "Size (px)", optional: true, defaultValue: "512" , min: 128, max: 1024, step: 1 },
  ],
  transcribe_video: [
    { name: "file", type: "file", label: "Audio or video file", accept: "audio/*,video/mp4,video/webm,.mp3,.wav,.ogg,.flac,.m4a,.mp4,.mov,.webm", optional: true, hint: "MP3, WAV, OGG, FLAC, WebM, MP4, M4A, or MOV, maximum 10 MB / 10 minutes. Duration is auto-detected from the file before charging: 5 credits first minute, +2 per extra started minute. Or paste a direct media URL below." },
    { name: "url", type: "url", label: "Or direct media URL", optional: true, placeholder: "https://example.com/talk.mp4", hint: "Direct link to an audio/video file, fetched and duration-checked by Ownerz before charging (maximum 10 MB / 10 minutes). Page links such as YouTube watch pages are not media files; upload the file instead." },
    { name: "language", type: "input", label: "Language code (optional)", optional: true, placeholder: "en, es, pt…" },
  ],
  ocr_image: [{ name: "file", type: "file", label: "Image", accept: "image/*", hint: "JPEG, PNG, or WebP, maximum 5 MB, 4096px per side / 16 MP." }],
  website_screenshot: [
    { name: "url", type: "url", label: "Site URL", placeholder: "example.com" },
    { name: "width", type: "select", label: "Viewport width", defaultValue: "390", options: [
      { value: "360", label: "Phone 360" }, { value: "390", label: "Phone 390" },
      { value: "768", label: "Tablet 768" }, { value: "1280", label: "Laptop 1280" },
      { value: "1440", label: "Desktop 1440" }] },
  ],
  clean_metadata: [
    { name: "file", type: "file", label: "Video, audio, PDF, image, or text file", accept: "video/mp4,video/quicktime,video/webm,audio/*,application/pdf,image/jpeg,image/png,image/webp,image/gif,.mp4,.mov,.m4a,.webm,.mp3,.wav,.ogg,.flac,.pdf,.jpg,.jpeg,.png,.webp,.gif,.txt,.md", optional: true, hint: "MP4/MOV/M4A, WebM, MP3, WAV, OGG, FLAC, PDF, JPEG, PNG, WebP, or GIF, maximum 10 MB. Metadata is stripped without re-encoding; the media itself is preserved." },
    { name: "text", type: "text", label: "Or paste text", optional: true, placeholder: "Frontmatter is stripped from pasted text" },
  ],
  secret_scan: [{ name: "text", type: "text", label: "Text", placeholder: "Paste text or config to scan. Secret values are never echoed." }],
  detect_pii: [{ name: "text", type: "text", label: "Text", placeholder: "Paste text to check for personal data. Values are never returned." }],
  json_validate_repair: [{ name: "text", type: "text", label: "JSON", placeholder: "{ 'almost': 'json', }" }],
  // Developer pack. No param is named "text": the popup generic mapper
  // only sends every declared param for tools without a text param.
  jwt_decode: [
    { name: "token", type: "text", label: "JWT", placeholder: "eyJhbGciOi…", hint: "Decoded and structure-checked only. No key is accepted and the signature is never verified; do not paste a live token you cannot rotate." },
  ],
  regex_test: [
    { name: "pattern", type: "input", label: "Pattern", placeholder: "\\b\\w+@\\w+\\.com\\b", hint: "ReDoS screen: nested/ambiguous quantifiers, backreferences, and lookbehind are rejected." },
    { name: "sample", type: "text", label: "Sample text", optional: true, placeholder: "Paste text to test against (max 5,000 characters)" },
    { name: "flags", type: "input", label: "Flags (i, m, s, u)", optional: true, placeholder: "i" },
  ],
  text_diff: [
    { name: "before", type: "text", label: "Before", optional: true, placeholder: "Original text" },
    { name: "after", type: "text", label: "After", optional: true, placeholder: "New text" },
    { name: "context_lines", type: "select", label: "Context lines", defaultValue: "3", options: [
      { value: "0", label: "0" }, { value: "1", label: "1" }, { value: "3", label: "3" },
      { value: "5", label: "5" }, { value: "10", label: "10" }] },
  ],
  cron_explain: [
    { name: "expression", type: "input", label: "Cron expression", placeholder: "30 9 * * MON-FRI" },
    { name: "count", type: "number", label: "Next runs (1-20)", optional: true, defaultValue: "5", min: 1, max: 20, step: 1 },
    { name: "timezone", type: "input", label: "Timezone", optional: true, placeholder: "UTC or America/Argentina/Buenos_Aires" },
    { name: "from", type: "input", label: "From (ISO, optional)", optional: true, placeholder: "2026-12-23T00:00:00Z" },
  ],
  csv_json_convert: [
    { name: "direction", type: "select", label: "Direction", defaultValue: "csv_to_json", options: [
      { value: "csv_to_json", label: "CSV to JSON" }, { value: "json_to_csv", label: "JSON to CSV" }] },
    { name: "data", type: "text", label: "Data", placeholder: "name,age\nAda,36" },
    { name: "delimiter", type: "select", label: "Delimiter", defaultValue: "comma", options: [
      { value: "comma", label: "Comma" }, { value: "semicolon", label: "Semicolon" },
      { value: "tab", label: "Tab" }, { value: "pipe", label: "Pipe" }] },
    { name: "header", type: "select", label: "First row is header", defaultValue: "true", options: [
      { value: "true", label: "Yes" }, { value: "false", label: "No (arrays)" }] },
    { name: "infer_types", type: "select", label: "Infer numbers/booleans", defaultValue: "false", options: [
      { value: "false", label: "No, keep strings" }, { value: "true", label: "Yes" }] },
  ],
  url_safety_check: [
    { name: "url", type: "url", label: "URL", placeholder: "https://example.com/path", hint: "Static check only: the URL is never fetched, resolved, or reputation-checked." },
  ],
  verify_receipt: [{ name: "text", type: "text", label: "Receipt JSON", placeholder: "Paste a signed Ownerz receipt" }],
  cert_search: [
    { name: "domain", type: "input", label: "Domain", placeholder: "example.com", hint: "Public Certificate Transparency records via crt.sh, queried from Ownerz. Free, cached 1 hour." },
    { name: "limit", type: "number", label: "Certificates (1-200)", optional: true, defaultValue: "50" , min: 1, max: 200, step: 1 },
  ],
  invoice_pdf: [
    { name: "seller", type: "input", label: "Seller", placeholder: "Name / business" },
    { name: "client", type: "input", label: "Client", placeholder: "Name / business" },
    { name: "invoice_number", type: "input", label: "Invoice number", placeholder: "INV-001" },
    { name: "date", type: "input", label: "Date", placeholder: "2026-12-23" },
    { name: "due_date", type: "input", label: "Due date", optional: true, placeholder: "2027-01-06" },
    { name: "currency", type: "input", label: "Currency", defaultValue: "USD" },
    { name: "items", type: "text", label: "Items JSON", placeholder: '[{"description":"Design","quantity":"2","unit_price":"50.00"}]', hint: "Exact decimal totals. Not tax or legal advice." },
    { name: "tax_percent", type: "input", label: "Tax %", optional: true, defaultValue: "0", min: 0, max: 100, step: 0.01 },
    { name: "discount_percent", type: "input", label: "Discount %", optional: true, defaultValue: "0", min: 0, max: 100, step: 0.01 },
    { name: "payment_link", type: "input", label: "Payment link (optional)", optional: true, placeholder: "https://..." },
    { name: "notes", type: "input", label: "Notes (optional)", optional: true },
  ],
  file_reputation: [
    { name: "sha256", type: "input", label: "SHA-256 hash", placeholder: "64 hex characters", hint: "Hash only, never the file. A hash can identify a known file. Unknown does not mean safe: new or modified malware will not match. No guarantee; you remain responsible before opening or executing." },
  ],
  wikipedia_search: [
    { name: "query", type: "input", label: "Search Wikipedia", placeholder: "Starknet, photosynthesis, black holes…",
      hint: "Official Wikimedia API via Ownerz proxy: the query leaves from Ownerz, not your IP. Free, cached 1 hour. Extracts are CC BY-SA 4.0." },
    { name: "language", type: "select", label: "Language", defaultValue: "en", options: [
      { value: "en", label: "English" }, { value: "es", label: "Español" },
      { value: "pt", label: "Português" }, { value: "fr", label: "Français" },
      { value: "de", label: "Deutsch" }, { value: "it", label: "Italiano" },
      { value: "nl", label: "Nederlands" }, { value: "ja", label: "日本語" },
      { value: "zh", label: "中文" }, { value: "ru", label: "Русский" },
      { value: "ar", label: "العربية" }, { value: "simple", label: "Simple English" }] },
    { name: "limit", type: "number", label: "Articles (1-10)", optional: true, defaultValue: "5", min: 1, max: 10, step: 1 },
  ],
  agent_discovery: [
    { name: "network", type: "select", label: "Network", defaultValue: "sepolia", options: [
      { value: "sepolia", label: "Starknet Sepolia" }, { value: "mainnet", label: "Starknet Mainnet" }],
      hint: "ERC-8004 agents with declared payment mode: strict STRK20, both, or public. Free, read-only." },
    { name: "page", type: "number", label: "Page (12 per page, newest first)", optional: true, defaultValue: "1", min: 1, max: 10000, step: 1 },
    { name: "agent_id", type: "number", label: "Or single agent ID", optional: true, min: 1, max: 1000000, step: 1 },
  ],
  tool_discovery: [
    { name: "query", type: "input", label: "Search tools", optional: true, placeholder: "ocr, redact, metadata…",
      hint: "Ownerz tools by default. External ERC-8257 EVM registry tools only on request: not verified by Ownerz, not STRK20, not payable here. Free, read-only. Explorer: /tools." },
    { name: "source", type: "select", label: "Source", defaultValue: "ownerz", options: [
      { value: "ownerz", label: "Ownerz tools" }, { value: "external", label: "External (not verified)" },
      { value: "all", label: "All" }] },
    { name: "chain", type: "select", label: "External chain", defaultValue: "base", options: [
      { value: "base", label: "Base" }, { value: "ethereum", label: "Ethereum" }] },
    { name: "family", type: "select", label: "Family", defaultValue: "", optional: true, options: [
      { value: "", label: "All families" }, { value: "documents", label: "Documents" },
      { value: "media", label: "Media" }, { value: "security", label: "Security" },
      { value: "agents", label: "Agents" }, { value: "private-brain", label: "Private Brain" }] },
    { name: "price", type: "select", label: "Price", defaultValue: "", optional: true, options: [
      { value: "", label: "Free + paid" }, { value: "free", label: "Free" }, { value: "paid", label: "Paid" }] },
    { name: "page", type: "number", label: "Page (24 per page)", optional: true, defaultValue: "1", min: 1, max: 10000, step: 1 },
  ],
  zor_proxy: [
    { name: "billing", type: "select", label: "Billing", defaultValue: "session", options: [
      { value: "session", label: "Time pack (session)" }, { value: "per_request", label: "Per request · 2 credits" }] },
    { name: "pack", type: "select", label: "Time pack", defaultValue: "10", options: [
      { value: "10", label: "10 min · 15 credits · 60 fetches · 25 MB" },
      { value: "30", label: "30 min · 36 credits · 150 fetches · 60 MB" },
      { value: "60", label: "60 min · 60 credits · 250 fetches · 100 MB" }],
      hint: "Session fetches cost no extra credits inside the window. Extend +10 min for 12 credits without losing the session." },
    { name: "url", type: "url", label: "Site URL", placeholder: "example.com", hint: "Fetched through Ownerz: the target sees Ownerz, not your IP. Clean text and links back; JavaScript is not executed." },
    { name: "max_chars", type: "number", label: "Text characters (1000-20000)", optional: true, defaultValue: "20000" , min: 1000, max: 20000, step: 1 },
  ],
  private_agent: [
    { name: "task", type: "text", label: "Task (one precise task, max 8,000 characters)", placeholder: "Search my vault for the launch notes and draft a 5-line summary" },
    { name: "model", type: "select", label: "Lumo model", defaultValue: "lumo-lite", options: [
      { value: "lumo-lite", label: "Lumo Lite · USD 0.25 / 1M in, 1.00 out" },
      { value: "lumo-max", label: "Lumo Max · USD 1.50 / 1M in, 5.00 out" }],
      hint: "You pay Proton per token with your own key; Ownerz charges no credits for inference. A bounded run is about USD 0.007 on Lite." },
    { name: "max_credits", type: "select", label: "Hosted-tool credit cap", defaultValue: "0", options: [
        { value: "0", label: "0 · paid tools off" }, { value: "10", label: "10 credits" },
        { value: "25", label: "25 credits" }, { value: "50", label: "50 credits" },
        { value: "100", label: "100 credits" }],
      hint: "Local Private Brain search is free. Hosted Ownerz tools run only under this cap, each quoted before it runs." },
  ],
  proton_translate: [
    { name: "text", type: "text", label: "Text to translate (max 20,000 characters)", placeholder: "Paste text to translate" },
    { name: "target", type: "select", label: "Target language", defaultValue: "en", options: [
      { value: "en", label: "English" }, { value: "es", label: "Spanish" },
      { value: "pt", label: "Portuguese" }, { value: "de", label: "German" },
      { value: "fr", label: "French" }, { value: "it", label: "Italian" }] },
    { name: "formality", type: "select", label: "Formality", defaultValue: "", optional: true, options: [
      { value: "", label: "As in the original" }, { value: "formal", label: "Formal" },
      { value: "informal", label: "Informal" }] },
    { name: "lumo_api_key", type: "password", label: "Lumo API key (session only)", optional: true,
      placeholder: "Same key as the Lumo API",
      hint: "Same key and balance as Lumo. Tab memory only, sent per request, never stored or logged; you pay Proton. Leave empty only if Ownerz-hosted mode is on." },
  ],
  media_inspect: [
    { name: "file", type: "file", label: "Media file (header checked locally, then verified)", accept: "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/ogg,audio/flac,.jpg,.jpeg,.png,.webp,.gif,.mp4,.mov,.webm,.mp3,.wav,.ogg,.flac", hint: "Real type is read from file bytes: a PDF renamed .mp3 is rejected. Only the first 256 KiB header is sent. Free. To capture or edit, open Media Studio." },
    { name: "retention_days", type: "select", label: "Storage retention quote", defaultValue: "7", options: [
      { value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }] },
  ],
  get_balance: [],
};

// Web-only local tools: same manifest shape, executed in the browser tab.
const WEB_ONLY_TOOLS = [
  {
    id: "responsive_preview", family: "media", title: "Responsive preview",
    description: "See a website side by side at real phone, tablet, laptop, and desktop widths. Frames load directly in your browser; Ownerz does not proxy the site.",
    taskKeywords: ["responsive", "preview", "mobile", "viewport", "screen", "website", "design"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
    execution: "local", availability: "live", privacyLevel: "local",
    provider: "your-browser", retention: "none", runMode: "local", runLabel: "Preview",
    params: [
      { name: "url", type: "url", label: "Site URL", placeholder: "example.com" },
      { name: "zoom", type: "select", label: "Zoom", defaultValue: "fit", options: [
        { value: "fit", label: "Fit width" }, { value: "0.5", label: "50%" },
        { value: "0.75", label: "75%" }, { value: "1", label: "100%" }] },
      { name: "devices", type: "devices", label: "Device widths" },
    ] as WebParam[],
  },
  {
    id: "media_studio", family: "media", title: "Media Studio",
    description: "Capture photo, video, and audio with your device camera and microphone, then edit locally: photo filters/rotate/crop, video trim/filter/poster, audio trim/fade/reverse. Nothing uploads; camera and mic start only when you tap. Real file type is verified from bytes, so a PDF renamed .mp3 is rejected. Saving or selling uses encrypted storage priced by size x retention, quoted first.",
    taskKeywords: ["camera", "record", "photo", "video", "audio", "edit", "filter", "microphone", "studio"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free local (~$0)",
    execution: "local", availability: "live", privacyLevel: "local",
    provider: "your-browser", retention: "none", runMode: "panel", runLabel: "Open Media Studio",
    params: [] as WebParam[],
  },
  {
    id: "mp4_to_mp3", family: "media", title: "MP4 to MP3",
    description: "Extract MP3 audio from a video locally in this tab; the converter loads on demand (about 31 MB). Your video never uploads; only the converter code downloads.",
    taskKeywords: ["mp4", "mp3", "audio", "video", "convert", "extract"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
    execution: "local", availability: "live", privacyLevel: "local",
    provider: "your-browser", retention: "none", runMode: "local", runLabel: "Run locally",
    params: [{ name: "file", type: "file", label: "Video file", accept: "video/mp4,.mp4,.mov,.webm", hint: "Local only, maximum 200 MB / 30 minutes. Never uploads." }] as WebParam[],
  },
  {
    id: "local_node", family: "documents", title: "Ownerz Node",
    description: "Run your own Node-style JavaScript locally in this tab with Ownerz Node, loaded on demand. Experimental. Only run code you wrote or trust: it executes on this page.",
    taskKeywords: ["node", "javascript", "code", "run", "npm", "script"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
    execution: "local", availability: "live", privacyLevel: "local",
    provider: "your-browser", retention: "none", runMode: "local", runLabel: "Run locally",
    params: [{ name: "code", type: "code", label: "Your code", defaultValue: "const fs = require('fs');\nfs.writeFileSync('/hello.txt', 'Hello from Ownerz Node. Nothing uploaded.');\nconsole.log(fs.readFileSync('/hello.txt', 'utf8'));\nmodule.exports = { ok: true };" }] as WebParam[],
  },
];

// Account tools: same card/workspace layer as every other tool. They call
// the existing authenticated APIs inline in the modal; /links and /badges
// remain as direct routes but are not product navigation.
const ACCOUNT_TOOLS = [
  {
    id: "payment_links", family: "payments", title: "Payment links",
    description: "Request a payment: set an amount, choose public, private STRK20, or both, and share the link or QR. The payout goes to your wallet address via escrow; no credits are issued. Created on your selected network: Sepolia testnet or mainnet.",
    taskKeywords: ["payment", "link", "pay", "collect", "charge", "invoice", "qr", "strk20", "private"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "account_record", runMode: "panel", runLabel: "Create payment link",
    params: [
      { name: "amount_usd", type: "number", label: "Amount (USD, 0.01 to 100)", defaultValue: "5" , min: 0.01, max: 100, step: 0.01 },
      { name: "accepted_assets", type: "select", label: "Accepted assets (buyer chooses)", defaultValue: "USDC,STRK", options: [
        { value: "USDC,STRK", label: "USDC and STRK" }, { value: "USDC", label: "USDC only" },
        { value: "STRK", label: "STRK only" }],
        hint: "Price stays in USD; exact token amount is quoted before the buyer signs. STRK quote includes a 1% rate buffer." },
      { name: "mode", type: "select", label: "Payment mode", defaultValue: "both", options: [
        { value: "both", label: "Both — payer chooses" }, { value: "public", label: "Public only" },
        { value: "private", label: "Private STRK20 only" }] },
      { name: "note", type: "input", label: "Note", optional: true, placeholder: "What is this payment for?" },
      { name: "ttl", type: "select", label: "Expires in", defaultValue: "604800", options: [
        { value: "86400", label: "1 day" }, { value: "604800", label: "7 days" }, { value: "2592000", label: "30 days" }] },
    ] as WebParam[],
  },

  {
    id: "paid_file_unlock", family: "payments", title: "Paid file unlock",
    description: "Sell a file download: set your price and payment mode (public, private STRK20, or both), share the unlock link, and the buyer gets the file only after verified payment. The file is encrypted in this tab (AES-256-GCM chunks, filename included); plaintext never uploads. Ownerz escrows the decryption key wrapped by its master key and releases it to the buyer after payment, so this is key escrow, not end-to-end encryption against Ownerz. Payout goes to your wallet address via escrow; no credits are issued for the sale. You pay a small storage listing fee in credits. Created on your selected network: Sepolia testnet or mainnet.",
    taskKeywords: ["sell", "file", "paid", "unlock", "download", "paywall", "store", "digital"],
    baseCredits: 3, variableCredits: 1, variableUnit: "MiB / day listed", priceLabel: "from 3 credits listing",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "ciphertext_until_expiry", runMode: "panel", runLabel: "Create paid file unlock",
    params: [
      { name: "file", type: "file", label: "File to sell (up to 5 MB)", hint: "Before encryption, this tab sends only the SHA-256 fingerprint for a best-effort known-malware check and blocks known matches. A hash can identify a known file. Unknown does not mean safe; you remain responsible for what you sell. Filename stays encrypted until the buyer pays." },
      { name: "title", type: "input", label: "Public title", placeholder: "What the buyer sees before paying" },
      { name: "password", type: "password", label: "Password (optional)", optional: true, placeholder: "Share it through a different channel than the link",
        hint: "Optional. Only password holders can pay or download. Derived locally with PBKDF2-HMAC-SHA-512; Ownerz stores only a SHA-512 verifier, never the password." },
      { name: "description", type: "input", label: "Description", optional: true },
      { name: "amount_usd", type: "number", label: "Price (USD, 0.01 to 100)", defaultValue: "5" , min: 0.01, max: 100, step: 0.01 },
      { name: "accepted_assets", type: "select", label: "Accepted assets (buyer chooses)", defaultValue: "USDC,STRK", options: [
        { value: "USDC,STRK", label: "USDC and STRK" }, { value: "USDC", label: "USDC only" },
        { value: "STRK", label: "STRK only" }],
        hint: "Price stays in USD; exact token amount is quoted before the buyer signs. STRK quote includes a 1% rate buffer." },
      { name: "mode", type: "select", label: "Payment mode", defaultValue: "both", options: [
        { value: "both", label: "Both — buyer chooses" }, { value: "public", label: "Public only" },
        { value: "private", label: "Private STRK20 only" }] },
      { name: "ttl", type: "select", label: "Listed for", defaultValue: "604800", options: [
        { value: "86400", label: "1 day" }, { value: "604800", label: "7 days" }, { value: "2592000", label: "30 days" }],
        hint: "Storage listing fee: 2 credits + 1 per started MiB per day listed. Sale payout goes to your address via escrow." },
    ] as WebParam[],
  },
  {
    id: "soulbound_badges", family: "credentials", title: "Soulbound badges",
    description: "Create a claimable soulbound badge for event attendance or credentials. Share the claim link or QR; each wallet mints one non-transferable token. Public on-chain. Created on your selected network: Sepolia testnet or mainnet.",
    taskKeywords: ["soulbound", "badge", "event", "attendance", "credential", "claim", "nft", "proof"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "account_record", runMode: "panel", runLabel: "Create badge claim link",
    params: [
      { name: "name", type: "input", label: "Badge name", placeholder: "Attended the launch" },
      { name: "event_name", type: "input", label: "Event", optional: true, placeholder: "Ownerz launch" },
      { name: "description", type: "input", label: "Description", optional: true },
      { name: "image_url", type: "url", label: "Image URL (https)", optional: true, placeholder: "https://..." },
      { name: "max_claims", type: "number", label: "Max claims", defaultValue: "100" , min: 1, max: 10000, step: 1 },
      { name: "ttl", type: "select", label: "Claim window", defaultValue: "2592000", options: [
        { value: "86400", label: "1 day" }, { value: "604800", label: "7 days" },
        { value: "2592000", label: "30 days" }, { value: "31536000", label: "365 days" }] },
    ] as WebParam[],
  },

  {
    id: "usernames", family: "credentials", title: "Private username",
    description: "Register a unique @username as a private bearer credential: an ECDSA keypair is generated in this tab, only the public key is stored, and no wallet is shown publicly. Honest limits: this is not strict soulbound and is not delivered through the STRK20 pool, because pool notes are fungible ERC-20 amounts that can be privately transferred or withdrawn elsewhere. Whoever holds the private key controls the name; losing it loses the name. Ownerz knows which account paid the registration credits; topping up privately via STRK20 hides the funding payer on-chain. Price by length: 3 chars 5000, 4: 2500, 5: 1000, 6-7: 500, 8+: 200 credits.",
    taskKeywords: ["username", "identity", "handle", "name", "soulbound", "credential", "profile"],
    baseCredits: 200, variableCredits: 0, variableUnit: "registration", priceLabel: "from 200 credits",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "account_record", runMode: "panel", runLabel: "Register username",
    params: [
      { name: "username", type: "input", label: "Username (without @)", placeholder: "your_name",
        hint: "3-24 chars, lowercase letters, digits, underscore. Your private key is generated in this tab and shown once for backup; it never reaches Ownerz." },
    ] as WebParam[],
  },

  {
    id: "hosted_memory", family: "private-brain", title: "Hosted memory",
    description: "Store a Private Brain memory hosted by Ownerz, encrypted at rest (AES-256-GCM envelope, PQC-ready wrap layer, not fully post-quantum). Priced by size and retention time; warnings before expiry, extend in one click, deleted after a 7-day grace period. Local remember stays free.",
    taskKeywords: ["remember", "memory", "hosted", "private brain", "store", "retention", "encrypted"],
    baseCredits: 4, variableCredits: 1, variableUnit: "10 KB / 30 days", priceLabel: "from 4 credits",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "encrypted_until_expiry", runMode: "panel", runLabel: "Store hosted memory",
    params: [
      { name: "text", type: "text", label: "Memory text", placeholder: "What should Ownerz remember, encrypted, for the retention period?" },
      { name: "source", type: "input", label: "Source", optional: true, placeholder: "Provenance" },
      { name: "tags", type: "input", label: "Tags", optional: true, placeholder: "comma, separated" },
      { name: "retention_days", type: "select", label: "Retention", defaultValue: "30", options: [
        { value: "7", label: "7 days" }, { value: "30", label: "30 days" },
        { value: "90", label: "90 days" }, { value: "365", label: "365 days" }],
        hint: "3 credits base + 1 per started 10 KB per started 30 days. Warnings before expiry; extend +30 days in one click; 7-day grace, then deleted." },
    ] as WebParam[],
  },
  {
    id: "secret_vault", family: "security", title: "Secret Vault",
    description: "Store API keys and tokens encrypted on your device. PQC first (ML-KEM-768), hybrid for interop, classical only explicit labeled opt-in. Ciphertext only on Ownerz; agents unlock with owner-approved scoped grants. No seeds or wallet private keys.",
    taskKeywords: ["secret", "vault", "api key", "token", "password", "pqc", "ml-kem", "agent credentials"],
    baseCredits: 10, variableCredits: 5, variableUnit: "extra 30 days", priceLabel: "from 10 credits",
    execution: "hosted", availability: "live", privacyLevel: "ciphertext_only",
    provider: "ownerz", retention: "ciphertext_until_expiry", runMode: "panel", runLabel: "Open Secret Vault",
    params: [] as WebParam[],
  },
  {
    id: "project_memory", family: "private-brain", title: "Project Memory",
    description: "Account-private project boards for agents and people: tasks in kanban columns, decisions, docs, milestones, and an ask/answer question inbox, with search and backlog-compatible markdown export. Small writes free, reads and export free; larger writes 1 credit per started 10 KB. Plaintext in Ownerz storage scoped to your account and network, not end-to-end encrypted; never store secrets here, use Secret Vault.",
    taskKeywords: ["project", "memory", "kanban", "tasks", "backlog", "decisions", "docs", "milestones", "board", "agent memory"],
    baseCredits: 0, variableCredits: 1, variableUnit: "365-day storage lot over 256 KB", priceLabel: "256 KB free",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "until_deleted", runMode: "panel", runLabel: "Open Project Memory",
    params: [] as WebParam[],
  },
  {
    id: "trade_room", family: "payments", title: "Trade room",
    description: "Two-sided swap room on Starknet Sepolia (testnet pilot, no mainnet, no Ownerz credits): each side lists its signers and independent STRK/USDC portions, public escrow or private STRK20. Accept locks the exact terms hash; Confirm only opens after every signer on both sides locked, and signing happens in each wallet via a sign link. Accept/confirm settle nothing until the on-chain lock is verified and released. Chat is end-to-end PQC ML-KEM-768 in the browser, key in the room link fragment, ciphertext only on Ownerz.",
    taskKeywords: ["trade", "swap", "escrow", "counterparty", "lock", "sepolia", "strk20"],
    baseCredits: 0, variableCredits: 0, variableUnit: "room", priceLabel: "Free (~$0)",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "account_record", runMode: "panel", runLabel: "Open Trade room",
    params: [] as WebParam[],
  },
  {
    id: "private_channels", family: "communications", title: "Private channels",
    description: "Generate a private group-chat link only invited holders can enter, with wallet recovery so the creator reopens it on any browser after one wallet signature (chat key sealed client-side to the account ML-KEM-768 recovery key, ciphertext only on Ownerz, storage priced size x time and deleted with the channel; a browser-cached link is only an optional cache). Messages and files (up to 5 MB, encrypted chunks, filename included) are end-to-end PQC-first in the browser above TLS (ML-KEM-768 envelope + AES-256-GCM, key in the link fragment, never sent to Ownerz); the server relays ciphertext only until expiry. The creator enables encrypted files and in-chat payments (public, private STRK20, or both) at creation, default off and immutable afterwards. Hybrid X25519+ML-KEM explicit interop only, classical explicit labeled opt-in, legacy readable until expiry; bearer-link root of trust; Falcon signs, it does not encrypt. Reply threads keep side conversations tidy, payment cards show who paid (private STRK20 payers stay hidden), and the creator can set ephemeral messages that auto-delete after 5 minutes or 1 hour, immutable after creation. Meet voice/video is gated on Cloudflare Realtime SFU. Optional shielded token gate (creator chooses STRK or USDC and the threshold; read+write or public-read/cleared-write, periodic recheck): clearance mobilises exactly the threshold in the chosen token through that token's gate anonymizer on your selected network and returns it to a shielded note in the same transaction, plus the 2 STRK pool fee from shielded STRK; bearer proof (borrowed capital and sequential reuse satisfy it), threshold and timing public, no viewing key ever requested, live on Sepolia when the anonymizer is configured. Anonymous by default; a member may optionally prove a registered @username by signature (dual ML-DSA-44 names get the butterfly PQC-signed badge, no wallet shown).",
    taskKeywords: ["private", "channel", "chat", "group", "e2e", "encrypted", "meet", "message", "invite"],
    baseCredits: 3, variableCredits: 0, variableUnit: "channel", priceLabel: "from 3 credits",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "ciphertext_until_expiry", runMode: "panel", runLabel: "Create private channel",
    params: [
      { name: "name", type: "input", label: "Channel name", optional: true, placeholder: "Launch room" },
      { name: "max_members", type: "number", label: "Max members (2-50)", defaultValue: "10" , min: 2, max: 50, step: 1 },
      { name: "ttl", type: "select", label: "Channel lifetime", defaultValue: "86400", options: [
        { value: "3600", label: "1 hour · 3 credits" }, { value: "86400", label: "24 hours · 6 credits" },
        { value: "604800", label: "7 days · 22 credits" }],
        hint: "Includes wallet recovery: the chat key is sealed in this tab to your account recovery key (ciphertext only on Ownerz, size x time, deleted with the chat) so you reopen it with your wallet on any browser. The full #k= link invites guests; anyone with it can read and post." },
      { name: "allow_files", advanced: true, type: "select", label: "Encrypted files in chat", defaultValue: "false", options: [
        { value: "false", label: "Off (default)" }, { value: "true", label: "On" }],
        hint: "Chosen at creation and immutable afterwards; bound into the channel config hash." },
      { name: "allow_payments", advanced: true, type: "select", label: "Payments in chat", defaultValue: "false", options: [
        { value: "false", label: "Off (default)" }, { value: "true", label: "On" }],
        hint: "Chosen at creation and immutable afterwards; bound into the channel config hash." },
      { name: "message_ttl_seconds", advanced: true, type: "select", label: "Ephemeral messages", defaultValue: "0", options: [
        { value: "0", label: "Off (keep until channel expiry)" },
        { value: "300", label: "Auto-delete after 5 minutes" },
        { value: "3600", label: "Auto-delete after 1 hour" }],
        hint: "Chosen at creation and immutable afterwards. Reply threads are always available in the channel." },
      { name: "token_gate_mode", advanced: true, type: "select", label: "Shielded token gate", defaultValue: "off", options: [
        { value: "off", label: "Off (default)" },
        { value: "read_write", label: "Clearance to read + write" },
        { value: "public_read_write", label: "Link holders read, cleared write" }],
        hint: "Immutable. The creator chooses the gate token (STRK or USDC) and threshold below. Clearance mobilises exactly the threshold in shielded gate token through that token's gate anonymizer on your selected network and returns it to a shielded note in the same transaction, plus the 2 STRK pool fee shielded. Bearer proof: borrowed capital and sequential reuse satisfy it; threshold and timing are public; Ownerz never asks for a viewing key." },
      { name: "token_gate_token", advanced: true, type: "select", label: "Gate token", defaultValue: "STRK", showWhen: { param: "token_gate_mode", notEquals: "off" }, options: [
        { value: "STRK", label: "STRK (shielded)" },
        { value: "USDC", label: "USDC (shielded)" }],
        hint: "Immutable, chosen at creation with the threshold. The pool fee is always 2 shielded STRK on top." },
      { name: "token_gate_threshold", advanced: true, type: "number", label: "Threshold (shielded gate token)", defaultValue: DEFAULT_GATE_THRESHOLD, min: 0.000001, max: 10000000, step: 0.000001, showWhen: { param: "token_gate_mode", notEquals: "off" }, hint: "Sane default: 10 shielded tokens. Members mobilise exactly this amount (it returns in the same transaction) plus the pool fee. Raise it only if your members really hold that much shielded." },
      { name: "token_gate_recheck_seconds", advanced: true, type: "select", label: "Gate recheck", defaultValue: "86400", showWhen: { param: "token_gate_mode", notEquals: "off" }, options: [
        { value: "3600", label: "Every 1 hour" }, { value: "86400", label: "Every 24 hours" },
        { value: "604800", label: "Every 7 days" }],
        hint: "Periodic, never per message: each clearance is a paid pool transaction." },
    ] as WebParam[],
  },

  {
    id: "season_1", family: "community", title: "Season 1 points",
    description: "Earn points for using Ownerz on Starknet Sepolia testnet: discover free tools, share your work with a verifiable post or tracked link, bring referrals who really use tools, and join the community. Points are a loyalty and reputation record inside Ownerz. They are not a token, not an investment, cannot be bought, sold, or transferred, and do not promise any future token, airdrop, payment, conversion, or profit. Social + community points are capped at 1,500 of the 10,000 season total (30/day, 120/week), so real use matters most. Telegram missions are gated until the group and bot are configured.",
    taskKeywords: ["season", "points", "missions", "referral", "share", "community", "telegram", "loyalty"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "ownerz", retention: "account_record", runMode: "panel", runLabel: "Open Season 1",
    params: [
      { name: "action", type: "select", label: "What do you want to do?", defaultValue: "status", options: [
        { value: "status", label: "My points, missions, share link and referral code" },
        { value: "daily_share", label: "Submit a verified post (daily, 10 points)" },
        { value: "weekly_post", label: "Submit weekly post about a tool I used (25 points)" },
        { value: "claim_referral", label: "Claim a referral code someone gave me" },
        { value: "telegram_link", label: "Link Telegram (gated until the group opens)" },
        { value: "telegram_confirm", label: "Confirm my Telegram link" }] },
      { name: "proof_url", type: "url", label: "Public post URL *", placeholder: "https://x.com/you/status/123...",
        showWhen: { param: "action", equalsAny: ["daily_share", "weekly_post"] },
        hint: "Required. Paste the public link to your post. It must contain your Season 1 code or tracked link and #OwnerzSeason1." },
      { name: "referral_code", type: "input", label: "Referral code *", placeholder: "Paste the code from your friend",
        showWhen: { param: "action", equals: "claim_referral" },
        hint: "Required. Paste the code a friend gave you. Claimable within 30 days of creating your account." },
    ] as WebParam[],
  },
  {
    id: "privacy_bridge", family: "payments", title: "Privacy Bridge",
    description: "Move USDC between an EVM wallet and the STRK20 privacy pool over Circle CCTP V2, so EVM funds can become a shielded balance and later fund Ownerz credits privately, or exit back to EVM. Live on testnet (Base/Ethereum Sepolia <-> Starknet Sepolia) and mainnet (Base/Ethereum <-> Starknet mainnet, real USDC, low caps). Execution signs in your own EVM and Starknet wallets in this popup (burn, Circle attestation, claim, shield/unshield), Ownerz never asks for a private key or viewing key, and a recovery intent tracks the burn so a stalled transfer resumes without re-paying. Honest limit: the upstream anonymizer engine (pinned starkware-libs/privacy-bridge bridge-core 0.1.24, Apache-2.0) is gated on GitHub Packages/prover/paymaster access, so these wallet legs are publicly linked and only the pool note is private; STRK20 signatures remain classical, not PQC.",
    taskKeywords: ["privacy bridge", "cctp", "evm", "base", "usdc", "bridge", "strk20", "shield"],
    baseCredits: 0, variableCredits: 0, variableUnit: "plan", priceLabel: "Free",
    execution: "hosted", availability: "live", privacyLevel: "account",
    provider: "starkware-libs/privacy-bridge + Circle CCTP", retention: "intent until account deletion", runMode: "panel", runLabel: "Start bridge",
    params: [
      { name: "direction", type: "select", label: "Direction", defaultValue: "evm_to_pool", options: [
        { value: "evm_to_pool", label: "EVM USDC to STRK20 pool" },
        { value: "pool_to_evm", label: "STRK20 pool to EVM USDC" }] },
      { name: "evm_chain", type: "select", label: "Source EVM chain", labelByValue: { param: "direction", labels: { evm_to_pool: "Source EVM chain", pool_to_evm: "Destination EVM chain" } }, defaultValue: "base_sepolia", options: [
        { value: "base_sepolia", label: "Base Sepolia (testnet)" },
        { value: "ethereum_sepolia", label: "Ethereum Sepolia (testnet)" },
        { value: "base", label: "Base (mainnet, real USDC)" },
        { value: "ethereum", label: "Ethereum (mainnet, real USDC)" }],
        hint: "Match the EVM chain to your selected Starknet network: Sepolia chains for testnet, Base/Ethereum for mainnet (real USDC, low caps)." },
      { name: "amount_usd", type: "number", label: "Amount to shield (USD, 1 to 1000)", labelByValue: { param: "direction", labels: { evm_to_pool: "Amount to shield (USD, 1 to 1000)", pool_to_evm: "Amount to unshield (USD, 1 to 1000)" } }, defaultValue: "25", min: 1, max: 1000, step: 0.01 },
      { name: "evm_address", type: "input", label: "Destination EVM address", optional: true,
        showWhen: { param: "direction", equals: "pool_to_evm" },
        placeholder: "0x... (leave empty to use the connected EVM wallet)",
        hint: "Where the unshielded USDC lands on the destination EVM chain." },
      { name: "resume_intent_id", type: "input", label: "Resume intent ID", optional: true,
        placeholder: "pb_... (leave empty to start a new transfer)",
        hint: "Resume a stalled transfer from its recorded burn. Recovery verifies the burn and never re-pays." },
    ] as WebParam[],
  },
];

// Individual Media Studio tools: focused presets on the shared local
// engine. Titles and hints mirror the Media Studio tool-focus presets,
// so the catalog card, the SEO landing, and the workspace agree.
const MEDIA_TOOLS = [
  ["image_filter", "Image Filters", "Open or capture a photo, pick a filter preset or move the sliders, then export the photo. Free and local in Media Studio; nothing uploads.", ["image", "filter", "photo", "effects"]],
  ["image_crop", "Crop Image", "Open a photo, set the center crop percent (and rotate or flip if needed), then export the photo. Free and local in Media Studio; nothing uploads.", ["crop", "image", "photo", "rotate"]],
  ["image_resize_compress", "Resize and Compress Image", "Open a photo, set resize width and quality percent, then export the photo. Free and local in Media Studio; nothing uploads.", ["resize", "compress", "image", "photo"]],
  ["image_convert", "Convert Image Format", "Open a photo, choose the export format (PNG, JPEG, or WebP), then export the photo. Free and local in Media Studio; nothing uploads.", ["convert", "image", "png", "jpg", "webp"]],
  ["image_watermark", "Watermark Image", "Open a photo, type the watermark text, then export the photo. Free and local in Media Studio; nothing uploads.", ["watermark", "image", "photo", "text"]],
  ["image_blur_region", "Blur Image Region", "Open a photo and set the blur region X, Y, width, and height in percent. Manual region only; no face detection. Free and local in Media Studio; nothing uploads.", ["blur", "image", "photo", "region", "privacy"]],
  ["audio_effects", "Audio Effects", "Open audio, adjust gain, fades, reverse, normalize, or speed, then export audio as WAV. Free and local in Media Studio; nothing uploads.", ["audio", "effects", "fade", "reverse", "speed"]],
  ["audio_trim", "Trim Audio", "Open audio, set trim start and end seconds, then export audio as WAV. Free and local in Media Studio; nothing uploads.", ["trim", "audio", "cut", "wav"]],
  ["audio_normalize", "Normalize Audio", "Open audio with normalize on, adjust gain or fades if needed, then export audio as WAV. Free and local in Media Studio; nothing uploads.", ["normalize", "audio", "volume", "loudness"]],
  ["audio_convert_wav", "Convert Audio to WAV", "Open MP3, OGG, FLAC, or WAV audio, then export audio as WAV. Free and local in Media Studio; nothing uploads.", ["convert", "audio", "wav", "mp3"]],
  ["video_trim", "Trim Video", "Open a video, set trim start and end seconds, then export video as WebM. Free and local in Media Studio; nothing uploads.", ["trim", "video", "cut", "webm"]],
  ["video_mute", "Mute Video", "Open a video with volume set to 0 and export video as WebM for a muted copy. Free and local in Media Studio; nothing uploads.", ["mute", "video", "silent", "webm"]],
  ["video_speed", "Change Video Speed", "Open a video, choose the speed, then export video as WebM. Free and local in Media Studio; nothing uploads.", ["speed", "video", "slow", "fast", "webm"]],
  ["video_poster", "Extract Video Poster Frame", "Open a video, seek to the frame you want, then extract the poster frame. Free and local in Media Studio; nothing uploads.", ["poster", "frame", "video", "thumbnail"]],
  ["video_extract_audio", "Extract Audio from Video", "Open a video, then extract its audio as WAV. Free and local in Media Studio; nothing uploads.", ["extract", "audio", "video", "wav"]],
  ["video_resize_compress", "Resize and Compress Video", "Open a video, set resize width and bitrate, then export video as WebM in real time. Free and local in Media Studio; nothing uploads.", ["resize", "compress", "video", "webm"]],
].map(([id, title, description, taskKeywords]) => ({
  id: id as string, family: "media", title: title as string,
  description: description as string, taskKeywords: taskKeywords as string[],
  baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
  execution: "local", availability: "live", privacyLevel: "local",
  provider: "your-browser", retention: "none", runMode: "panel",
  runLabel: "Open in Media Studio", params: [] as WebParam[],
}));

// Everyday tools that are not hosted MCP tools still get catalog cards:
// local tools run free in the browser, stored objects are quoted by
// size x retention, and gated tools say so instead of faking a result.
// Hosted everyday tools already arrive through TOOLS, so they are not
// repeated here. The focused page at /everyday/<id> owns the inputs.
const EVERYDAY_WEB_TOOLS = EVERYDAY_TOOLS
  .filter((tool) => tool.kind !== "hosted")
  .map((tool) => {
    const stored = tool.kind === "stored";
    const gated = tool.kind === "gated";
    return {
      id: tool.id, family: tool.family, title: tool.title,
      description: tool.description, taskKeywords: tool.keywords,
      baseCredits: stored ? 2 : 0, variableCredits: stored ? 1 : 0,
      variableUnit: stored ? "16 KB / day stored" : "call",
      priceLabel: gated ? "Gated" : stored ? "from 3 credits" : "Free (~$0)",
      execution: stored ? "hosted" : "local",
      availability: gated ? "gated" : "live",
      privacyLevel: stored ? "account" : "local",
      provider: stored ? "ownerz" : "your-browser",
      retention: stored ? "until_expiry" : "none",
      runMode: stored || gated ? "panel" : "local",
      runLabel: gated ? "See status" : stored ? "Quote, then create" : "Run locally",
      params: [] as WebParam[],
    };
  });

// Expiry Center is an account surface in the same catalog: viewing is
// free, and each extension is quoted exactly before any charge.
const EXPIRY_CENTER_TOOL = {
  id: "expiry_center", family: "account", title: "Expiry Center",
  description: "Soonest-first deadlines for your account on the selected network: listings, channels, vault items, memories, links, keys, and grants. Metadata only. Extend in place where it is safe, with the exact credit quote before any charge; purchased credits do not expire.",
  taskKeywords: ["expiry", "expire", "deadline", "extend", "renew", "retention"],
  baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free (~$0)",
  execution: "hosted", availability: "live", privacyLevel: "account",
  provider: "ownerz", retention: "account_record", runMode: "panel",
  runLabel: "Open Expiry Center", params: [] as WebParam[],
};

// Season 1 is the Ownerz launch program, not a catalog tool. Its panel
// metadata is reused only by the dedicated /season-1 subroute.
export function seasonProgramEntry() {
  const tool = ACCOUNT_TOOLS.find((item) => item.id === "season_1")!;
  const cost = toolCostClassification(tool.id);
  return { ...tool, trulyFree: true, marginal_cost: cost.marginal_cost, networks: [...cost.networks],
    mainnet_only_modes: cost.mainnet_only_modes ?? null,
    cost_note: cost.cost_note ?? null, network_badge: toolNetworkBadge(tool.id) };
}

export function webCatalog() {
  const catalog = TOOLS.map((tool) => {
    const isPalette = tool.id === "extract_palette";
    const isLocalWeb = isPalette || tool.id === "image_resize" || tool.id === "qr_generate";
    const isPrivateBrain = tool.family === "private-brain";
    return {
      id: tool.id, family: tool.family, title: tool.title, description: tool.description,
      taskKeywords: tool.taskKeywords, baseCredits: tool.baseCredits,
      variableCredits: tool.variableCredits, variableUnit: tool.variableUnit,
      priceLabel: tool.id === "image_resize" ? "Free (~$0) in web app" : tool.priceLabel,
      // In the web app the palette runs locally for any image format.
      execution: isLocalWeb ? "local" : (tool.execution ?? "hosted"),
      availability: tool.availability ?? "live",
      privacyLevel: isLocalWeb ? "local" : tool.privacyLevel,
      provider: isLocalWeb ? "your-browser" : tool.provider,
      retention: isLocalWeb ? "none" : tool.retention,
      marginal_cost: tool.marginal_cost, networks: tool.networks,
      mainnet_only_modes: tool.mainnet_only_modes ?? null,
      cost_note: tool.cost_note ?? null,
      network_badge: toolNetworkBadge(tool.id),
      runMode: tool.id === "private_agent" ? "chat" : tool.id === "proton_translate" ? "panel" : isPrivateBrain ? "local-agent" : tool.id === "get_balance" ? "account" : isLocalWeb ? "local" : "hosted",
      trulyFree: isTrulyFreeUsable({ id: tool.id, baseCredits: tool.id === "image_resize" ? 0 : tool.baseCredits, variableCredits: tool.id === "image_resize" ? 0 : tool.variableCredits, networks: tool.networks, execution: isLocalWeb ? "local" : tool.execution, availability: tool.availability ?? "live" }),
      runLabel: tool.id === "private_agent" ? "Open chat" : tool.id === "proton_translate" ? "Translate" : isPrivateBrain ? "How to run" : tool.id === "get_balance" ? "Check balance" : isLocalWeb ? "Run locally" : "Run tool",
      params: WEB_PARAMS[tool.id] ?? Object.entries(tool.input).map(([name, hint]) => ({
        name, type: "input" as const, label: name.replaceAll("_", " "), hint, optional: true,
      })),
    };
  });
  // Web-only, media, everyday, expiry, and account tools sit in the same
  // grid as the hosted catalog. A hosted tool is never repeated: the
  // registry entry wins if an id ever appears in both lists.
  const catalogIds = new Set(catalog.map((tool) => tool.id));
  const extras = [...WEB_ONLY_TOOLS, ...MEDIA_TOOLS, ...EVERYDAY_WEB_TOOLS,
    EXPIRY_CENTER_TOOL,
    ...ACCOUNT_TOOLS.filter((tool) => tool.id !== "season_1")]
    .filter((tool) => !catalogIds.has(tool.id))
    .map((tool) => {
      const cost = toolCostClassification(tool.id);
      return { ...tool, trulyFree: isTrulyFreeUsable({ id: tool.id, baseCredits: tool.baseCredits, variableCredits: tool.variableCredits, networks: [...cost.networks], execution: tool.execution, runMode: tool.runMode, availability: tool.availability }), marginal_cost: cost.marginal_cost, networks: [...cost.networks],
        mainnet_only_modes: cost.mainnet_only_modes ?? null,
        cost_note: cost.cost_note ?? null, network_badge: toolNetworkBadge(tool.id) };
    });
  return [...catalog, ...extras];
}