// Web catalog metadata for /app: per-tool parameters plus web-only local
// tools, merged with the MCP catalog manifests so the grid and workspace
// are driven by one metadata source.

import { TOOLS } from "./tools/registry";

export type WebParam = {
  name: string;
  type: "file" | "text" | "input" | "url" | "number" | "code" | "select" | "devices";
  label: string;
  accept?: string;
  placeholder?: string;
  optional?: boolean;
  defaultValue?: string;
  options?: { value: string; label: string }[];
  hint?: string;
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
    { name: "sentences", type: "number", label: "Sentences (1-12)", optional: true, defaultValue: "5" },
  ],
  extract_palette: [
    { name: "file", type: "file", label: "Image", accept: "image/*", hint: "Any image format; extracted locally in this tab. Agents get PNG palette extraction over MCP." },
    { name: "colors", type: "number", label: "Colors (2-12)", optional: true, defaultValue: "6" },
  ],
  remove_background: [{ name: "file", type: "file", label: "Image", accept: "image/*", hint: "JPEG, PNG, or WebP, maximum 5 MB. Gated until the segmentation provider is enabled; running it charges nothing." }],
  clean_metadata: [
    { name: "file", type: "file", label: "JPEG / PNG / text file", accept: "image/jpeg,image/png,.jpg,.jpeg,.png,.txt,.md", optional: true },
    { name: "text", type: "text", label: "Or paste text", optional: true, placeholder: "Frontmatter is stripped from pasted text" },
  ],
  secret_scan: [{ name: "text", type: "text", label: "Text", placeholder: "Paste text or config to scan. Secret values are never echoed." }],
  detect_pii: [{ name: "text", type: "text", label: "Text", placeholder: "Paste text to check for personal data. Values are never returned." }],
  json_validate_repair: [{ name: "text", type: "text", label: "JSON", placeholder: "{ 'almost': 'json', }" }],
  verify_receipt: [{ name: "text", type: "text", label: "Receipt JSON", placeholder: "Paste a signed Ownerz receipt" }],
  get_balance: [],
};

// Web-only local tools: same manifest shape, executed in the browser tab.
const WEB_ONLY_TOOLS = [
  {
    id: "responsive_preview", family: "media", title: "Responsive preview",
    description: "See a website side by side at real phone, tablet, laptop, and desktop widths. Frames load directly in your browser; Ownerz does not proxy the site.",
    taskKeywords: ["responsive", "preview", "mobile", "viewport", "screen", "website", "design"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free ($0)",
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
    id: "mp4_to_mp3", family: "media", title: "MP4 to MP3",
    description: "Extract MP3 audio from a video locally in this tab; the converter loads on demand (about 31 MB). Your video never uploads; only the converter code downloads.",
    taskKeywords: ["mp4", "mp3", "audio", "video", "convert", "extract"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free ($0)",
    execution: "local", availability: "live", privacyLevel: "local",
    provider: "your-browser", retention: "none", runMode: "local", runLabel: "Run locally",
    params: [{ name: "file", type: "file", label: "Video file", accept: "video/mp4,.mp4,.mov,.webm" }] as WebParam[],
  },
  {
    id: "local_node", family: "documents", title: "Ownerz Node",
    description: "Run your own Node-style JavaScript locally in this tab with Ownerz Node, loaded on demand. Experimental. Only run code you wrote or trust: it executes on this page.",
    taskKeywords: ["node", "javascript", "code", "run", "npm", "script"],
    baseCredits: 0, variableCredits: 0, variableUnit: "call", priceLabel: "Free ($0)",
    execution: "local", availability: "live", privacyLevel: "local",
    provider: "your-browser", retention: "none", runMode: "local", runLabel: "Run locally",
    params: [{ name: "code", type: "code", label: "Your code", defaultValue: "const fs = require('fs');\nfs.writeFileSync('/hello.txt', 'Hello from Ownerz Node. Nothing uploaded.');\nconsole.log(fs.readFileSync('/hello.txt', 'utf8'));\nmodule.exports = { ok: true };" }] as WebParam[],
  },
];

export function webCatalog() {
  const catalog = TOOLS.map((tool) => {
    const isPalette = tool.id === "extract_palette";
    const isPrivateBrain = tool.family === "private-brain";
    return {
      id: tool.id, family: tool.family, title: tool.title, description: tool.description,
      taskKeywords: tool.taskKeywords, baseCredits: tool.baseCredits,
      variableCredits: tool.variableCredits, variableUnit: tool.variableUnit,
      priceLabel: tool.priceLabel,
      // In the web app the palette runs locally for any image format.
      execution: isPalette ? "local" : (tool.execution ?? "hosted"),
      availability: tool.availability ?? "live",
      privacyLevel: isPalette ? "local" : tool.privacyLevel,
      provider: isPalette ? "your-browser" : tool.provider,
      retention: isPalette ? "none" : tool.retention,
      runMode: isPrivateBrain ? "local-agent" : tool.id === "get_balance" ? "account" : isPalette ? "local" : "hosted",
      runLabel: isPrivateBrain ? "How to run" : tool.id === "get_balance" ? "Check balance" : isPalette ? "Run locally" : "Run tool",
      params: WEB_PARAMS[tool.id] ?? Object.entries(tool.input).map(([name, hint]) => ({
        name, type: "input" as const, label: name.replaceAll("_", " "), hint, optional: true,
      })),
    };
  });
  // Web-only local tools sit in the same grid, in family order with the rest.
  return [...catalog, ...WEB_ONLY_TOOLS];
}

