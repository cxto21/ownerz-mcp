// Single source of truth for the public site identity. The product is
// Ownerz; MCP is one surface of it, not the site title.
export const SITE_TITLE = "Ownerz - Post Quantum Sovereign";
export const SITE_DESCRIPTION =
  "Private tools for agents and people: PQC-ready by layer, agent-native, with private payments, encrypted channels and signed receipts.";
export const SITE_THEME_COLOR = "#02040a";
export const FAVICON_VERSION = "0.29.1";
export const OG_IMAGE_PATH = "/assets/ownerz-og.jpg";
export const OG_IMAGE_VERSION = "0.32.1";
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
/** KV key holding the card JPEG; kept out of the Worker bundle. */
export const OG_IMAGE_KV_KEY = "ownerz-og-v0.32.1.jpg";
export const FAVICON_SIZES = [16, 32, 48, 180, 192, 512] as const;

// Bounded head output: page labels and descriptions can carry
// user-controlled text (for example an OAuth client name), so metadata is
// truncated to fixed caps before escaping instead of amplifying into the
// document head. Overlong origins/paths fall back to relative URLs rather
// than emitting a truncated, wrong canonical.
export const SITE_HEAD_MAX_PAGE_CHARS = 120;
export const SITE_HEAD_MAX_DESCRIPTION_CHARS = 512;
export const SITE_HEAD_MAX_URL_CHARS = 2_048;

function boundedMetaText(value: string | undefined, maxChars: number): string {
  if (typeof value !== "string") return "";
  // Slice before trimming so a huge padded string is never fully scanned
  // more than once; control characters have no place in head metadata.
  return value
    .slice(0, maxChars * 4)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, maxChars);
}

function boundedUrlPart(value: string | undefined, fallback: string): string {
  if (typeof value !== "string" || value.length > SITE_HEAD_MAX_URL_CHARS) return fallback;
  return value;
}

function escapeAttr(value: string): string {
  return value
    .slice(0, SITE_HEAD_MAX_URL_CHARS * 4)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Document title: exact site title, or "<page> · <site title>". */
export function pageTitle(page?: string): string {
  const label = boundedMetaText(page, SITE_HEAD_MAX_PAGE_CHARS);
  return label ? `${label} · ${SITE_TITLE}` : SITE_TITLE;
}

export interface SiteHeadOptions {
  /** Page label, e.g. "Pricing". Omit for the home page. */
  page?: string;
  description?: string;
  /** Absolute origin for canonical/OG URLs; relative paths when omitted. */
  origin?: string;
  /** Path of this page, e.g. "/pricing". */
  path?: string;
  /** Keep private/token pages out of indexes and social cards. */
  noindex?: boolean;
}

/**
 * Title, description, Open Graph, Twitter card, web manifest and the
 * transparent butterfly favicon set (crisp PNG per size, soft shadow,
 * no background). The version query busts stale favicon caches.
 */
export function siteHeadHtml(options: SiteHeadOptions = {}): string {
  const title = pageTitle(options.page);
  const description = boundedMetaText(options.description, SITE_HEAD_MAX_DESCRIPTION_CHARS) || SITE_DESCRIPTION;
  const origin = boundedUrlPart(options.origin, "").replace(/\/+$/, "");
  const url = `${origin}${boundedUrlPart(options.path, "/")}`;
  const image = `${origin}${OG_IMAGE_PATH}?v=${OG_IMAGE_VERSION}`;
  const icon = (size: number) =>
    `/assets/ownerz-butterfly-favicon-${size}.png?v=${FAVICON_VERSION}`;
  const lines = [
    `<meta charset="utf-8">`,
    // Without this a real phone lays out at ~980px and shrinks the
    // desktop page; every shell gets it from here, exactly once.
    `<meta name="viewport" content="width=device-width,initial-scale=1">`,
    `<title>${escapeAttr(title)}</title>`,
    `<meta name="description" content="${escapeAttr(description)}">`,
    `<meta name="application-name" content="${escapeAttr(SITE_TITLE)}">`,
    `<meta name="theme-color" content="${SITE_THEME_COLOR}">`,
    `<link rel="icon" type="image/png" sizes="32x32" href="${icon(32)}">`,
    `<link rel="icon" type="image/png" sizes="16x16" href="${icon(16)}">`,
    `<link rel="icon" type="image/png" sizes="48x48" href="${icon(48)}">`,
    `<link rel="apple-touch-icon" sizes="180x180" href="${icon(180)}">`,
    `<link rel="manifest" href="/manifest.webmanifest">`,
  ];
  if (options.noindex) {
    lines.push(`<meta name="robots" content="noindex">`);
  } else {
    lines.push(
      `<link rel="canonical" href="${escapeAttr(url)}">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:site_name" content="${escapeAttr(SITE_TITLE)}">`,
      `<meta property="og:title" content="${escapeAttr(title)}">`,
      `<meta property="og:description" content="${escapeAttr(description)}">`,
      `<meta property="og:url" content="${escapeAttr(url)}">`,
      `<meta property="og:image" content="${escapeAttr(image)}">`,
      `<meta property="og:image:secure_url" content="${escapeAttr(image)}">`,
      `<meta property="og:image:type" content="image/jpeg">`,
      `<meta property="og:image:width" content="${OG_IMAGE_WIDTH}">`,
      `<meta property="og:image:height" content="${OG_IMAGE_HEIGHT}">`,
      `<meta property="og:image:alt" content="Ownerz - Post Quantum Sovereign. Private tools for agents.">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escapeAttr(title)}">`,
      `<meta name="twitter:description" content="${escapeAttr(description)}">`,
      `<meta name="twitter:image" content="${escapeAttr(image)}">`,
      `<meta name="twitter:image:alt" content="Ownerz - Post Quantum Sovereign. Private tools for agents.">`,
    );
  }
  return lines.join("\n");
}

/** Web app manifest served at /manifest.webmanifest. */
export function webManifest(origin = ""): Record<string, unknown> {
  const base = boundedUrlPart(origin, "").replace(/\/+$/, "");
  return {
    name: SITE_TITLE,
    short_name: "Ownerz",
    description: SITE_DESCRIPTION,
    id: `${base}/`,
    start_url: `${base}/app`,
    scope: `${base}/`,
    display: "standalone",
    background_color: SITE_THEME_COLOR,
    theme_color: SITE_THEME_COLOR,
    icons: [192, 512].map((size) => ({
      src: `${base}/assets/ownerz-butterfly-favicon-${size}.png?v=${FAVICON_VERSION}`,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose: "any",
    })),
  };
}
