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
const MAX_ARTICLE_EXTRACT_CHARS = 6_000;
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

export type WikipediaMode = "search" | "read";

export function normalizeWikipediaMode(value: unknown): WikipediaMode {
  const mode = String(value ?? "search").trim().toLowerCase() || "search";
  if (mode !== "search" && mode !== "read") {
    throw new OwnerzError("invalid_input", "mode must be search or read");
  }
  return mode;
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
    exlimit: String(limit),
    inprop: "url",
    // No maxlag: this is an interactive, user-waiting search. Wikimedia
    // guidance allows interactive tasks to omit maxlag; sending it made
    // every search fail with an API error payload whenever replicas lagged.
  });
  return `https://${language}.wikipedia.org/w/api.php?${params.toString()}`;
}

export function wikipediaFallbackApiUrl(query: string, language: WikipediaLanguage, limit: number): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    list: "search",
    srsearch: query,
    srnamespace: "0",
    srlimit: String(limit),
    srprop: "snippet",
  });
  return `https://${language}.wikipedia.org/w/api.php?${params.toString()}`;
}

export function wikipediaArticleApiUrl(title: string, language: WikipediaLanguage): string {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    titles: title,
    redirects: "1",
    prop: "extracts|info",
    exintro: "1",
    explaintext: "1",
    exsentences: "12",
    exlimit: "1",
    inprop: "url",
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
  missing?: unknown;
}

function boundedString(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : null;
}

export function shapeWikipediaResults(
  query: string,
  language: WikipediaLanguage,
  payload: unknown,
  limit: number,
  mode: WikipediaMode = "search",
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
      if (!title || page.missing === true) return null;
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
        extract: boundedString(page.extract, mode === "read" ? MAX_ARTICLE_EXTRACT_CHARS : MAX_EXTRACT_CHARS),
        url: safeUrl,
      };
    })
    .filter((result): result is NonNullable<typeof result> => result !== null)
    .sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit)
    .map(({ rank: _rank, ...result }) => result);
  return {
    query,
    mode,
    language,
    source: "Wikipedia (Wikimedia Action API via Ownerz proxy)",
    source_url: `https://${language}.wikipedia.org/w/index.php?search=${encodeURIComponent(query)}`,
    license: WIKIPEDIA_LICENSE,
    license_url: WIKIPEDIA_LICENSE_URL,
    attribution:
      "Article text from Wikipedia contributors, available under CC BY-SA 4.0; " +
      "credit the linked article and share adaptations under the same license.",
    returned: results.length,
    article: mode === "read" ? (results[0] ?? null) : null,
    results,
  };
}

export function shapeWikipediaFallbackResults(
  query: string,
  language: WikipediaLanguage,
  payload: unknown,
  limit: number,
) {
  const rowsRaw = (payload as { query?: { search?: unknown } } | null)?.query?.search;
  const rows = Array.isArray(rowsRaw) ? rowsRaw : [];
  const pages = rows.slice(0, limit).map((row, index) => {
    const item = (typeof row === "object" && row !== null ? row : {}) as Record<string, unknown>;
    const snippet = typeof item.snippet === "string"
      ? item.snippet.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()
      : null;
    return {
      pageid: item.pageid,
      title: item.title,
      index: index + 1,
      extract: snippet,
    };
  });
  return shapeWikipediaResults(query, language, { query: { pages } }, limit);
}

const WIKIPEDIA_USER_AGENT =
  "Ownerz/1.0 (https://ownerz.naiamstudio.com/support) wikipedia_search";

function wikipediaApiErrorCode(payload: unknown): string | null {
  const code = (payload as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" && /^[a-z0-9_-]{1,64}$/i.test(code) ? code : null;
}

function retryDelayMs(response: Response): number {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(2_000, Math.max(250, retryAfter * 1_000));
  }
  return 750;
}

async function fetchWikipediaJson(
  url: string,
  language: WikipediaLanguage,
): Promise<{ payload: unknown; status: number; retryAfterMs: number }> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        accept: "application/json",
        "accept-language": language,
        // Wikimedia User-Agent policy: identify the client with contact.
        "user-agent": WIKIPEDIA_USER_AGENT,
        "api-user-agent": WIKIPEDIA_USER_AGENT,
      },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new OwnerzError(
      "provider_failed",
      "Wikipedia did not answer in time; try again shortly. No credits were charged.",
      502,
    );
  }
  // Redirects are followed only within the allowlisted edition host.
  try {
    if (new URL(response.url).hostname !== `${language}.wikipedia.org`) {
      await response.body?.cancel().catch(() => undefined);
      throw new OwnerzError(
        "provider_failed",
        "Wikipedia redirected outside the selected edition. No credits were charged.",
        502,
      );
    }
  } catch (error) {
    if (error instanceof OwnerzError) throw error;
    // Mocked responses in tests may carry no URL; live responses always do.
  }
  const text = await readBoundedResponseText(response, WIKIPEDIA_MAX_RESPONSE_BYTES, {
    tooLarge: "Wikipedia returned too much data for that search; narrow the query. No credits were charged.",
    unreadable: "Wikipedia response could not be read; try again shortly. No credits were charged.",
  });
  let payload: unknown = null;
  try { payload = JSON.parse(text); } catch { payload = null; }
  return { payload, status: response.status, retryAfterMs: retryDelayMs(response) };
}

