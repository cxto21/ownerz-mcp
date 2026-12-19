import { fromBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

const MAX_IMAGE_BYTES = 5_000_000;
const DAILY_CAP = 100;

// OCR needs a vision model; never faked. Workers AI image-to-text runs on
// Cloudflare (same provider as the Worker), declared as processor. Gated
// until the AI binding + OCR_ENABLED are deployed, with a daily cap
// protecting the account neuron quota. See docs/media-tools.md.
export const ocrImageTool: ToolModule = {
  manifest: {
    id: "ocr_image", family: "media", title: "OCR image to text",
    description: "Extract text from an image or screenshot with a Workers AI vision model. The image is processed in plaintext by Cloudflare; this is not end-to-end encrypted.",
    taskKeywords: ["ocr", "image", "text", "extract", "screenshot", "scan", "read"],
    baseCredits: 10, variableUnit: "image", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-workers-ai",
    input: { image_base64: "Base64 JPEG/PNG/WebP, maximum 5 MB decoded" },
    output: { text: "Extracted text" },
  },
  async run(input, env) {
    if (!env?.AI || env.OCR_ENABLED !== "true") {
      throw new OwnerzError("provider_not_enabled", "ocr_image is gated: the Workers AI provider is not enabled yet. No credits were charged.", 503);
    }
    const base64 = String(input.image_base64 ?? "").replace(/\s/g, "");
    if (!base64) throw new OwnerzError("invalid_input", "image_base64 is required");
    let bytes: Uint8Array;
    try { bytes = fromBase64(base64); } catch { throw new OwnerzError("invalid_input", "image_base64 is not valid base64"); }
    if (bytes.length > MAX_IMAGE_BYTES) throw new OwnerzError("input_too_large", "image exceeds 5 MB", 413);
    const day = new Date().toISOString().slice(0, 10);
    const capKey = `ocr_image:${day}`;
    const used = Number((await env.KV.get(capKey)) ?? "0") || 0;
    if (used >= DAILY_CAP) {
      throw new OwnerzError("daily_cap_reached", "ocr_image daily cap reached; try again tomorrow. No credits were charged.", 429);
    }
    await env.KV.put(capKey, String(used + 1), { expirationTtl: 172_800 });
    const model = env.OCR_MODEL || "@cf/meta/llama-3.2-11b-vision-instruct";
    const mime = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0xff ? "image/jpeg" : "image/webp";
    const { toBase64 } = await import("../crypto");
    const result = await env.AI.run(model, {
      messages: [{ role: "user", content: "Perform OCR on this image. Return only the raw text visible in the image, preserving line breaks. Do not add markdown, explanations, or descriptions. If there is no text, return exactly: No text detected" }],
      image: `data:${mime};base64,${toBase64(bytes)}`,
      max_tokens: 2048,
    }) as { response?: string; result?: { response?: string } };
    const text = String(result.response ?? result.result?.response ?? "").trim();
    if (!text) throw new OwnerzError("provider_failed", "Workers AI returned no text; credits refunded", 502);
    return { text, model };
  },
};
