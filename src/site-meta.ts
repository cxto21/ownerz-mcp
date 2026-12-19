// Single source of truth for the public site identity. The product is
// Ownerz; MCP is one surface of it, not the site title.
export const SITE_TITLE = "Ownerz - Post Quantum Sovereign";
export const SITE_DESCRIPTION =
  "Private tools for agents and people: PQC-ready by layer, agent-native, with private payments, encrypted channels and signed receipts.";
export const SITE_THEME_COLOR = "#050716";
export const FAVICON_VERSION = "0.29.1";
export const FAVICON_SIZES = [16, 32, 48, 180, 192, 512] as const;

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Document title: exact site title, or "<page> · <site title>". */
export function pageTitle(page?: string): string {
  const label = page?.trim();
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
  const description = options.description?.trim() || SITE_DESCRIPTION;
  const origin = (options.origin ?? "").replace(/\/+$/, "");
  const url = `${origin}${options.path ?? "/"}`;
  const image = `${origin}/assets/ownerz-butterfly-favicon-512.png?v=${FAVICON_VERSION}`;
  const icon = (size: number) =>
    `/assets/ownerz-butterfly-favicon-${size}.png?v=${FAVICON_VERSION}`;
  const lines = [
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
      `<meta property="og:image:width" content="512">`,
      `<meta property="og:image:height" content="512">`,
      `<meta property="og:image:alt" content="Ownerz butterfly">`,
      `<meta name="twitter:card" content="summary">`,
      `<meta name="twitter:title" content="${escapeAttr(title)}">`,
      `<meta name="twitter:description" content="${escapeAttr(description)}">`,
      `<meta name="twitter:image" content="${escapeAttr(image)}">`,
    );
  }
  return lines.join("\n");
}

/** Web app manifest served at /manifest.webmanifest. */
export function webManifest(origin = ""): Record<string, unknown> {
  const base = origin.replace(/\/+$/, "");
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
