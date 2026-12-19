import { toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS, validatedImage } from "../tokenomics";

// OCR needs a vision model; never faked. Workers AI image-to-text runs on
// Cloudflare (same provider as the Worker), declared as processor. Gated
// until the AI binding + OCR_ENABLED are deployed, with a daily cap
// protecting the account neuron quota. See docs/media-tools.md.
//
// Quality: the first prompt demands an exhaustive top-to-bottom
// transcription (light text on dark/gradient backgrounds was being
// skipped). If the result still looks suspiciously short (zero or one
// line), a second pass runs on a contrast/sharpen-enhanced copy via the
// Images binding when available, and the two results are merged line by
// line. Worst case is two model calls, still far below the 10-credit
// price at Workers AI neuron rates.
const PROMPT =
  "You are an OCR engine. Transcribe ALL text visible in this image, verbatim, line by line, in reading order from top to bottom and left to right. " +
  "Include every line: headlines, subheadings, small print, captions, labels, and light or low-contrast text on dark, colored, or gradient backgrounds. " +
  "Scan the whole image region by region before answering; do not stop after the most prominent line. " +
  "Preserve line breaks, capitalization, and punctuation exactly. " +
  "Return only the transcribed text: no markdown, no explanations, no descriptions of the image. " +
  "If there is truly no text anywhere, return exactly: No text detected";

const RETRY_PROMPT =
  "You are an OCR engine doing a second, exhaustive pass. A previous pass may have missed lines. " +
  "Transcribe ALL text visible in this image, verbatim, line by line, top to bottom. " +
  "Pay special attention to light-colored text (white, pale, yellow) on dark or gradient backgrounds, text near the edges, and text overlapping shapes or graphics. " +
  "Every separate line of text must appear on its own line in your answer. " +
  "Return only the transcribed text: no markdown, no explanations. " +
  "If there is truly no text anywhere, return exactly: No text detected";

// The vision model sometimes wraps the transcription in markdown
// ("**Transcribed Text:**", bullet lists, a trailing "**Note:** ..."
// commentary) despite the prompt. Strip that wrapper deterministically.
export function cleanOcrText(text: string): string {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^\*{0,2}(transcribed text|transcription|ocr( result| output)?|text)\*{0,2}:?\*{0,2}$/i.test(line)) continue;
    if (/^\*{0,2}note\*{0,2}:/i.test(line)) break;
    out.push(line.replace(/^[-*•]\s+/, ""));
  }
  return out.join("\n");
}

function linesOf(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

// Merge two OCR passes: keep the richer result first, then append any
// lines only the other pass found (case-insensitive dedupe).
export function mergeOcrPasses(first: string, second: string): string {
  const a = linesOf(first);
  const b = linesOf(second);
  const [primary, extra] = b.length > a.length ? [b, a] : [a, b];
  const seen = new Set(primary.map((line) => line.toLowerCase()));
  const merged = [...primary];
  for (const line of extra) {
    if (!seen.has(line.toLowerCase())) {
      seen.add(line.toLowerCase());
      merged.push(line);
    }
  }
  return merged.join("\n");
}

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

    const ai = env.AI;
    const callModel = async (imageBytes: Uint8Array, imageMime: string, prompt: string): Promise<string> => {
      const result = await ai.run(model, {
        messages: [{ role: "user", content: prompt }],
        image: `data:${imageMime};base64,${toBase64(imageBytes)}`,
        max_tokens: LIMITS.ocrMaxTokens,
        temperature: 0,
      }) as { response?: string; result?: { response?: string } };
      return cleanOcrText(String(result.response ?? result.result?.response ?? "").trim());
    };

    let text = await callModel(bytes, mime, PROMPT);

    // Suspiciously short result: likely missed lines. Retry once on an
    // enhanced copy (contrast + sharpen, upscaled when smaller than
    // 1600px wide) and merge. Enhancement is best-effort: any failure
    // falls back to the original bytes.
    if (linesOf(text).length <= 1) {
      let retryBytes = bytes;
      let retryMime = mime;
      if (env.IMAGES) {
        try {
          const enhanced = await env.IMAGES
            .input(new Blob([bytes.buffer as ArrayBuffer]).stream())
            .transform({ width: 1600, fit: "contain", contrast: 1.25, sharpen: 1.5, saturation: 0.6 })
            .output({ format: "image/png" });
          const out = new Uint8Array(await enhanced.response().arrayBuffer());
          if (out.length > 0 && out.length <= 8_000_000) {
            retryBytes = out;
            retryMime = "image/png";
          }
        } catch {
          // Enhancement is optional; retry with the original image.
        }
      }
      const second = await callModel(retryBytes, retryMime, RETRY_PROMPT);
      text = mergeOcrPasses(text, second);
    }

    if (!text) throw new OwnerzError("provider_failed", "Workers AI returned no text; credits refunded", 502);
    return { text: text.slice(0, 100_000), model };
  },
};
