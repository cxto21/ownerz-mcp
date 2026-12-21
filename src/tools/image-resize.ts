import { toBase64 } from "../crypto";
import { readResponseBytesCapped, withProviderTimeout } from "./shared";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS, assertProviderOutput, validatedImage } from "../tokenomics";

// Hosted resize/compress via Cloudflare Images transforms (same binding as
// remove_background). In /app it runs locally with canvas for free; agents
// pay 2 credits because the transform quota is account-wide.
export const imageResizeTool: ToolModule = {
  manifest: {
    id: "image_resize", family: "media", title: "Resize / compress image",
    description: "Resize and compress an image to a target width and format. Free and local in the web app; hosted for agents via Cloudflare Images, plaintext processed by Cloudflare.",
    taskKeywords: ["image", "resize", "compress", "thumbnail", "webp", "jpeg", "png", "optimize"],
    baseCredits: 2, variableUnit: "megapixel over 2 MP", variableCredits: 1,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-images",
    input: {
      image_base64: "Base64 JPEG/PNG/WebP, maximum 5 MB decoded, 4096px per side / 16 MP",
      width: "Target width in pixels, 16-2048 (default 1024)",
      format: "jpeg | png | webp (default webp)",
      quality: "1-100 for jpeg/webp (default 82)",
    },
    output: { image_base64: "Resized image", format: "Output format" },
  },
  async run(input, env) {
    if (!env?.IMAGES) {
      throw new OwnerzError("provider_not_enabled", "image_resize hosted needs the Cloudflare Images binding. No credits were charged.", 503);
    }
    const { bytes } = validatedImage(input);
    // Malformed numeric fields fail closed before the provider call
    // instead of being coerced through arbitrary objects; finite values
    // keep the historical clamp. The pre-charge validation rejects
    // out-of-range values, so the clamp is defense in depth only.
    const boundedField = (value: unknown, fallback: number, field: string): number => {
      if (value !== null && value !== undefined && typeof value !== "number" && typeof value !== "string") {
        throw new OwnerzError("invalid_input", `${field} must be a number`);
      }
      const parsed = Number(value ?? fallback);
      if (!Number.isFinite(parsed)) throw new OwnerzError("invalid_input", `${field} must be a finite number`);
      return parsed;
    };
    const width = Math.min(LIMITS.resizeOutputWidth, Math.max(16, Math.round(boundedField(input.width, 1024, "width")) || 1024));
    const format = typeof input.format === "string" && ["jpeg", "png", "webp"].includes(input.format) ? input.format : "webp";
    const quality = Math.min(100, Math.max(1, Math.round(boundedField(input.quality, 82, "quality")) || 82));
    const result = await withProviderTimeout(
      env.IMAGES
        .input(new Blob([bytes.buffer as ArrayBuffer]).stream())
        .transform({ width, fit: "scale-down" })
        .output({ format: `image/${format}` as "image/png", quality }),
      30_000,
      "Cloudflare Images resize",
    );
    const out = await readResponseBytesCapped(result.response(), LIMITS.providerOutputBytes, () =>
      new OwnerzError("provider_output_too_large", "Provider output exceeded the Ownerz size cap; credits refunded", 502));
    assertProviderOutput(out.length);
    return { image_base64: toBase64(out), format, width, input_bytes: bytes.length, output_bytes: out.length };
  },
};
