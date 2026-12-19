# ZOR proxy fetch

`zor_proxy` is the ZOR idea rebuilt as an Ownerz tool. It lives in the
unified tool catalog (`/app`, MCP `run_tool`, HTTP `/api/run`), not in the
navbar: capabilities are tools, the navbar is product navigation.

## What ZOR was

[cxto21/zor](https://github.com/cxto21/zor), built at the first STRK20
hackathon, was an anonymous browsing proxy: connect a Starknet wallet, fund
a per-user deposit address (or shield into the STRK20 pool), receive a
session token, and browse through a Cloudflare Worker that stripped `cf-*`
headers, used raw-socket "stealth fetch", rewrote HTML server-side and
injected a click interceptor so navigation stayed inside the proxy. Billing
was balance-based micropayments per minute of browsing.

## Rescued

- The core primitive: **the request leaves from Ownerz, not from the
  caller's IP**, paid per use.
- Server-side fetch with clean headers: no cookies, no credentials, no
  caller IP forwarded to the target.
- SSRF guard: private/local destinations blocked, every redirect hop
  revalidated.
- Pay-per-use economics, now on Ownerz credits: 2 credits per fetch, daily
  caps 50 per account / 1,000 global protecting the egress IP. Credits can
  be topped up publicly or privately via STRK20, which is the payment
  privacy ZOR was reaching for.

## Discarded, deliberately

- **Per-user deposit addresses and a master account** holding a private key
  in the Worker, plus a master viewing key model. Ownerz never custodies
  user keys; the checkout escrow + STRK20 helper replaced this.
- **Session tokens in query strings** (`/proxy?url=...&token=...`), which
  leak into logs and history. Ownerz uses API keys / httpOnly session
  cookies.
- **Full browsing proxy**: stripping `X-Frame-Options`/CSP and rewriting
  arbitrary sites is a clickjacking and abuse surface and breaks modern
  JS-heavy sites (ZOR's own gap list). `zor_proxy` returns clean text,
  title, description and links for agents; `responsive_preview` frames
  sites directly without defeating framing policy, and
  `website_screenshot` covers visual capture.
- **Raw-socket stealth fetch** and NAT64 fallbacks: fragile, and the honest
  claim is simply that the target sees Ownerz egress.
- Mock provers and server-side shield experiments: the supported STRK20
  route is the Wallet API in the user's wallet, already live in Ownerz.

## Limits and honest privacy

- One public http/https URL per call, GET only, max 3 redirects, 12s
  timeout, 1 MB body cap, 20,000 text characters and 100 links returned.
- Text content only (`text/html`, `text/plain`, JSON). JavaScript is not
  executed, so JS-rendered pages return their static HTML text.
- The target sees Ownerz egress, not your IP. Ownerz sees the requested
  URL: this is IP shielding from the target, not anonymity from Ownerz,
  and not a VPN or Tor replacement.
