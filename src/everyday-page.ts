import { everydayTool, EVERYDAY_TOOLS } from "./everyday-definitions";
import { pageShell } from "./payment-links";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const OPTIONS: Record<string, [string, string, string][]> = {
  pdf_split: [["range", "Pages (for example 1-3,5)", "1-1"]],
  pdf_compress: [["mode", "Mode: optimize or raster", "optimize"], ["quality", "Raster JPEG quality 0.3-0.95", "0.72"], ["scale", "Raster scale 0.5-2", "1.2"]],
  pdf_rotate_pages: [["degrees", "Degrees: 90, 180 or 270", "90"], ["range", "Pages (blank = all)", ""]],
  pdf_organize_pages: [["order", "Keep pages in this order", "1"]],
  pdf_to_images: [["format", "Format: png or jpeg", "png"], ["scale", "Scale 0.5-3", "2"]],
  pdf_sign_fill: [["signature", "Typed signature", ""], ["fields", "Form fields, one name=value per line", ""]],
  pdf_password_protect: [["password", "New PDF password", ""]],
  image_batch_convert: [["format", "Format: png, jpeg or webp", "jpeg"], ["quality", "Quality 0.3-1", "0.9"]],
  image_compress_target: [["targetKb", "Target KB", "200"], ["format", "Format: jpeg or webp", "jpeg"]],
  image_social_crop: [["preset", "Preset: square, portrait, story, landscape, og", "square"]],
  video_to_gif: [["start", "Start seconds", "0"], ["duration", "Duration seconds (max 15)", "5"], ["fps", "FPS 5-15", "10"], ["width", "Width px (max 640)", "480"]],
  video_rotate_crop: [["degrees", "Rotate degrees: 0, 90, 180, 270", "90"], ["crop", "Center crop percent 50-100", "100"]],
  video_vertical_resize: [["preset", "Preset: story, square, portrait, landscape", "story"], ["mode", "Mode: crop or blur", "blur"]],
  captions_editor: [["shift", "Shift seconds (can be negative)", "0"], ["format", "Output: srt or vtt", "vtt"]],
  captions_burn: [["captions", "Paste SRT or VTT captions", ""]],
  audio_silence_remover: [["threshold", "Silence threshold dB (-60 to -20)", "-45"], ["minSilence", "Minimum silence seconds", "0.7"]],
  audio_noise_remover: [["strength", "Strength 0-1", "0.6"]],
  audio_join: [["crossfade", "Crossfade seconds 0-3", "0"]],
  ringtone_maker: [["start", "Start seconds", "0"], ["duration", "Duration seconds (max 40)", "30"]],
  password_generator: [["length", "Length 8-128", "20"], ["symbols", "Include symbols: yes or no", "yes"]],
  passphrase_generator: [["words", "Words 3-12", "5"], ["separator", "Separator", "-"]],
  zip_create_extract: [["mode", "Mode: create or extract", "create"]],
  file_checksum: [["expected", "Expected SHA-256 or SHA-512 (optional)", ""]],
  cv_builder: [["name", "Full name", ""], ["headline", "Headline", ""], ["contact", "Contact line", ""], ["summary", "Summary", ""], ["experience", "Experience, one role per line", ""], ["skills", "Skills, comma separated", ""]],
  quote_generator: [["from", "From", ""], ["to", "To", ""], ["items", "Items, one per line: description | qty | unit price", ""], ["tax", "Tax percent", "0"], ["notes", "Notes", ""]],
  receipt_generator: [["from", "From", ""], ["to", "Received from", ""], ["items", "Items, one per line: description | qty | unit price", ""], ["tax", "Tax percent", "0"], ["notes", "Notes", ""]],
  contract_generator: [["partyA", "Party A", ""], ["partyB", "Party B", ""], ["terms", "Terms, one clause per line", ""], ["date", "Date", ""]],
  short_link: [["url", "Destination URL", ""], ["slug", "Custom slug (optional)", ""], ["days", "Days: 1, 7, 30 or 90", "30"]],
  bio_page: [["name", "Name", ""], ["headline", "Headline", ""], ["links", "Links, one per line: Label | https://...", ""], ["slug", "Custom slug (optional)", ""], ["days", "Days: 1, 7, 30 or 90", "30"]],
  poll_maker: [["question", "Question", ""], ["options", "Options, one per line", ""], ["slug", "Custom slug (optional)", ""], ["days", "Days: 1, 7, 30 or 90", "30"]],
  form_builder: [["title", "Form title", ""], ["fields", "Fields, one per line: Label | text/email/textarea/number | required", ""], ["slug", "Custom slug (optional)", ""], ["days", "Days: 1, 7, 30 or 90", "30"]],
  booking_page: [["title", "Title", ""], ["description", "Description", ""], ["slots", "Slots, one per line", ""], ["slug", "Custom slug (optional)", ""], ["days", "Days: 1, 7, 30 or 90", "30"]],
  currency_converter: [["amount", "Amount", "100"], ["from", "From currency", "USD"], ["to", "To currency", "EUR"]],
  unit_converter: [["amount", "Amount", "1"], ["from", "From unit", "km"], ["to", "To unit", "mi"]],
  timezone_converter: [["datetime", "ISO date-time", "2026-12-24T12:00:00Z"], ["from", "From timezone", "UTC"], ["to", "To timezone", "America/Buenos_Aires"]],
  word_counter: [["text", "Text", ""]],
  text_cleaner: [["text", "Text", ""], ["mode", "Mode: clean, dedupe-lines, sort-lines, uppercase, lowercase, title, slug, strip-html", "clean"]],
  seo_meta_preview: [["url", "Public URL", "https://example.com"]],
  broken_link_checker: [["url", "Public URL", "https://example.com"], ["limit", "Max links", "25"]],
  email_auth_check: [["domain", "Domain", "example.com"], ["selector", "DKIM selector", "default"]],
  email_header_analyzer: [["headers", "Raw email headers", ""]],
  wallet_history_csv: [["address", "Starknet address", ""], ["network", "Network: sepolia or mainnet", "sepolia"], ["blocks", "Recent blocks", "10000"], ["limit", "Max rows", "100"]],
  token_market_brief: [["token", "Token symbol or market id", "STRK"]],
  address_risk_check: [["address", "Starknet address", ""], ["network", "Network: sepolia or mainnet", "sepolia"]],
  signature_verify: [["message", "Message", ""], ["public_key", "Ed25519 public key (hex/base64)", ""], ["signature", "Ed25519 signature (hex/base64)", ""]],
  tax_history_export: [["address", "Starknet address", ""], ["network", "Network: sepolia or mainnet", "sepolia"], ["blocks", "Recent blocks", "10000"], ["limit", "Max rows", "100"]],
  text_to_speech: [["text", "Text to read", ""], ["rate", "Rate 0.5-2", "1"]],
  teleprompter: [["text", "Script", ""], ["speed", "Speed 1-10", "4"], ["size", "Font size px", "48"], ["mirror", "Mirror: yes or no", "no"]],
};

