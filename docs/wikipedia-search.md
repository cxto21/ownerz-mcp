# Wikipedia search

`wikipedia_search` is a free catalog tool (MCP `run_tool`, HTTP, and the
`/app` popup) that searches or reads Wikipedia through the Ownerz Worker
using the official Wikimedia Action API (`action=query`, `generator=search`
for search, exact `titles=` for read mode, intro extracts). The web popup
shows a human result view by default (article cards with title, extract,
URL and attribution) with the exact agent JSON one toggle away; each card
can read that article or search its title through the same endpoint, with
back and refine controls. MCP/HTTP responses stay JSON. The query leaves from Ownerz, not the caller's IP; Wikimedia
still sees the query text, so the tool is declared `processor`, never
anonymous or end-to-end encrypted.

## Inputs and bounds

- `query`: required, up to 200 characters. Search terms in search mode;
  the exact article title in read mode.
- `mode`: `search` (default) or `read` one article by exact title. Read
  mode returns `article` plus a one-item `results` list with a longer
  intro extract bounded to 6,000 characters.
- `language`: one of `en, es, pt, fr, de, it, nl, ja, zh, ru, ar, simple`
  (default `en`). The edition host is built only from this allowlist.
- `limit`: 1-10 articles (default 5), each with title, a short extract
  (bounded to 1,200 characters), page ID, and the article URL.
- Upstream response capped at 512 KB, 8 second timeout, redirects followed
  only within the selected edition host, descriptive
  `User-Agent`/`Api-User-Agent` with contact per Wikimedia policy. No
  `maxlag` (interactive search; it made every query fail on replica lag):
  one bounded retry on `maxlag`/`ratelimited`/429/503, then a plain
  `list=search` fallback if the generator request errors. Provider errors
  charge no credits.
- Free with daily caps of 60 per account and 1,000 global; results cached
  in KV for one hour under a SHA-512 hash of the query, so the cache key
  never stores the search text.

## Licensing and attribution

Wikipedia article text is licensed CC BY-SA 4.0. Every response carries
`license`, `license_url`, per-article URLs, and an `attribution` string:
credit the linked article (Wikipedia contributors) and share adaptations
under the same license. Images are not returned, so no per-image licenses
apply. The implementation is clean-room against the public API; no code
from third-party Wikipedia MCP servers is copied or bundled.
