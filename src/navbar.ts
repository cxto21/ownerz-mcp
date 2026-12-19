// Layer rule: navbar is product navigation only. Capabilities such as
// payment links and soulbound badges are tools in the /app catalog, never
// navbar items.
// Single shared navbar for every Ownerz route. Identical logo, links and
// sticky glass treatment everywhere; only the active link differs.
export const NAVBAR_LINKS = [
  ["/", "Home"],
  ["/app", "App"],
  ["/pricing", "Pricing"],
  ["/developers", "Developers"],
  ["/status", "Status"],
  ["/support", "Support"],
] as const;

export const NAVBAR_CSS = `
header.brand{position:sticky;top:10px;z-index:60;display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:nowrap;padding:10px 16px;border:1px solid rgba(143,216,255,.38);border-radius:18px;background:linear-gradient(145deg,rgba(16,24,68,.52),rgba(6,10,34,.42));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 18px 50px rgba(0,0,0,.35),inset 0 1px 0 rgba(238,242,255,.16)}
header.brand .brand-logo{display:flex;align-items:center;flex:none}
header.brand img{width:min(190px,44vw);height:auto;object-fit:contain}
header.brand nav.nav{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;margin-left:auto}
header.brand nav.nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#b8c3e8;text-decoration:none;font-weight:600;border-radius:999px;padding:9px 12px;border:1px solid transparent;white-space:nowrap}
header.brand nav.nav a:hover,header.brand nav.nav a[aria-current="page"]{background:rgba(143,216,255,.14);border-color:rgba(143,216,255,.35);color:#fff}
@media(max-width:760px){header.brand{top:8px;padding:8px 12px;border-radius:16px}header.brand img{width:118px}header.brand nav.nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}header.brand nav.nav::-webkit-scrollbar{display:none}header.brand nav.nav a{padding:8px 9px;font-size:10px}}
/* Long hashes/addresses never overflow their card, on any route. */
code,.mono,.hash,.address{overflow-wrap:anywhere;word-break:break-word}
.card,.table-wrap,td{min-width:0}
.contract-address{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;margin:10px 0}
.contract-address code{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:12px;line-height:1.5;overflow-wrap:anywhere;word-break:break-all;flex:1 1 220px;min-width:0}
.copy-btn{flex:none;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;letter-spacing:.14em;text-transform:uppercase;padding:7px 12px;border-radius:999px;border:1px solid rgba(143,216,255,.4);background:rgba(143,216,255,.10);color:#dbe4ff;cursor:pointer}
.copy-btn:hover{background:rgba(143,216,255,.22)}
`;

export function navbarHtml(activePath: string, logoUrl = "/assets/ownerz_logotype.webp?v=0.16.0"): string {
  const links = NAVBAR_LINKS.map(([href, label]) =>
    `<a href="${href}"${href === activePath ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");
  return `<header class="brand"><a class="brand-logo" href="/" aria-label="Ownerz home"><img src="${logoUrl}" width="900" height="324" alt="Ownerz"></a><nav class="nav" aria-label="Ownerz">${links}</nav></header>`;
}

export const COPY_SCRIPT = `<script>document.addEventListener('click',function(e){var b=e.target.closest('[data-copy]');if(!b)return;navigator.clipboard&&navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){var t=b.textContent;b.textContent='Copied';setTimeout(function(){b.textContent=t},1600)}).catch(function(){})});</script>`;
