import { fromBase64, toBase64 } from "../crypto";
import { OwnerzError, type Env } from "../types";
import type { ToolModule } from "./types";

// Background removal needs a segmentation model; it is never faked with a
// deterministic trick. The honest provider is Cloudflare Images
// segment=foreground (BiRefNet via Workers AI): plaintext image processed
// by Cloudflare, the same provider that hosts this Worker, declared as
// privacyLevel "processor". It stays gated until the IMAGES binding is
// deployed and REMOVE_BACKGROUND_ENABLED=true, because the free
// transformation quota is account-wide and must be capped deliberately.
// See docs/media-tools.md for the provider evaluation.

const MAX_IMAGE_BYTES = 5_000_000;
const DAILY_CAP = 100;

export const removeBackgroundTool: ToolModule = {
  manifest: {
    id: "remove_background", family: "media", title: "Remove image background",
    description:
      "Remove an image background with Cloudflare Images foreground segmentation (BiRefNet). Gated: not enabled until the provider binding and daily cap are approved. The image is processed in plaintext by Cloudflare; this is not end-to-end encrypted.",
    taskKeywords: ["background", "remove", "cutout", "transparent", "image", "segment"],
    baseCredits: 5, variableUnit: "image", variableCredits: 0,
    execution: "hosted", availability: "gated",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-images",
    input: { image_base64: "Base64 JPEG/PNG/WebP, maximum 5 MB decoded" },
    output: { image_base64: "Transparent PNG with the foreground kept" },
  },
  async run(input, env) {
    if (!env?.IMAGES || env.REMOVE_BACKGROUND_ENABLED !== "true") {
      throw new OwnerzError(
        "provider_not_enabled",
        "remove_background is gated: the Cloudflare Images provider binding is not enabled yet. No credits were charged.",
        503,
      );
    }
    const base64 = String(input.image_base64 ?? "").replace(/\s/g, "");
    if (!base64) throw new OwnerzError("invalid_input", "image_base64 is required");
    if (base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) {
      throw new OwnerzError("input_too_large", "image exceeds 5 MB", 413);
    }
    let bytes: Uint8Array;
    try { bytes = fromBase64(base64); } catch {
      throw new OwnerzError("invalid_input", "image_base64 is not valid base64");
    }
    if (bytes.length > MAX_IMAGE_BYTES) throw new OwnerzError("input_too_large", "image exceeds 5 MB", 413);

    // Best-effort daily cap protecting the account-wide free quota.
    const day = new Date().toISOString().slice(0, 10);
    const capKey = `remove_background:${day}`;
    const used = Number((await env.KV.get(capKey)) ?? "0") || 0;
    if (used >= DAILY_CAP) {
      throw new OwnerzError("daily_cap_reached", "remove_background daily cap reached; try again tomorrow. No credits were charged.", 429);
    }
    await env.KV.put(capKey, String(used + 1), { expirationTtl: 172_800 });

    const result = await env.IMAGES
      .input(new Blob([bytes.buffer as ArrayBuffer]).stream())
      .transform({ segment: "foreground" })
      .output({ format: "image/png" });
    const out = new Uint8Array(await result.response().arrayBuffer());
    if (!out.length) throw new OwnerzError("provider_failed", "Cloudflare Images returned an empty result; credits refunded", 502);
    return { image_base64: toBase64(out), format: "png" };
  },
};
