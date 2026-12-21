import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { readBoundedResponseText } from "./cert-search";

// Wikipedia search proxied through the Worker using the official Wikimedia
// Action API. The query leaves from Ownerz, not the caller's IP; Wikimedia
// still sees the query text (declared processor). No code is copied from
// third-party Wikipedia MCP servers: this is a clean-room implementation
// against the public API, bounded like every other Ownerz proxy tool.
//
// Licensing: Wikipedia article text is CC BY-SA 4.0. Every result carries
// its article URL, and the response carries the license + attribution text
// so downstream reuse can credit Wikipedia contributors and share alike.
export const WIKIPEDIA_LANGUAGES = [
  "en", "es", "pt", "fr", "de", "it", "nl", "ja", "zh", "ru", "ar", "simple",
] as const;
export type WikipediaLanguage = (typeof WIKIPEDIA_LANGUAGES)[number];
export const WIKIPEDIA_MAX_QUERY_CHARS = 200;
export const WIKIPEDIA_MAX_LIMIT = 10;
export const WIKIPEDIA_MAX_RESPONSE_BYTES = 512_000;
const CACHE_TTL_SECONDS = 3600;
const FETCH_TIMEOUT_MS = 8_000;
const MAX_TITLE_CHARS = 300;
const MAX_EXTRACT_CHARS = 1_200;
const MAX_URL_CHARS = 2_048;
export const WIKIPEDIA_LICENSE = "CC BY-SA 4.0";
export const WIKIPEDIA_LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

export function normalizeWikipediaQuery(value: unknown): string {
  const query = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!query) throw new OwnerzError("invalid_input", "query is required");
  if (query.length > WIKIPEDIA_MAX_QUERY_CHARS) {
    throw new OwnerzError("input_too_large", `query exceeds ${WIKIPEDIA_MAX_QUERY_CHARS} characters`, 413);
  }
  return query;
}

export function normalizeWikipediaLanguage(value: unknown): WikipediaLanguage {
  const language = String(value ?? "en").trim().toLowerCase() || "en";
  if (!(WIKIPEDIA_LANGUAGES as readonly string[]).includes(language)) {
    throw new OwnerzError(
      "invalid_input",
      `language must be one of: ${WIKIPEDIA_LANGUAGES.join(", ")}`,
    );
  }
  return language as WikipediaLanguage;
}

export function wikipediaApiUrl(query: string, language: WikipediaLanguage, limit: number): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrsearch: query,
    gsrnamespace: "0",
    gsrlimit: String(limit),
    prop: "extracts|info",
    exintro: "1",
    explaintext: "1",
    exsentences: "2",
    exlimit: "max",
    inprop: "url",
    maxlag: "5",
  });
  return `https://${language}.wikipedia.org/w/api.php?${params.toString()}`;
}

interface WikipediaPage {
  pageid?: unknown;
  title?: unknown;
  index?: unknown;
  extract?: unknown;
  fullurl?: unknown;
  canonicalurl?: unknown;
}

function boundedString(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : null;
}

export function shapeWikipediaResults(
  query: string,
  language: WikipediaLanguage,
  payload: unknown,
  limit: number,
) {
  const pagesRaw = (payload as { query?: { pages?: unknown } } | null)?.query?.pages;
  const pages: WikipediaPage[] = Array.isArray(pagesRaw)
    ? pagesRaw.filter((page): page is WikipediaPage =>
        typeof page === "object" && page !== null && !Array.isArray(page))
    : [];
  const results = pages
    .slice(0, WIKIPEDIA_MAX_LIMIT)
    .map((page) => {
      const title = boundedString(page.title, MAX_TITLE_CHARS);
      if (!title) return null;
      const fallbackUrl = `https://${language}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
      const url = boundedString(page.fullurl, MAX_URL_CHARS)
        ?? boundedString(page.canonicalurl, MAX_URL_CHARS)
        ?? fallbackUrl;
      // Only ever hand back links on the queried Wikipedia edition.
      const safeUrl = url.startsWith(`https://${language}.wikipedia.org/`) ? url : fallbackUrl;
      return {
        rank: typeof page.index === "number" && Number.isFinite(page.index) ? page.index : null,
        page_id: typeof page.pageid === "number" && Number.isFinite(page.pageid) ? page.pageid : null,
        title,
        extract: boundedString(page.extract, MAX_EXTRACT_CHARS),
        url: safeUrl,
      };
    })
    .filter((result): result is NonNullable<typeof result> => result !== null)
    .sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit)
    .map(({ rank: _rank, ...result }) => result);
  return {
    query,
    language,
    source: "Wikipedia (Wikimedia Action API via Ownerz proxy)",
    source_url: `https://${language}.wikipedia.org/w/index.php?search=${encodeURIComponent(query)}`,
    license: WIKIPEDIA_LICENSE,
    license_url: WIKIPEDIA_LICENSE_URL,
    attribution:
      "Article text from Wikipedia contributors, available under CC BY-SA 4.0; " +
      "credit the linked article and share adaptations under the same license.",
    returned: results.length,
    results,
  };
}

