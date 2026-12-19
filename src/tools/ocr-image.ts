import { fromBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS, validatedImage } from "../tokenomics";

const MAX_IMAGE_BYTES = 5_000_000;

// OCR needs a vision model; never faked. Workers AI image-to-text runs on
// Cloudflare (same provider as the Worker), declared as processor. Gated
// until the AI binding + OCR_ENABLED are deployed, with a daily cap
// protecting the account neuron quota. See docs/media-tools.md.
export const ocrImageTool: ToolModule = {
  manifest: {
    id: "ocr_image", family: "media", title: "OCR image to text",
    description: "Extract text from an image or screenshot with a Workers AI vision model. The image is processed in plaintext by Cloudflare; this is not end-to-end encrypted.",
    taskKeywords: ["ocr", "image", "text", "extract", "screenshot", "scan", "read"],
    baseCredits: 10, variableUnit: "megapixel over 4 MP", variableCredits: 2,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-workers-ai",
    input: { image_base64: "Base64 JPEG/PNG/WebP, maximum 5 MB decoded, 4096px per side / 16 MP" },
    output: { text: "Extracted text" },
  },
  async run(input, env) {
    if (!env?.AI || env.OCR_ENABLED !== "true") {
      throw new OwnerzError("provider_not_enabled", "ocr_image is gated: the Workers AI provider is not enabled yet. No credits were charged.", 503);
    }
    const { bytes } = validatedImage(input);
    const model = env.OCR_MODEL || "@cf/meta/llama-3.2-11b-vision-instruct";
    const mime = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0xff ? "image/jpeg" : "image/webp";
    const { toBase64 } = await import("../crypto");
    const result = await env.AI.run(model, {
      messages: [{ role: "user", content: "Perform OCR on this image. Return only the raw text visible in the image, preserving line breaks. Do not add markdown, explanations, or descriptions. If there is no text, return exactly: No text detected" }],
      image: `data:${mime};base64,${toBase64(bytes)}`,
      max_tokens: LIMITS.ocrMaxTokens,
    }) as { response?: string; result?: { response?: string } };
    const text = String(result.response ?? result.result?.response ?? "").trim();
    if (!text) throw new OwnerzError("provider_failed", "Workers AI returned no text; credits refunded", 502);
    return { text: text.slice(0, 100_000), model };
  },
};