export function everydayToolPage(toolId: string): string {
  const tool = everydayTool(toolId) ?? EVERYDAY_TOOLS[0];
  const badge = tool.kind === "local" ? "LOCAL · FREE · NO SIGNUP"
    : tool.kind === "hosted" ? "HOSTED · FREE · ACCOUNT"
    : tool.kind === "stored" ? "STORED · QUOTED BY SIZE x RETENTION"
    : "GATED · NOT FAKE";
  const options = (OPTIONS[tool.id] ?? []).map(([key, label, value]) => {
    const long = ["fields", "links", "options", "slots", "items", "terms", "experience", "summary", "headers", "text", "captions"].includes(key);
    return long
      ? `<label>${esc(label)}<textarea data-opt="${esc(key)}" rows="5">${esc(value)}</textarea></label>`
      : `<label>${esc(label)}<input data-opt="${esc(key)}" value="${esc(value)}" ${key === "password" ? 'type="password" autocomplete="new-password"' : ""}></label>`;
  }).join("");
  const fileInput = tool.accept || ["zip_create_extract", "file_checksum", "file_compare"].includes(tool.id)
    ? `<label>File${tool.multiple ? "s" : ""}<input id="files" type="file" ${tool.accept ? `accept="${esc(tool.accept)}"` : ""} ${tool.multiple ? "multiple" : ""}></label>
       <p class="small" id="fileInfo">Real file type is checked from bytes, not the name.</p>`
    : "";
  const body = `<main class="card everyday">
    <p class="eyebrow">// ${esc(badge)}</p>
    <h1>${esc(tool.title)}</h1>
    <p>${esc(tool.description)}</p>
    ${tool.kind === "gated" ? `<p class="status">This tool is gated honestly. No fake result will be produced.</p>
      <p><a href="/app?filter=free#catalog">Browse live free tools</a></p>` : `
    ${fileInput}
    <div class="grid">${options}</div>
    ${tool.id === "pdf_sign_fill" ? `<label>Draw signature (optional)<canvas id="sigCanvas" width="640" height="180" style="width:100%;background:#fff;border:1px solid #334"></canvas></label>
      <button type="button" class="secondary" id="sigClear">Clear drawing</button>` : ""}
    ${tool.id === "screen_recorder" ? `<label><input type="checkbox" id="mic"> Include microphone</label>` : ""}
    <div class="row">
      <button type="button" id="run">${tool.kind === "stored" ? "Quote, then create" : "Run"}</button>
      ${tool.id === "text_to_speech" ? `<button type="button" class="secondary" id="stopSpeech">Stop</button>` : ""}
      ${tool.id === "screen_recorder" ? `<button type="button" class="secondary" id="stopScreen" disabled>Stop recording</button>` : ""}
      ${tool.id === "teleprompter" ? `<button type="button" class="secondary" id="stopPrompt">Stop</button>` : ""}
    </div>
    <p class="status" id="status" role="status">Ready.</p>
    <div id="downloads" class="row"></div>
    <pre id="output" style="white-space:pre-wrap;word-break:break-word;max-height:520px;overflow:auto"></pre>
    <div id="prompt" hidden style="position:fixed;inset:0;background:#000;color:#fff;z-index:9999;overflow:hidden;padding:8vh 6vw">
      <div id="promptText" style="line-height:1.45;white-space:pre-wrap"></div>
    </div>
    <video id="preview" controls playsinline style="max-width:100%;display:none"></video>
    `}
    <p class="small"><a href="/app#catalog">All tools</a> · <a href="/expiring">Expiry Center</a> · <a href="/media-studio">My edits</a></p>
  </main>
  <style>
    .everyday .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
    .everyday label{display:block;text-align:left}
    .everyday input,.everyday textarea,.everyday select{width:100%;box-sizing:border-box}
    .everyday-links{display:grid;gap:10px;margin-top:16px}
    @media(max-width:640px){.everyday .grid{grid-template-columns:1fr}}
  </style>
  <script>window.__EVERYDAY_TOOL__=${JSON.stringify(tool.id)};</script>
  <script src="/assets/everyday.js?v=0.32.97"></script>`;
  return pageShell(tool.title, "/app", body);
}
