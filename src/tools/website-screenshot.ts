import { toBase64 } from "../crypto";
import { validatePreviewUrl } from "../responsive";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { LIMITS, assertProviderOutput } from "../tokenomics";
import { readResponseBytesCapped, withProviderTimeout } from "./shared";

const VIEWPORTS: Record<string, { width: number; height: number }> = {
  "360": { width: 360, height: 740 },
  "390": { width: 390, height: 844 },
  "768": { width: 768, height: 1024 },
  "1280": { width: 1280, height: 800 },
  "1440": { width: 1440, height: 900 },
};

// Server-side screenshot via Browser Rendering Quick Actions. This is the
// screenshot mode for sites that block embedding in responsive_preview.
// The target URL is validated against private destinations (SSRF guard)
// and a daily cap protects the browser-time quota.
export const websiteScreenshotTool: ToolModule = {
  manifest: {
    id: "website_screenshot", family: "media", title: "Website screenshot",
    description: "Capture a public website screenshot at a phone, tablet, or desktop viewport. Works for sites that block embedding. The URL is fetched by Cloudflare Browser Rendering.",
    taskKeywords: ["screenshot", "website", "capture", "responsive", "preview", "browser", "url"],
    baseCredits: 5, variableUnit: "screenshot", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-browser-rendering",
    input: {
      url: "Public http/https URL",
      width: "Viewport width: 360 | 390 | 768 | 1280 | 1440 (default 390)",
    },
    output: { image_base64: "Base64 PNG screenshot", format: "png" },
  },
  async run(input, env) {
    if (!env?.BROWSER || env.SCREENSHOT_ENABLED !== "true") {
      throw new OwnerzError("provider_not_enabled", "website_screenshot is gated: Browser Rendering is not enabled yet. No credits were charged.", 503);
    }
    // Non-string URLs fail closed instead of being coerced through
    // arbitrary objects; validatePreviewUrl caps length and rejects
    // embedded credentials before anything is fetched.
    if (input.url !== null && input.url !== undefined && typeof input.url !== "string") {
      throw new OwnerzError("invalid_input", "url must be a string");
    }
    const validated = validatePreviewUrl(String(input.url ?? ""));
    if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
    const widthKey = typeof input.width === "number" || typeof input.width === "string"
      ? String(input.width)
      : "390";
    const viewport = VIEWPORTS[widthKey] ?? VIEWPORTS["390"];
    const browser = env.BROWSER as {
      quickAction(action: string, options: Record<string, unknown>): Promise<Response>;
    };
    const response = await withProviderTimeout(
      browser.quickAction("screenshot", {
        url: validated.url.toString(),
        viewport,
        gotoOptions: { waitUntil: "networkidle0", timeout: LIMITS.screenshotTimeoutMs },
        screenshotOptions: { fullPage: false },
      }),
      // Navigation is already capped at screenshotTimeoutMs; this bounds
      // the whole Quick Action call around it.
      LIMITS.screenshotTimeoutMs + 30_000,
      "Browser Rendering screenshot",
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new OwnerzError("provider_failed", `Browser Rendering failed (${response.status}); credits refunded`, 502);
    }
    const out = await readResponseBytesCapped(response, LIMITS.screenshotOutputBytes, () =>
      new OwnerzError("provider_output_too_large", "Provider output exceeded the Ownerz size cap; credits refunded", 502));
    assertProviderOutput(out.length, LIMITS.screenshotOutputBytes);
    return { image_base64: toBase64(out), format: "png", url: validated.url.toString(), viewport };
  },
};