async function cacheKey(query: string, language: string, limit: number): Promise<string> {
  // Hash the query so the KV key itself never stores the search text.
  const digest = await crypto.subtle.digest(
    "SHA-512",
    new TextEncoder().encode(`${language}\n${limit}\n${query.toLowerCase()}`),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `wiki:v1:${hex.slice(0, 64)}`;
}

export const wikipediaSearchTool: ToolModule = {
  manifest: {
    id: "wikipedia_search", family: "documents", title: "Wikipedia search",
    description: "Search Wikipedia through Ownerz using the official Wikimedia API: ranked articles with a short extract and link, in English, Spanish and 10 more editions. The query leaves from Ownerz, not your IP; Wikimedia sees the query text. Free with daily caps, cached one hour. Article text is CC BY-SA 4.0 with attribution in every result.",
    taskKeywords: ["wikipedia", "search", "encyclopedia", "facts", "article", "summary", "knowledge", "lookup", "reference"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "wikimedia",
    input: {
      query: "Search terms, up to 200 characters",
      language: `Wikipedia edition: ${WIKIPEDIA_LANGUAGES.join(", ")} (default en)`,
      limit: "Articles to return, 1-10 (default 5)",
    },
    output: {
      results: "Ranked articles with title, short extract and Wikipedia URL",
      license: "CC BY-SA 4.0",
      attribution: "Credit text for reusing article extracts",
      source: "Wikipedia via the official Wikimedia Action API",
    },
  },
  async run(input, env) {
    const query = normalizeWikipediaQuery(input.query);
    const language = normalizeWikipediaLanguage(input.language);
    const limit = Math.min(
      WIKIPEDIA_MAX_LIMIT,
      Math.max(1, Math.round(Number(input.limit ?? 5) || 5)),
    );
    const key = await cacheKey(query, language, limit);
    const cached = env?.KV ? await env.KV.get(key, "json").catch(() => null) : null;
    if (cached) return { ...(cached as Record<string, unknown>), cached: true };

    let response: Response;
    try {
      response = await fetch(wikipediaApiUrl(query, language, limit), {
        headers: {
          accept: "application/json",
          // Wikimedia User-Agent policy: identify the client with contact.
          "user-agent": "Ownerz/0.32.39 (https://ownerz.naiamstudio.com/support) wikipedia_search",
          "api-user-agent": "Ownerz/0.32.39 (https://ownerz.naiamstudio.com/support) wikipedia_search",
        },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch {
      throw new OwnerzError(
        "provider_failed",
        "Wikipedia did not answer in time; try again shortly. No credits were charged.",
        502,
      );
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new OwnerzError(
        "provider_failed",
        response.status === 429
          ? "Wikipedia rate limit reached; try again in a minute. No credits were charged."
          : `Wikipedia returned HTTP ${response.status}; try again shortly. No credits were charged.`,
        502,
      );
    }
    const text = await readBoundedResponseText(response, WIKIPEDIA_MAX_RESPONSE_BYTES, {
      tooLarge: "Wikipedia returned too much data for that search; narrow the query. No credits were charged.",
      unreadable: "Wikipedia response could not be read; try again shortly. No credits were charged.",
    });
    let payload: unknown;
    try { payload = JSON.parse(text); } catch {
      throw new OwnerzError("provider_failed", "Wikipedia returned an unreadable response. No credits were charged.", 502);
    }
    const apiError = (payload as { error?: { code?: unknown } } | null)?.error;
    if (apiError) {
      throw new OwnerzError(
        "provider_failed",
        "Wikipedia could not run that search; simplify the query and try again. No credits were charged.",
        502,
      );
    }
    const result = {
      ...shapeWikipediaResults(query, language, payload, limit),
      cached: false,
      queried_at: new Date().toISOString(),
    };
    if (env?.KV) {
      await env.KV.put(key, JSON.stringify(result), { expirationTtl: CACHE_TTL_SECONDS })
        .catch(() => undefined);
    }
    return result;
  },
};
