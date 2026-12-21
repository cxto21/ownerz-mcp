import { toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS, validatedImage } from "../tokenomics";
import { capProviderText, readResponseBytesCapped, withProviderTimeout } from "./shared";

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
  // Bounded scan: provider text is capped before this runs, and the cap
  // is repeated here so direct callers cannot feed unbounded input.
  for (const raw of text.slice(0, 100_000).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^\*{0,2}(transcribed text|transcription|ocr( result| output)?|text)\*{0,2}:?\*{0,2}$/i.test(line)) continue;
    if (/^\*{0,2}note\*{0,2}:/i.test(line)) break;
    out.push(line.replace(/^[-*•]\s+/, ""));
  }
  return out.join("\n");
}

function linesOf(text: string): string[] {
  return text.slice(0, 100_000).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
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
      let result: { response?: unknown; result?: { response?: unknown } };
      try {
        result = await withProviderTimeout(ai.run(model, {
          messages: [{ role: "user", content: prompt }],
          image: `data:${imageMime};base64,${toBase64(imageBytes)}`,
          max_tokens: LIMITS.ocrMaxTokens,
          temperature: 0,
        }), 60_000, "Workers AI OCR") as { response?: unknown; result?: { response?: unknown } };
      } catch (error) {
        if (error instanceof OwnerzError) throw error;
        // Provider failures (oversized/unsupported image for the model,
        // quota, transient AI errors) must never surface as a raw
        // internal error. Log only the error name, never image content.
        console.error("ocr provider failed", error instanceof Error ? error.name : "unknown");
        throw new OwnerzError("provider_failed",
          "The OCR provider could not read this image. No credits were charged. Try a smaller JPEG or PNG screenshot and retry.", 502);
      }
      // Bound provider text before line splitting: max_tokens already
      // keeps a well-behaved model far below this, so only a faulty or
      // hostile provider response is ever cut.
      const raw = capProviderText(result.response ?? result.result?.response, 100_000);
      return cleanOcrText(raw.trim());
    };

    // Normalized copy via Images: bounded width, PNG. Used when the
    // model rejects the original (large photo, exotic JPEG/WebP) and
    // for the exhaustive second pass. Best-effort: null on failure.
    const normalized = async (): Promise<Uint8Array | null> => {
      if (!env.IMAGES) return null;
      try {
        const enhanced = await withProviderTimeout(
          env.IMAGES
            .input(new Blob([bytes.slice().buffer as ArrayBuffer]).stream())
            .transform({ width: 1600, fit: "contain", contrast: 1.25, sharpen: 1.5, saturation: 0.6 })
            .output({ format: "image/png" }),
          30_000,
          "Cloudflare Images OCR enhancement",
        );
        const out = await readResponseBytesCapped(enhanced.response(), 8_000_000, () =>
          new OwnerzError("provider_output_too_large", "Enhanced image exceeded the size cap", 502));
        return out.length > 0 ? out : null;
      } catch {
        return null;
      }
    };

    let text: string;
    try {
      text = await callModel(bytes, mime, PROMPT);
    } catch (error) {
      // One retry on the normalized copy before giving up: most model
      // rejections are size/format, which normalization fixes.
      const copy = await normalized();
      if (!copy) throw error;
      text = await callModel(copy, "image/png", PROMPT);
    }

    // Suspiciously short result: likely missed lines. Retry once on an
    // enhanced copy and merge. A failed second pass never discards a
    // successful first pass.
    if (linesOf(text).length <= 1) {
      const copy = await normalized();
      try {
        const second = await callModel(copy ?? bytes, copy ? "image/png" : mime, RETRY_PROMPT);
        text = mergeOcrPasses(text, second);
      } catch {
        // Keep the first-pass text.
      }
    }

    if (!text) throw new OwnerzError("provider_failed", "Workers AI returned no text; credits refunded", 502);
    return { text: text.slice(0, 100_000), model };
  },
};
