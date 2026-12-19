import { fromBase64, toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

const MAX_IMAGE_BYTES = 5_000_000;

// Hosted resize/compress via Cloudflare Images transforms (same binding as
// remove_background). In /app it runs locally with canvas for free; agents
// pay 2 credits because the transform quota is account-wide.
export const imageResizeTool: ToolModule = {
  manifest: {
    id: "image_resize", family: "media", title: "Resize / compress image",
    description: "Resize and compress an image to a target width and format. Free and local in the web app; hosted for agents via Cloudflare Images, plaintext processed by Cloudflare.",
    taskKeywords: ["image", "resize", "compress", "thumbnail", "webp", "jpeg", "png", "optimize"],
    baseCredits: 2, variableUnit: "image", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-images",
    input: {
      image_base64: "Base64 JPEG/PNG/WebP, maximum 5 MB decoded",
      width: "Target width in pixels, 16-4096 (default 1024)",
      format: "jpeg | png | webp (default webp)",
      quality: "1-100 for jpeg/webp (default 82)",
    },
    output: { image_base64: "Resized image", format: "Output format" },
  },
  async run(input, env) {
    if (!env?.IMAGES) {
      throw new OwnerzError("provider_not_enabled", "image_resize hosted needs the Cloudflare Images binding. No credits were charged.", 503);
    }
    const base64 = String(input.image_base64 ?? "").replace(/\s/g, "");
    if (!base64) throw new OwnerzError("invalid_input", "image_base64 is required");
    let bytes: Uint8Array;
    try { bytes = fromBase64(base64); } catch { throw new OwnerzError("invalid_input", "image_base64 is not valid base64"); }
    if (bytes.length > MAX_IMAGE_BYTES) throw new OwnerzError("input_too_large", "image exceeds 5 MB", 413);
    const width = Math.min(4096, Math.max(16, Math.round(Number(input.width ?? 1024) || 1024)));
    const format = ["jpeg", "png", "webp"].includes(String(input.format)) ? String(input.format) : "webp";
    const quality = Math.min(100, Math.max(1, Math.round(Number(input.quality ?? 82) || 82)));
    const result = await env.IMAGES
      .input(new Blob([bytes.buffer as ArrayBuffer]).stream())
      .transform({ width, fit: "scale-down" })
      .output({ format: `image/${format}` as "image/png", quality });
    const out = new Uint8Array(await result.response().arrayBuffer());
    if (!out.length) throw new OwnerzError("provider_failed", "Cloudflare Images returned an empty result; credits refunded", 502);
    return { image_base64: toBase64(out), format, width, input_bytes: bytes.length, output_bytes: out.length };
  },
};