async function cacheKey(query: string, language: string, limit: number, mode: WikipediaMode): Promise<string> {
  // Hash the query so the KV key itself never stores the search text.
  const digest = await crypto.subtle.digest(
    "SHA-512",
    new TextEncoder().encode(`${language}\n${mode}\n${limit}\n${query.toLowerCase()}`),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `wiki:v1:${hex.slice(0, 64)}`;
}

export const wikipediaSearchTool: ToolModule = {
  manifest: {
    id: "wikipedia_search", family: "documents", title: "Wikipedia search",
    description: "Search or read Wikipedia through Ownerz using the official Wikimedia API: ranked articles with a short extract and link, or one article intro in read mode, in English, Spanish and 10 more editions. The query leaves from Ownerz, not your IP; Wikimedia sees the query text. Free with daily caps, cached one hour. Article text is CC BY-SA 4.0 with attribution in every result.",
    taskKeywords: ["wikipedia", "search", "encyclopedia", "facts", "article", "summary", "knowledge", "lookup", "reference"],
    baseCredits: 0, variableUnit: "call", variableCredits: 0,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "wikimedia",
    input: {
      query: "Search terms, or the exact article title in read mode, up to 200 characters",
      mode: "search (default) or read one article by exact title",
      language: `Wikipedia edition: ${WIKIPEDIA_LANGUAGES.join(", ")} (default en)`,
      limit: "Articles to return, 1-10 (default 5)",
    },
    output: {
      mode: "search or read",
      article: "The article object in read mode, otherwise null",
      results: "Ranked articles with title, extract and Wikipedia URL",
      license: "CC BY-SA 4.0",
      attribution: "Credit text for reusing article extracts",
      source: "Wikipedia via the official Wikimedia Action API",
    },
  },
  async run(input, env) {
    const query = normalizeWikipediaQuery(input.query);
    const language = normalizeWikipediaLanguage(input.language);
    const mode = normalizeWikipediaMode(input.mode);
    const limit = mode === "read" ? 1 : Math.min(
      WIKIPEDIA_MAX_LIMIT,
      Math.max(1, Math.round(Number(input.limit ?? 5) || 5)),
    );
    const key = await cacheKey(query, language, limit, mode);
    const cached = env?.KV ? await env.KV.get(key, "json").catch(() => null) : null;
    if (cached) return { ...(cached as Record<string, unknown>), cached: true };

    const primaryUrl = mode === "read" ? wikipediaArticleApiUrl(query, language) : wikipediaApiUrl(query, language, limit);
    let attempt = await fetchWikipediaJson(primaryUrl, language);
    let errorCode = wikipediaApiErrorCode(attempt.payload);
    const retryable = attempt.status === 429 || attempt.status === 503 ||
      errorCode === "maxlag" || errorCode === "ratelimited";
    if (retryable) {
      await new Promise((resolve) => setTimeout(resolve, attempt.retryAfterMs));
      attempt = await fetchWikipediaJson(primaryUrl, language);
      errorCode = wikipediaApiErrorCode(attempt.payload);
    }

    let shaped: ReturnType<typeof shapeWikipediaResults> | null = null;
    if (attempt.status >= 200 && attempt.status < 300 && attempt.payload && !errorCode) {
      shaped = shapeWikipediaResults(query, language, attempt.payload, limit, mode);
    } else if (mode === "search" && errorCode !== "ratelimited" && attempt.status !== 429) {
      // Generator/extracts can fail as a unit (lag, parameter drift). The
      // plain list=search endpoint is the resilient fallback: same ranking,
      // snippet instead of intro extract, still bounded and attributed.
      const fallback = await fetchWikipediaJson(
        wikipediaFallbackApiUrl(query, language, limit),
        language,
      );
      const fallbackCode = wikipediaApiErrorCode(fallback.payload);
      if (fallback.status >= 200 && fallback.status < 300 && fallback.payload && !fallbackCode) {
        shaped = shapeWikipediaFallbackResults(query, language, fallback.payload, limit);
      } else {
        errorCode = fallbackCode ?? errorCode;
        attempt = fallback;
      }
    }

    if (!shaped) {
      const message = errorCode === "ratelimited" || attempt.status === 429
        ? "Wikipedia rate limit reached; try again in a minute. No credits were charged."
        : errorCode === "maxlag"
          ? "Wikipedia is busy right now; try again in a few seconds. No credits were charged."
          : errorCode === "badsearch"
            ? "Wikipedia could not run that search; simplify the query and try again. No credits were charged."
            : errorCode
              ? `Wikipedia could not run that search (${errorCode}); try again shortly. No credits were charged.`
              : `Wikipedia returned HTTP ${attempt.status}; try again shortly. No credits were charged.`;
      throw new OwnerzError("provider_failed", message, 502);
    }
    const result = {
      ...shaped,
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
