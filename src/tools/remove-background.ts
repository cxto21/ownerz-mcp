import { toBase64 } from "../crypto";
import { OwnerzError } from "../types";
import { readResponseBytesCapped, withProviderTimeout } from "./shared";
import type { ToolModule } from "./types";
import { LIMITS, assertProviderOutput, validatedImage } from "../tokenomics";

// Background removal needs a segmentation model; it is never faked with a
// deterministic trick. The honest provider is Cloudflare Images
// segment=foreground (BiRefNet via Workers AI): plaintext image processed
// by Cloudflare, the same provider that hosts this Worker, declared as
// privacyLevel "processor". Enabled with the IMAGES binding and
// REMOVE_BACKGROUND_ENABLED=true; the free transformation quota is
// account-wide, so a daily cap protects it.
// See docs/media-tools.md for the provider evaluation.

export const removeBackgroundTool: ToolModule = {
  manifest: {
    id: "remove_background", family: "media", title: "Remove image background",
    description:
      "Remove an image background and get a transparent PNG. The image is processed in plaintext by Cloudflare; this is not end-to-end encrypted.",
    taskKeywords: ["background", "remove", "cutout", "transparent", "image", "segment"],
    baseCredits: 5, variableUnit: "megapixel over 4 MP", variableCredits: 1,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-images",
    input: { image_base64: "Base64 JPEG/PNG/WebP, maximum 5 MB decoded, 4096px per side / 16 MP" },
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
    const { bytes } = validatedImage(input);

    const result = await withProviderTimeout(
      env.IMAGES
        .input(new Blob([bytes.buffer as ArrayBuffer]).stream())
        .transform({ segment: "foreground" })
        .output({ format: "image/png" }),
      30_000,
      "Cloudflare Images background removal",
    );
    // Streamed cap: never buffer an unbounded provider body before the
    // size check; Content-Length over the cap fails fast.
    const out = await readResponseBytesCapped(result.response(), LIMITS.providerOutputBytes, () =>
      new OwnerzError("provider_output_too_large", "Provider output exceeded the Ownerz size cap; credits refunded", 502));
    assertProviderOutput(out.length);
    return { image_base64: toBase64(out), format: "png" };
  },
};
