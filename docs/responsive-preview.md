# Responsive preview

Live in `/app`: enter a URL, see it side by side at 360, 390, 768,
1280, and 1440 CSS pixels, with zoom fit/50/75/100, rotate for
phone/tablet, reload all, and open full site. Free and local: frames
are plain browser iframes scaled with CSS transform, so the site
inside sees the true viewport width and Ownerz never proxies it.

## The framing problem, handled honestly

Many sites send `X-Frame-Options: DENY/SAMEORIGIN` or CSP
`frame-ancestors` restrictions. Browsers then refuse to embed them and
a naive tool shows blank boxes. Ownerz:

1. Checks response headers server-side (`GET
   /api/responsive/frame-check?url=...`), header-only, manual
   redirects with every hop revalidated, private/local destinations
   refused so the endpoint is not an SSRF probe.
2. Tells the user plainly when a site blocks embedding and why, and
   offers open-full-site instead of a blank frame.
3. Never proxies the target or strips framing headers. Defeating a
   site's framing policy would break its clickjacking protection and
   misrepresent the preview.

Iframes are sandboxed without `allow-top-navigation`, so a framed
site cannot hijack the Ownerz tab.

## Screenshot mode: researched, gated

For blocked sites the real answer is server-side screenshots at each
viewport. Cloudflare Browser Rendering (renamed Browser Run) fits:
a `BROWSER` Workers binding with `quickAction('screenshot', ...)` and
per-viewport sizes, no API token needed from the Worker.

Observed pricing (checked 2026-12-19, verify before budgeting):
Workers Free includes 10 browser-minutes/day and 1 REST request per
10 seconds; Workers Paid includes 10 browser-hours/month, then
USD 0.09 per browser hour, plus concurrency charges for binding
sessions above 10. Five viewports at a few seconds each is roughly
15-25 browser-seconds per preview, so even the free tier covers a
lab, but it is still a new binding, a new cost surface, and a
different privacy surface (the URL is fetched by Cloudflare's
browser, and screenshots of private URLs would need the same SSRF
guards as the frame check).

Decision: gated until explicitly approved, same as the
`remove_background` Images binding. When approved, screenshot mode
should be a declared processor tool with a daily cap, priced in
credits only if usage exceeds the included allowance.
