import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DESIGN_SYSTEM_CSS } from "../src/design-system";
import { NAVBAR_CSS, navbarHtml } from "../src/navbar";
import { appPage, seasonPage } from "../src/app-page";
import { homePage } from "../src/web";
// Home/trade clients ship as KV assets (/assets/home.js, /assets/trade.js).
const HOME_CLIENT_JS = readFileSync(new URL("../src/home-client.js", import.meta.url), "utf8");
const TRADE_CLIENT_JS = readFileSync(new URL("../src/trade-client.js", import.meta.url), "utf8");

describe("original Ownerz design system", () => {
  it("uses the sampled ownerz.pages.dev palette, no drift colours", () => {
    for (const token of ["#02040a", "#050812", "#0c1220", "#eef3ff", "#7180a2", "rgba(91,112,168,.3)", "rgba(153,176,255,.9)"]) {
      expect(DESIGN_SYSTEM_CSS).toContain(token);
    }
    for (const drift of ["#8fd8ff", "#7dffd4", "#cdb8ff"]) {
      expect(NAVBAR_CSS.toLowerCase()).not.toContain(drift);
    }
  });
  it("keeps the cosmic artwork visible: no opaque overlay crushing it", () => {
    // The butterfly/planet art is the identity. Overlays stay
    // directional and light on the art side; a uniform dark veil
    // (the preview regression: image at opacity .5 under a .92
    // gradient) must not come back on shared surfaces.
    for (const file of ["src/pages.ts", "src/oauth.ts", "src/alt-landings.ts"]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain("rgba(5,7,22,.05)");
      expect(source).not.toContain("rgba(5,7,22,.88) 68%");
      expect(source).not.toContain("rgba(5,7,22,.92)");
    }
  });
  it("v3: blurred ambient butterfly, sharp hero art, sidebar, catalog cards", () => {
    expect(DESIGN_SYSTEM_CSS).toContain("filter:blur(22px)");
    expect(DESIGN_SYSTEM_CSS).toContain(".hero::after");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-sidebar");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-bottomnav");
    expect(DESIGN_SYSTEM_CSS).toContain(".tool-card::before");
    expect(DESIGN_SYSTEM_CSS).toContain("main{width:100%!important;max-width:none!important");
    expect(DESIGN_SYSTEM_CSS).toContain(".hero{position:relative;overflow:hidden;width:100%");
    expect(DESIGN_SYSTEM_CSS).toContain("minmax(205px,1fr)");
    expect(NAVBAR_CSS).toContain(DESIGN_SYSTEM_CSS);
  });
  it("v4: distinct responsive behaviour per breakpoint", () => {
    // Desktop sidebar, laptop narrower, tablet icon rail without
    // bottom nav, mobile compact banner; duplicated sidebar links
    // hide where the top navbar already carries them.
    expect(DESIGN_SYSTEM_CSS).toContain("@media(min-width:1280px)");
    expect(DESIGN_SYSTEM_CSS).toContain("@media(min-width:1024px) and (max-width:1279px)");
    expect(DESIGN_SYSTEM_CSS).toContain("@media(min-width:768px) and (max-width:1023px)");
    expect(DESIGN_SYSTEM_CSS).toContain("@media(max-width:767px)");
    expect(DESIGN_SYSTEM_CSS).not.toContain("nav a:nth-child(n+7)");
    expect(DESIGN_SYSTEM_CSS).toContain("content-visibility:auto");
  });
  it("v5: wider collapsible desktop sidebar, large logo inside, logo by burger when collapsed", () => {
    expect(DESIGN_SYSTEM_CSS).toContain("body{padding-left:272px");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-sidebar{top:0;width:272px");
    expect(DESIGN_SYSTEM_CSS).toContain("html.sidebar-collapsed body{padding-left:0}");
    expect(DESIGN_SYSTEM_CSS).toContain("html.sidebar-collapsed header.brand .brand-logo{display:flex}");
    expect(DESIGN_SYSTEM_CSS).toContain("html.sidebar-collapsed main,html.sidebar-collapsed .shell,html.sidebar-collapsed .wrap{width:calc(100% - 20px)!important;max-width:none!important");
    expect(DESIGN_SYSTEM_CSS).toContain("grid-template-columns:repeat(auto-fill,minmax(196px,1fr))");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-sidebar nav a{font-size:13.5px");
    expect(DESIGN_SYSTEM_CSS).toContain(".tool-card .tool-desc,.home-tool .tool-desc{font-size:14px!important");
    expect(DESIGN_SYSTEM_CSS).toContain(".home-tool-top,.home-tool-meta{font-size:12.5px!important");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand{max-width:1080px;margin-left:auto;margin-right:auto;justify-content:center!important");
    // v8 supersedes the 1080px cluster: wider, content-sized grid,
    // collapsed logo large enough to read the logotype slug, and
    // the wallet pill in its own column so it never overlaps the
    // GitHub link.
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand{box-sizing:border-box;width:100%;max-width:1320px}");
    expect(DESIGN_SYSTEM_CSS).toContain("html.sidebar-collapsed header.brand .brand-logo img{width:196px!important;height:70px!important}");
    expect(DESIGN_SYSTEM_CSS).toContain("grid-template-columns:auto auto minmax(120px,185px) minmax(0,1fr) auto!important");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand .brand-logo,header.brand .credits-pill{flex:none;position:relative}");
    expect(DESIGN_SYSTEM_CSS).toContain('grid-template-areas:"burger logo search nav credits"');
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-sidebar .side-logo img{width:218px");
    const navbar = readFileSync("src/navbar.ts", "utf8");
    expect(navbar).toContain('class="side-logo"');
    expect(navbar).toContain("ownerz_sidebar_collapsed");
  });
  it("v9: medium screens get the mobile pattern, no dead zone", () => {
    // 641-1023px: hamburger visible, drawer with full labels,
    // bottom nav back; the old icon rail hid every section.
    expect(DESIGN_SYSTEM_CSS).toContain("@media(min-width:641px) and (max-width:1023px)");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-burger{display:flex!important;grid-area:burger}");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-sidebar.open{transform:none!important");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-sidebar .side-sec{display:block!important");
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-bottomnav{display:flex!important;position:fixed");
    expect(DESIGN_SYSTEM_CSS).toContain("body{padding-left:0!important;padding-bottom:74px}");
  });

  it("v10: gift-only earn entry, claim and Season 1 in its menu", () => {
    const html = navbarHtml("/");
    // No independent Claim button crowding the navbar.
    expect(html).not.toContain("claim-trial-btn");
    expect(html).not.toContain("Claim free trial credits");
    expect(html).toContain('id="giftBtn"');
    expect(html).toContain('id="giftDot"');
    expect(html).toContain('id="giftClaimItem"');
    expect(html).toContain('<b id="giftClaimTitle">Claim free trial</b>');
    expect(html).toContain('href="/season-1"');
    expect(html).toContain("25 credits · Sepolia testnet · once per wallet");
    // Network purity: in mainnet view the Sepolia trial and Season 1
    // hide entirely instead of naming the other network.
    expect(html).not.toContain("Trial lives on Sepolia");
    expect(html).toContain("25 credits · mainnet · 30 days · once per wallet");
    expect(html).toContain('data-net-only="sepolia" href="/season-1"');
    expect(html).toContain("ownerz:network");
    expect(html).toContain("d.trial_claimed");
    expect(DESIGN_SYSTEM_CSS).toContain(".earn-cluster{grid-area:earn");
    expect(DESIGN_SYSTEM_CSS).toContain('grid-template-areas:"burger logo search nav earn credits"');
    // Gift icon precisely centered: square button, zero padding,
    // block svg auto-margined at every breakpoint.
    expect(DESIGN_SYSTEM_CSS).toContain(".gift-btn{position:relative;width:44px;height:44px;min-width:44px;padding:0;margin:0;line-height:0;display:grid;place-items:center;place-content:center");
    expect(DESIGN_SYSTEM_CSS).toContain(".gift-btn svg{display:block;width:22px;height:22px;margin:auto");
    expect(DESIGN_SYSTEM_CSS).toContain(".gift-btn{width:42px;height:42px;min-width:42px}");
    expect(DESIGN_SYSTEM_CSS).toContain(".gift-btn{width:40px;height:40px;min-width:40px}");
    expect(DESIGN_SYSTEM_CSS).not.toContain(".claim-trial-btn");
  });
  it("v11: minimal headers, details behind disclosure", () => {
    const home = readFileSync("src/web.ts", "utf8") + readFileSync("src/home-client.js", "utf8");
    const app = readFileSync("src/app-page.ts", "utf8");
    const tools = readFileSync("src/tools-explorer.ts", "utf8");
    expect(home).toContain("// Private tools · Mainnet + Sepolia");
    expect(home).toContain("Wallet, not account. Exact price before every charge, signed receipt after.");
    // Trial entry lives in the gift menu only, not the hero.
    expect(home).not.toContain("data-trial-cta");
    expect(app).not.toContain("data-trial-cta");
    expect(home).not.toContain("Claim free trial · Sepolia");
    expect(app).toContain("Free tools run free. Paid tools quote exact credits (~USD estimated) before you run.");
    expect(app).toContain("<summary>Network &amp; pricing</summary>");
    expect(app).not.toContain("no agent required");
    expect(tools).toContain("// Tool registry · Mainnet + Sepolia");
    expect(tools).toContain("33 Ownerz tools, registered on Starknet. Quote before charge.");
    expect(tools).toContain("<summary>Registry &amp; payments</summary>");
    expect(tools).not.toContain("ByteArray manifest URI/endpoint");
  });
  it("v12: verbosity ceilings, caps at payment decision, gift-only trial", () => {
    const words = (html: string) => html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .split(/\s+/).filter(Boolean).length;
    const origin = "https://ownerz.naiamstudio.com";
    // Before this pass: home 2739, app 1387, season 1323 words.
    expect(words(homePage(origin))).toBeLessThan(2300);
    expect(words(appPage(origin))).toBeLessThan(1300);
    expect(words(seasonPage(origin))).toBeLessThan(1250);
    const home = homePage(origin) + HOME_CLIENT_JS;
    const hero = home.slice(home.indexOf('<section class="hero">'), home.indexOf("</section>"));
    expect(hero).not.toContain("Claim free trial");
    expect(hero).not.toContain("USD 10 per intent");
    // Caps + ~USD estimated survive where money is decided.
    expect(home).toContain("Caps USD 10 per intent, USD 20 per account per day, USD 200 global per day");
    expect(home).toContain("~USD 1.25 estimated");
    expect(appPage(origin)).toContain("(~USD estimated)");
    // The one trial entry is the gift menu in the shared navbar.
    expect(navbarHtml("/")).toContain('id="giftClaimItem"');
  });
  it("desktop sidebar shows at least the mobile drawer items", () => {
    // Regression: nth-child(n+7) hid Agents/Tools/etc on desktop only.
    expect(DESIGN_SYSTEM_CSS).not.toContain("nth-child(n+7)");
    const nav = navbarHtml("/");
    for (const label of ["Catalog", "Private agent", "Private chats", "Project Memory", "Expiry Center", "Marketplace", "Season 1", "Agents · ERC-8004", "Tools · ERC-8257", "Free tools", "Pricing", "Developers", "Status", "Support"]) {
      expect(nav).toContain(">" + label + "</a>");
    const sidebar = nav.slice(nav.indexOf('class="ownerz-sidebar"'), nav.indexOf("ownerz-bottomnav"));
    for (const label of ["Media Studio", "Secret Vault", "Blind Relay"]) {
      expect(sidebar).not.toContain(">" + label + "</a>");
    }
    for (const href of ["/media-studio", "/vault", "/blind-relay"]) {
      expect(sidebar).not.toContain('href="' + href + '"');
    }
    const bottom = nav.slice(nav.indexOf("ownerz-bottomnav"));
    expect(bottom.indexOf("Menu")).toBeLessThan(bottom.indexOf("Catalog"));
    expect(nav).toContain('id="navConnect">Connect wallet</button>');
    expect(nav).toContain('id="walletConnectBtn"');
    expect(nav).toContain('id="ownerzSideClose" aria-label="Close menu"');
    expect(nav).toContain('id="ownerzBackdrop"');
    expect(nav).toContain("bd.addEventListener('click',closeDrawer)");
    }
  });

  it("v11: navbar fits its own width, no overlap in narrow wraps", () => {
    // Regression: /marketplace and /blind-relay put the navbar in an
    // 880px wrap; viewport breakpoints assumed full width, so search
    // painted over Home/App/Marketplace and Support/gift/GitHub/
    // MAINNET/credits overlapped. Container queries adapt to the
    // header's real width; pageShell keeps the navbar out of .wrap.
    expect(DESIGN_SYSTEM_CSS).toContain(".ownerz-navwrap{container-type:inline-size;position:sticky;top:0;z-index:60;width:100%}");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand{width:100%!important;max-width:none!important");
    expect(DESIGN_SYSTEM_CSS).toContain("@container (max-width:1420px)");
    expect(DESIGN_SYSTEM_CSS).toContain("@container (max-width:1100px)");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand:has(.nav-connect:not([hidden]))");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand nav.nav{min-width:0;overflow:hidden");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand button{width:auto;margin-top:0}");
    const navbar = readFileSync("src/navbar.ts", "utf8");
    expect(navbar).toContain('class="ownerz-navwrap"');
    const shell = readFileSync("src/payment-links.ts", "utf8");
    expect(shell).toContain('<body>${navbarHtml(active)}<div class="wrap${options.wide ? " wrap-wide" : ""}">');
    expect(shell).not.toContain('<div class="wrap">${navbarHtml(active)}');
    // Marketplace search: input flexes, button stays its own width.
    const market = readFileSync("src/marketplace.ts", "utf8") + readFileSync("assets/marketplace-extend.js", "utf8");
    expect(market).toContain('class="mp-search"');
    expect(market).toContain(".mp-search input{flex:1 1 auto;min-width:0;width:auto;margin:0");
    expect(market).toContain(".mp-search button{flex:none;width:auto;margin:0}");
    // Blind Relay buttons: dark text on the light button, never white.
    const blind = readFileSync("src/blind-relay.ts", "utf8");
    expect(blind).toContain(".br button{width:auto;margin-top:12px;padding:13px 18px;background:#eef3ff;color:#050812");
    expect(blind).toContain(".br button:disabled{background:#8fa0c4;color:#050812");
  });
  it("sidebar alignment is identical on every route, never centered by page nav CSS", () => {
    // Regression (owner, 2026-12-23): /pricing, /developers, /status
    // and /support showed sidebar links centered ("align middle")
    // while home showed them left/full-width. pages.ts carries a
    // generic `nav{align-items:center;justify-content:flex-end}`
    // rule that leaked into the sidebar <nav>; measured at 1440px
    // the first link sat at x=93/w=92 there vs x=20/w=237 on home,
    // with line-height 21.6px/font-weight 600 vs normal/400. The
    // shared sidebar rules now pin alignment, line-height and
    // weight so no page-level nav rule can move it.
    expect(DESIGN_SYSTEM_CSS).toContain(
      ".ownerz-sidebar nav{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;flex-wrap:nowrap;gap:2px}",
    );
    expect(DESIGN_SYSTEM_CSS).toContain("line-height:normal;text-align:left}");
    expect(DESIGN_SYSTEM_CSS).toContain("font-weight:400;line-height:normal;letter-spacing:.14em;text-transform:uppercase;text-align:left");
    expect(DESIGN_SYSTEM_CSS).toContain(
      ".ownerz-bottomnav{align-items:stretch;justify-content:flex-start;flex-wrap:nowrap;gap:0;line-height:normal}",
    );
  });
  it("tiny screens: butterfly mark only, larger and crisp, compact bar", () => {
    // Owner (2026-12-24): the squeezed wordmark looked ugly on very
    // small screens. 480px and below shows only the original
    // butterfly favicon mark at 42px in a 54px bar; tap targets
    // stay 44px and larger screens keep the full logotype.
    const html = navbarHtml("/");
    expect(html).toContain('class="brand-wordmark"');
    expect(html).toContain('class="brand-mark" src="/assets/ownerz-butterfly-favicon-192.png" width="192" height="192"');
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand .brand-mark{display:none}");
    expect(DESIGN_SYSTEM_CSS).toContain("@media(max-width:480px){\n header.brand{min-height:54px!important");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand .brand-wordmark{display:none!important}");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand .brand-logo img.brand-mark,header.brand:has(.nav-connect:not([hidden])) .brand-logo img.brand-mark{display:block!important;width:42px!important;height:42px!important;object-fit:contain}");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand .gift-btn{width:44px;height:44px;min-width:44px;min-height:44px}");
    expect(DESIGN_SYSTEM_CSS).toContain("header.brand .credits-pill{min-height:44px");
  });
  it("ships inside the shared navbar CSS for every route", () => {
    expect(NAVBAR_CSS).toContain(DESIGN_SYSTEM_CSS);
    expect(NAVBAR_CSS).toContain("header.brand{position:sticky;top:0");
  });
});
