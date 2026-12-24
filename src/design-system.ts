// Ownerz design system: the original ownerz.pages.dev aesthetic
// (github.com/cxto21/ownerz), restored as the single component layer.
// Palette sampled from the original stylesheet; no invented colours:
// deep navy canvas, periwinkle accent, square corners, hairline
// borders, quiet glass. Subtraction rules from the design_taste
// skill apply inside this aesthetic, never instead of it.
export const OWNERZ_TOKENS_CSS = `
:root{
--canvas:#02040a;--raised:#050812;--raised-higher:#0c1220;--bg-raised:#080d19;--bg-deep:#050812;
--hairline:rgba(91,112,168,.3);--line:rgba(91,112,168,.3);--line-subtle:rgba(91,112,168,.1);
--text-primary:#eef3ff;--text-secondary:rgba(210,221,247,.68);--text-muted:#7180a2;
--accent:rgba(153,176,255,.9);--accent-pressed:#c84d25;--accent-glow:rgba(112,145,255,.34);
--error:#ffb4ab;--pending:#fbbf24;
--font-display:"Orbitron","Rajdhani","Arial Narrow",sans-serif;
--font-body:"Inter","Helvetica Neue",Arial,sans-serif;
--font-mono:"IBM Plex Mono","Space Mono",ui-monospace,monospace;
--gut:clamp(20px,5vw,72px);
}
body{background-color:var(--canvas);color:var(--text-primary);font-family:var(--font-body);-webkit-font-smoothing:antialiased}
::selection{background:rgba(112,145,255,.3);color:#eef3ff}
`;

// Minimal necessary components, faithful to the original: square
// corners (0-2px), hairline borders, transparent buttons that light
// periwinkle on hover, one glass card treatment, mono only for
// labels/data. Selectors are deliberately specific so this layer
// wins over per-page drift without !important everywhere.
export const OWNERZ_COMPONENTS_CSS = `
/* Buttons */
button,.btn,a.btn,.cta{border-radius:2px}
button:not(.credits-pill):not(.wallet-x){font-family:var(--font-mono)}
/* Cards and panels: one quiet glass, square, hairline */
.card,.panel,.plan,.tool-card,.agent-card,.wallet-card,.modal-card,.popup-card,section.card{
background:rgba(5,8,18,.45);border:1px solid rgba(91,112,168,.25);border-radius:0;
box-shadow:0 0 40px rgba(112,145,255,.08);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
/* Inputs */
input,select,textarea{background:rgba(0,0,0,.5);border:1px solid var(--hairline);color:var(--text-primary);border-radius:0}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent)}
input::placeholder,textarea::placeholder{color:var(--text-muted)}
/* Headings: display face, tight tracking, uppercase like the original */
h1,h2{font-family:var(--font-display);letter-spacing:-.025em}
/* Links */
a{color:var(--accent)}
/* Focus visible, one accent */
:focus-visible{outline:1px solid var(--accent);outline-offset:2px}
@media(prefers-reduced-motion:reduce){*{animation-duration:.01ms!important;transition-duration:.01ms!important}}
`;


// Preview v3 integrated (owner-approved direction): catalog-first,
// compact top bar, responsive sidebar, distinctive cards. Ambient
// background is the wide cosmic butterfly scaled up and blurred;
// the hero/head keeps the same artwork sharp and clear on the
// right, masked so text never sits on the art. Original palette
// and assets only; typographies are loaded by each page head
// (Orbitron / Inter / IBM Plex Mono) and enforced here.
export const OWNERZ_V3_CSS = `
html{background:#02040a}
body{position:relative;isolation:isolate;background:#02040a!important}
body::before{content:"";position:fixed;inset:-70px;z-index:-2;background:url("/assets/ownerz_cosmic_background.png?v=0.32.25") center 30%/cover no-repeat;filter:blur(34px) saturate(1.35) brightness(1.02);transform:scale(1.12);pointer-events:none}
body::after{content:"";position:fixed;inset:0;z-index:-1;background:linear-gradient(90deg,rgba(2,4,10,.60) 0%,rgba(2,4,10,.36) 52%,rgba(2,4,10,.16) 100%),linear-gradient(180deg,rgba(2,4,10,.10),rgba(2,4,10,.52) 88%);pointer-events:none}
h1,h2,h3,.tool-title{font-family:var(--font-display);text-transform:uppercase}
.tag,.kick,.badge,.filters button,.credits-pill{font-family:var(--font-mono)}
/* Hero/head: sharp butterfly art, clear, right side only */
main{width:100%!important;max-width:none!important;margin:0!important;padding:12px 18px 56px!important}
.ownerz-footer{max-width:none!important;margin-left:18px!important;margin-right:18px!important}
/* Wide banner hero: full content width, sharp butterfly right */
.hero{position:relative;overflow:hidden;width:100%;max-width:none!important;min-height:148px;display:flex;flex-direction:column;justify-content:center;border:1px solid rgba(91,112,168,.3);border-radius:2px;background:rgba(5,8,18,.42);padding:20px 26px!important;margin:10px 0 12px!important}
.hero::after{content:"";position:absolute;top:0;right:0;bottom:0;width:min(58%,900px);background:url("/assets/ownerz_cosmic_background.png?v=0.32.25") 72% 34%/cover no-repeat;-webkit-mask-image:linear-gradient(90deg,transparent,#000 34%);mask-image:linear-gradient(90deg,transparent,#000 34%);pointer-events:none}
.hero>*{position:relative;z-index:1;max-width:760px}
.hero h1{font-size:clamp(30px,3.6vw,46px)!important;line-height:1.04!important;margin:4px 0 8px!important}
.hero p{font-size:15.5px!important;line-height:1.5!important;margin:0!important;max-width:68ch}
.hero .intro-replay{position:absolute!important;right:16px;bottom:14px;z-index:2;width:auto!important;min-height:38px!important;padding:8px 12px!important;background:rgba(5,8,18,.72)!important}
/* Compact top bar */
header.brand{top:0!important;padding:6px 14px!important;border-radius:0!important;background:rgba(2,4,10,.88)!important;min-height:56px}
header.brand img{width:138px!important;height:42px!important;object-fit:contain}
.ownerz-burger{display:none;background:none;border:1px solid rgba(91,112,168,.45);color:#eef3ff;border-radius:2px;width:44px;height:44px;min-width:44px;min-height:44px;padding:0;cursor:pointer;flex:none;align-items:center;justify-content:center}.ownerz-burger-icon{display:block;width:22px;height:22px;margin:auto;flex:none}.ownerz-bottomnav .ownerz-burger-icon{width:20px;height:20px}
/* Sidebar: specific on desktop, drawer on mobile */
.ownerz-sidebar{position:fixed;left:0;top:56px;bottom:0;width:232px;overflow-y:auto;background:rgba(5,8,18,.92);backdrop-filter:blur(18px);border-right:1px solid rgba(91,112,168,.3);padding:18px 16px 30px;z-index:55;scrollbar-width:thin;line-height:normal;text-align:left}
.ownerz-sidebar .side-sec{padding:0 0 16px;margin:0 0 16px;border-bottom:1px solid rgba(91,112,168,.2)}
.ownerz-sidebar .side-kick{font-family:var(--font-mono);color:rgba(153,176,255,.95);font-size:10px;letter-spacing:.28em;text-transform:uppercase;margin:0 0 10px}
/* Explicit alignment: page-level generic nav rules with
   align-items:center / justify-content:flex-end (pages.ts) must
   never center the sidebar links; identical on every route. */
.ownerz-sidebar nav{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;flex-wrap:nowrap;gap:2px}
.ownerz-sidebar nav a{color:rgba(210,221,247,.8);text-decoration:none;font-family:var(--font-mono);font-size:11px;font-weight:400;line-height:normal;letter-spacing:.14em;text-transform:uppercase;text-align:left;padding:9px 10px;border:1px solid transparent;border-radius:2px}
.ownerz-sidebar nav a:hover{color:#fff;border-color:rgba(91,112,168,.4)}
.ownerz-sidebar nav a[aria-current="page"]{color:#fff;background:rgba(112,145,255,.13);border-color:rgba(153,176,255,.55);box-shadow:inset 3px 0 0 rgba(153,176,255,.95)}
.ownerz-sidebar .side-row{display:flex;justify-content:space-between;gap:12px;font-family:var(--font-mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#7180a2;padding:5px 0}
.ownerz-sidebar .side-row strong{color:#eef3ff}
.ownerz-sidebar .side-note{color:#9fb0d4;font-size:12.5px;line-height:1.55;margin:8px 0 0}
.ownerz-bottomnav{display:none}
@media(min-width:901px){body{padding-left:232px}}
@media(max-width:1100px) and (min-width:901px){.ownerz-sidebar{width:214px}body{padding-left:214px}}
@media(max-width:900px){
 .ownerz-burger{display:flex}header.brand nav.nav{display:none!important}header.brand img{width:104px!important}header.brand{grid-template-columns:auto auto minmax(0,1fr) auto!important;grid-template-areas:"burger logo nav credits"!important}.ownerz-burger{grid-area:burger}
 .ownerz-sidebar{top:0;width:min(320px,86vw);transform:translateX(-105%);transition:transform .2s;z-index:95;background:#050812;padding-top:20px}
 .ownerz-sidebar.open{transform:none;box-shadow:24px 0 60px rgba(0,0,0,.55)}
 body{padding-bottom:74px}
 main{padding:10px 12px 64px!important}.hero{min-height:132px;padding:16px!important}.hero .tag{letter-spacing:.18em!important}.hero .intro-replay{display:none!important}.hero::after{width:72%;opacity:.9}
 .hero>*{max-width:88%}.hero h1{margin-top:0!important;font-size:30px!important}.hero p{font-size:14px!important}
 .ownerz-bottomnav{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:70;background:rgba(5,8,18,.97);backdrop-filter:blur(16px);border-top:1px solid rgba(91,112,168,.32);padding:6px 4px calc(6px + env(safe-area-inset-bottom))}
 .ownerz-bottomnav a,.ownerz-bottomnav button{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;color:rgba(210,221,247,.72);text-decoration:none;background:none;border:0;font-size:16px;cursor:pointer;padding:4px 0;font-family:var(--font-mono)}
 .ownerz-bottomnav span{font-size:10px;letter-spacing:.08em;text-transform:uppercase}
 .ownerz-bottomnav a[aria-current="page"]{color:#fff}
}
/* Distinctive catalog cards, denser grid */
.tool-grid{grid-template-columns:repeat(auto-fill,minmax(205px,1fr))!important;gap:9px!important;margin-top:10px!important}
.tool-card{position:relative;overflow:hidden;background:linear-gradient(160deg,rgba(12,18,32,.94),rgba(5,8,18,.94))!important;border:1px solid rgba(91,112,168,.3)!important;border-radius:2px!important}
.tool-card::before{content:"";position:absolute;left:0;top:0;width:38%;height:2px;background:rgba(153,176,255,.95)}
.tool-card::after{content:"";position:absolute;right:-16px;bottom:-20px;width:82px;height:82px;background:url("/assets/ownerz-butterfly.webp") center/contain no-repeat;opacity:.10;pointer-events:none}
.tool-card:hover{border-color:rgba(153,176,255,.75)!important;box-shadow:0 14px 34px rgba(0,0,0,.35)}
@media(max-width:640px){.tool-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:9px!important}}
`;

// Responsive audit pass (v0.32.62): distinct behaviour per
// breakpoint instead of one layout shrinking. Desktop keeps the
// specific sidebar, laptop narrows it, tablet becomes an icon
// rail with no bottom nav, mobile compacts the banner and the
// catalog controls so tools start higher, small phones tighten
// cards. Duplication removed: sidebar workspace links that the
// top navbar already carries hide on desktop/tablet (the mobile
// drawer keeps them, where the top nav is hidden).
export const OWNERZ_V4_CSS = `
/* Performance: cheaper ambient blur, no per-card backdrop filter
   (cards are already near-solid), offscreen cards skip rendering */
body::before{filter:blur(22px) saturate(1.3) brightness(1.02)}
.tool-card,.home-tool{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;content-visibility:auto;contain-intrinsic-size:auto 124px}
/* Card header/meta never wrap into broken words */
.home-tool-top,.home-tool-meta{flex-wrap:nowrap!important;white-space:nowrap}
.home-tool-top>span:first-child{overflow:hidden;text-overflow:ellipsis}
.home-tool-top b{white-space:nowrap}
.home-tool-top{font-size:8.5px!important;letter-spacing:.05em!important;gap:6px!important}
/* Catalog controls: search shrinks, filters scroll with a fade */
.home-controls input{flex:0 1 230px!important;width:auto!important;min-width:150px}
.home-filters{-webkit-mask-image:linear-gradient(90deg,#000 92%,transparent);mask-image:linear-gradient(90deg,#000 92%,transparent)}
@media(min-width:1280px){
 .ownerz-sidebar{width:208px}body{padding-left:208px}
 main{padding:8px 14px 48px!important}
 header.brand{min-height:52px;padding:5px 12px!important}
 header.brand img{width:128px!important;height:38px!important}
 .hero{min-height:128px;padding:16px 22px!important;margin:8px 0 10px!important}
 .hero h1{font-size:clamp(34px,3vw,42px)!important}
 .home-grid,.tool-grid{grid-template-columns:repeat(auto-fill,minmax(196px,1fr))!important;gap:8px!important}
 .home-tool{min-height:118px!important}
}
@media(min-width:1600px){
 main{padding:10px 20px 56px!important}
 .home-grid,.tool-grid{grid-template-columns:repeat(auto-fill,minmax(212px,1fr))!important}
}
@media(min-width:1024px) and (max-width:1279px){
 .ownerz-sidebar{width:188px;padding:14px 12px 24px}body{padding-left:188px}
 .ownerz-sidebar .side-note{font-size:12px}
 main{padding:8px 12px 44px!important}
 header.brand{min-height:52px;padding:5px 12px!important}
 header.brand img{width:120px!important;height:36px!important}
 header.brand nav.nav a{padding:8px 7px!important;letter-spacing:.08em}
 .hero{min-height:122px;padding:15px 20px!important;margin:8px 0 10px!important}
 .hero h1{font-size:34px!important}.hero p{font-size:14.5px!important}
 .home-catalog-head{flex-wrap:wrap!important}
 .home-grid,.tool-grid{grid-template-columns:repeat(auto-fill,minmax(192px,1fr))!important;gap:8px!important}
 .home-tool{min-height:116px!important}
}
/* Tablet: icon rail, no burger, no bottom nav, one-row controls */
@media(min-width:768px) and (max-width:1023px){
 body{padding-left:64px;padding-bottom:0!important}
 .ownerz-burger{display:none!important}
 .ownerz-bottomnav{display:none!important}
 header.brand{grid-template-columns:auto minmax(0,1fr) auto!important;grid-template-areas:"logo nav credits"!important;min-height:52px;padding:5px 12px!important}
 header.brand nav.nav{display:none!important}
 header.brand img{width:118px!important;height:36px!important}
 .ownerz-sidebar{top:52px;width:64px;transform:none!important;padding:14px 8px 24px;z-index:55}
 .ownerz-sidebar .side-sec{border-bottom:0;padding:0;margin:0}
 .ownerz-sidebar .side-sec:not(:first-child){display:none}
 .ownerz-sidebar .side-kick{display:none}
 .ownerz-sidebar nav a{font-size:0;text-align:center;padding:11px 0;letter-spacing:0}
 .ownerz-sidebar nav a::first-letter{font-size:14px;font-family:var(--font-display)}
 main{padding:8px 12px 44px!important}
 .hero{min-height:116px;padding:14px 18px!important;margin:8px 0 10px!important}
 .hero>*{max-width:72%}
 .hero h1{font-size:30px!important}.hero p{font-size:14px!important}
 .hero .intro-replay{display:none!important}
 .home-catalog-head{flex-direction:row!important;align-items:center!important;flex-wrap:wrap!important}
 .home-controls{width:auto!important;flex:1;flex-wrap:nowrap!important;justify-content:flex-end!important}
 .home-controls input{flex:0 0 180px!important}
 .home-grid,.tool-grid{grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:8px!important}
 .home-tool{min-height:114px!important}
}
/* Mobile: compact banner, tools start higher */
@media(max-width:767px){
 header.brand{min-height:52px;padding:5px 10px!important}
 header.brand img{width:96px!important;height:34px!important}
 .ownerz-burger{width:44px;height:44px}
 main{padding:8px 10px 60px!important}
 .hero{min-height:0!important;padding:14px!important;margin:8px 0 10px!important}
 .hero::after{width:58%;opacity:.72}
 .hero>*{max-width:100%}
 .hero .tag{font-size:8.5px!important;letter-spacing:.11em!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 .hero h1{font-size:27px!important;line-height:1.08!important;margin:4px 0 6px!important}
 .hero p{font-size:13.5px!important;line-height:1.45!important;max-width:34ch}
 .home-catalog-head{flex-direction:column!important;align-items:stretch!important;gap:8px!important;margin:0 0 8px!important}
 .home-catalog-head h2{font-size:19px!important}
 .home-catalog-head p{font-size:12.5px!important}
 .home-controls{width:100%!important;flex-wrap:nowrap!important;gap:6px!important}
 .home-controls input{flex:1 1 52%!important;min-width:0;width:auto!important;min-height:42px!important}
 .home-filters{flex:1 1 48%;min-width:0}
 .home-filters button{min-height:42px!important;padding:8px 10px!important}
 .home-grid,.tool-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:8px!important}
 .home-tool{min-height:112px!important;padding:10px!important;gap:5px!important}
 .home-tool strong{font-size:11.5px!important}
 .home-tool .tool-desc{font-size:11.5px!important}
 .home-tool-top,.home-tool-meta{font-size:8.5px!important;letter-spacing:.06em!important}
}
@media(max-width:380px){
 .home-grid,.tool-grid{gap:7px!important}
 .home-tool{padding:9px!important;min-height:108px!important}
 .hero h1{font-size:25px!important}
 header.brand .credits-pill{padding:7px 8px!important;font-size:11px!important}
}
`;

// Collapsible desktop sidebar: wider, flush with the body, large
// Ownerz logo inside it. Collapsing hides the sidebar entirely and
// the logo returns to the top bar beside the hamburger. Tablet
// keeps its icon rail; mobile keeps the drawer + bottom nav.
export const OWNERZ_V5_CSS = `
.ownerz-sidebar .side-logo{display:block;padding:2px 2px 16px;margin:0 0 16px;border-bottom:1px solid rgba(91,112,168,.25)}
.ownerz-sidebar .side-logo img{width:218px;max-width:100%;height:auto;object-fit:contain;display:block}
@media(min-width:1024px){
 body{padding-left:272px;transition:padding-left .22s ease}
 .ownerz-sidebar{top:0;width:272px;padding:20px 18px 30px;z-index:65;transition:transform .22s ease}
 .ownerz-burger{display:flex}
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto!important;grid-template-areas:"burger logo nav credits"!important}
 header.brand .brand-logo{display:none}
 main{padding:8px 10px 48px!important}
 .ownerz-footer{margin-left:10px!important;margin-right:10px!important}
 html.sidebar-collapsed body{padding-left:0}
 html.sidebar-collapsed .ownerz-sidebar{transform:translateX(-105%)}
 html.sidebar-collapsed header.brand .brand-logo{display:flex}
 /* Collapsed purpose: body truly uses all desktop space. Page shells
    that cap at 1120px widen too, so auto-fill catalog grids gain
    columns instead of leaving the freed sidebar width empty. */
 html.sidebar-collapsed main,html.sidebar-collapsed .shell,html.sidebar-collapsed .wrap{width:calc(100% - 20px)!important;max-width:none!important;margin-left:auto!important;margin-right:auto!important}
 html.sidebar-collapsed .ownerz-footer{max-width:none!important;margin-left:10px!important;margin-right:10px!important}
}
@media(min-width:1440px){
 body{padding-left:288px}
 .ownerz-sidebar{width:288px;padding:22px 20px 32px}
 .ownerz-sidebar .side-logo img{width:232px}
 html.sidebar-collapsed body{padding-left:0}
}
@media(max-width:1023px){
 .ownerz-sidebar .side-logo img{width:196px}
}
@media(min-width:768px) and (max-width:1023px){
 .ownerz-sidebar .side-logo{display:none}
}
`;


// Readability pass: 11px desktop text is below a comfortable floor.
// Secondary/meta text sits at 13-14px, card titles 15px, body 16px;
// grid column sizing is unchanged so density/columns are preserved,
// with slightly taller cards compensated by tighter hero spacing.
export const OWNERZ_V6_CSS = `
@media(min-width:1024px){
 body{font-size:16px}
 header.brand nav.nav a{font-size:13px!important;letter-spacing:.1em}
 header.brand .credits-pill{font-size:13px!important}
 header.brand .net-tag{font-size:11px!important}
 .ownerz-sidebar .side-kick{font-size:12.5px}
 .ownerz-sidebar nav a{font-size:13.5px;padding:10px}
 .ownerz-sidebar .side-row{font-size:13px}
 .ownerz-sidebar .side-note{font-size:14px;line-height:1.6}
 .tag,.kick{font-size:12.5px!important}
 .small{font-size:14px!important;line-height:1.6}
 .badge{font-size:12.5px!important}
 label{font-size:13px!important}
 button,.filters button,.home-filters button{font-size:13px!important}
 .tool-card .tool-title,.home-tool strong{font-size:15px!important;line-height:1.35}
 .tool-card .tool-desc,.home-tool .tool-desc{font-size:14px!important;line-height:1.45}
 .home-tool-top,.home-tool-meta{font-size:12.5px!important;letter-spacing:.06em!important}
 .meta span{font-size:12.5px!important}.meta strong{font-size:15px!important}
 .ownerz-footer p{font-size:14px}
 .wallet-sub,.wallet-row{font-size:14px}
 .home-tool{min-height:124px!important}
 .hero{padding-top:14px!important;padding-bottom:14px!important}
}
@media(max-width:1023px){
 .tool-card .tool-desc,.home-tool .tool-desc{font-size:13px!important}
 .home-tool-top,.home-tool-meta{font-size:11px!important}
 .small{font-size:14px!important}
}
`;

// Centered navbar cluster: logo/search/nav/wallet grouped close in
// the middle instead of spread edge to edge with dead distance.
export const OWNERZ_V7_CSS = `
header.brand{max-width:1080px;margin-left:auto;margin-right:auto;justify-content:center!important;column-gap:16px!important}
.nav-search{grid-area:search;display:flex;align-items:center}
.nav-search input{width:185px;min-height:42px;padding:9px 13px;border-radius:2px;border:1px solid rgba(91,112,168,.45);background:rgba(5,8,18,.72);color:#eef3ff;font-size:14px}
.nav-search input::placeholder{color:#8fa0c4}
@media(min-width:1024px){
 header.brand{grid-template-columns:auto auto auto auto auto!important;grid-template-areas:"burger logo search nav credits"!important}
 header.brand nav.nav{justify-content:center}
 header.brand .credits-pill{justify-self:start}
 header.brand nav.nav a{padding:8px 7px!important}
}
@media(min-width:1024px) and (max-width:1399px){.nav-search input{width:165px}header.brand{column-gap:10px!important}header.brand nav.nav a{padding:8px 7px!important}}
@media(min-width:1024px) and (max-width:1199px){.nav-search input{width:145px}header.brand nav.nav a{font-size:12.5px!important;padding:8px 5px!important}}
@media(max-width:1023px){
 header.brand{grid-template-columns:auto auto auto!important;grid-template-areas:"burger logo credits"!important;justify-content:center!important;column-gap:12px!important}
 .nav-search{display:none!important}
 header.brand .credits-pill{justify-self:start}
}
.home-tool-top,.home-tool-meta{letter-spacing:.02em!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;
// Collapsed-navbar fix: the centered 1080px cluster was narrower
// than its intrinsic content (burger + logo + search + nav +
// GitHub + wallet pill), so the grid overflowed and the MAINNET
// pill painted over the GitHub link. The cluster now sizes to its
// content with shrinkable search/nav columns, and the collapsed
// logo is large enough that the "Post Quantum Sovereign" slug in
// the logotype stays readable beside the hamburger.
export const OWNERZ_V8_CSS = `
header.brand{box-sizing:border-box;width:100%;max-width:1320px}
header.brand .brand-logo,header.brand .credits-pill{flex:none;position:relative}
header.brand nav.nav{min-width:0}
header.brand .credits-pill{z-index:1}
@media(min-width:1024px){
 header.brand{grid-template-columns:auto auto minmax(120px,185px) minmax(0,1fr) auto!important;min-height:64px}
 .nav-search input{width:100%}
 html.sidebar-collapsed header.brand{min-height:78px}
 html.sidebar-collapsed header.brand .brand-logo img{width:196px!important;height:70px!important}
}
@media(min-width:1024px) and (max-width:1279px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto!important;grid-template-areas:"burger logo nav credits"!important;column-gap:10px!important}
 .nav-search{display:none!important}
 html.sidebar-collapsed header.brand .brand-logo img{width:180px!important;height:65px!important}
 header.brand nav.nav a{font-size:12px!important;padding:8px 5px!important;letter-spacing:.07em}
}
@media(max-width:1023px){
 header.brand{max-width:none;min-height:68px;grid-template-columns:auto auto auto!important;justify-content:space-between!important;column-gap:10px!important}
 header.brand .brand-logo img{width:158px!important;height:57px!important}
 header.brand .credits-pill{margin-left:auto}
}
@media(max-width:640px){
 header.brand{min-height:64px;padding:5px 8px!important;column-gap:7px!important}
 header.brand .brand-logo img{width:140px!important;height:50px!important}
 header.brand .credits-pill{padding:7px 8px!important;gap:5px!important;font-size:12px!important}
 header.brand .net-tag{font-size:10px!important;padding:3px 5px!important;letter-spacing:.08em}
 header.brand #creditsBal{min-width:0}
}
@media(max-width:420px){
 header.brand .brand-logo img{width:122px!important;height:44px!important}
 .ownerz-burger{width:44px;height:44px}
 header.brand .credits-pill{padding:6px 7px!important;gap:4px!important}
}
`;
// Medium screens behave like mobile (owner correction): the tablet
// icon rail was a dead zone — burger and bottom nav hidden, top nav
// hidden, and its section selector hid every sidebar section because
// the side logo is the aside's first child. 641-1023px now gets the
// mobile pattern: visible hamburger, slide-in drawer with full
// labels, bottom nav, logo and wallet pill always reachable.
export const OWNERZ_V9_CSS = `
@media(min-width:641px) and (max-width:1023px){
 body{padding-left:0!important;padding-bottom:74px}
 .ownerz-burger{display:flex!important;grid-area:burger}
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto!important;grid-template-areas:"burger logo nav credits"!important;justify-content:space-between!important}
 header.brand nav.nav{display:none!important}
 header.brand .brand-logo{display:flex!important}
 .ownerz-sidebar{top:0!important;width:min(320px,86vw)!important;transform:translateX(-105%)!important;transition:transform .2s;z-index:95;background:#050812;padding:20px 16px 30px!important}
 .ownerz-sidebar.open{transform:none!important;box-shadow:24px 0 60px rgba(0,0,0,.55)}
 .ownerz-sidebar .side-logo{display:block!important}
 .ownerz-sidebar .side-sec{display:block!important;border-bottom:1px solid rgba(91,112,168,.2);padding:0 0 16px;margin:0 0 16px}
 .ownerz-sidebar .side-kick{display:block!important}
 .ownerz-sidebar nav a{display:block!important;font-size:13px!important;text-align:left;padding:10px;letter-spacing:.12em}
 .ownerz-sidebar nav a::first-letter{font-size:13px}
 .ownerz-bottomnav{display:flex!important;position:fixed;left:0;right:0;bottom:0;z-index:70;background:rgba(5,8,18,.97);backdrop-filter:blur(16px);border-top:1px solid rgba(91,112,168,.32);padding:6px 4px calc(6px + env(safe-area-inset-bottom))}
 .ownerz-bottomnav a,.ownerz-bottomnav button{flex:1;display:flex;flex-direction:column;align-items:center;gap:2px;color:rgba(210,221,247,.72);text-decoration:none;background:none;border:0;font-size:16px;cursor:pointer;padding:4px 0;font-family:var(--font-mono)}
 .ownerz-bottomnav span{font-size:10px;letter-spacing:.08em;text-transform:uppercase}
 .ownerz-bottomnav a[aria-current="page"]{color:#fff}
 main{padding:10px 14px 64px!important}
}
@media(min-width:1024px) and (max-width:1280px){
 .ownerz-burger{display:flex!important}
 header.brand .brand-logo{display:flex}
 html:not(.sidebar-collapsed) header.brand .brand-logo{display:none}
}
`;

// Earn entry point in the sticky header (owner request): one gift
// button only, no independent Claim button crowding the navbar. Its
// menu offers Claim trial and Season 1; the badge dot and the claim
// item hide once the Sepolia trial is claimed (session
// trial_claimed), while Season 1 stays reachable. Trial stays
// Sepolia-only and is labeled as such.
export const OWNERZ_V10_CSS = `
.earn-cluster{grid-area:earn;display:flex;align-items:center;justify-content:center;align-self:center;flex:none;position:relative;z-index:2}
.gift-wrap{position:relative;flex:none;display:flex;align-items:center;justify-content:center}
.gift-btn{position:relative;width:44px;height:44px;min-width:44px;padding:0;margin:0;line-height:0;display:grid;place-items:center;place-content:center;align-items:center;justify-items:center;box-sizing:border-box;border-radius:2px;border:1px solid rgba(153,176,255,.65);background:rgba(112,145,255,.14);color:#dbe6ff;cursor:pointer}
.gift-btn:hover{background:rgba(112,145,255,.26);color:#fff}
.gift-btn svg{display:block;width:22px;height:22px;margin:auto;flex:none}
.gift-dot[hidden],.gift-menu a[hidden]{display:none!important}
.gift-dot{position:absolute;top:6px;right:6px;width:8px;height:8px;border-radius:50%;background:#2ee66b;box-shadow:0 0 8px rgba(46,230,107,.9)}
.gift-menu{position:absolute;top:calc(100% + 10px);right:0;width:min(300px,86vw);padding:12px;border:1px solid rgba(112,145,255,.5);border-radius:2px;background:rgba(5,8,18,.98);box-shadow:0 24px 70px rgba(0,0,0,.55);z-index:96}
.gift-menu p{margin:2px 4px 10px;font-family:var(--font-mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#99b0ff}
.gift-menu a{display:block;padding:11px 12px;border:1px solid rgba(112,145,255,.28);border-radius:2px;color:#eef3ff;text-decoration:none;margin-top:8px;background:rgba(112,145,255,.06)}
.gift-menu a:hover{background:rgba(112,145,255,.16)}
.gift-menu b{display:block;font-size:14px}
.gift-menu small{display:block;margin-top:3px;color:#a9b6d9;font-size:12px;line-height:1.45}
@media(min-width:1600px){
 header.brand{grid-template-columns:auto auto minmax(110px,170px) minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo search nav earn credits"!important;column-gap:12px!important}
}
@media(min-width:1280px) and (max-width:1599px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important;column-gap:9px!important}
 .nav-search{display:none!important}
 header.brand nav.nav a{padding:8px 5px!important;font-size:11.5px!important}
}
@media(min-width:1024px) and (max-width:1279px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important;column-gap:9px!important}
 .nav-search{display:none!important}
 header.brand nav.nav a{padding:8px 5px!important;font-size:11.5px!important}
}
@media(min-width:641px) and (max-width:1023px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important;column-gap:9px!important}
}
@media(max-width:760px){
 .gift-menu{position:fixed;top:64px;right:8px;left:auto;width:min(300px,calc(100vw - 16px))}
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important;column-gap:7px!important}
 header.brand nav.nav{display:none!important}
}
@media(max-width:640px){
 header.brand .brand-logo img{width:112px!important;height:40px!important}
 .gift-btn{width:42px;height:42px;min-width:42px}
}
header.brand .brand-logo{overflow:hidden}header.brand .brand-logo img{max-width:100%}
@media(max-width:480px){
 header.brand{column-gap:5px!important;padding:5px 7px!important}
 header.brand .brand-logo img{width:92px!important;height:34px!important}
 .ownerz-burger{width:44px;height:44px}
 .gift-btn{width:42px;height:42px;min-width:42px}
 header.brand .credits-pill{padding:6px 7px!important;gap:4px!important;font-size:11px!important}
 header.brand .net-tag{padding:2px 4px!important;font-size:9px!important;letter-spacing:.05em}
}
@media(max-width:380px){
 header.brand .brand-logo img{width:78px!important;height:30px!important}
 .gift-btn{width:40px;height:40px;min-width:40px}
}
`;

// Navbar fit pass (v0.32.85): the header adapts to its own width,
// not only the viewport. Pages that placed the navbar inside a
// narrow content wrap (880px on /marketplace and /blind-relay)
// made the search, nav links, gift, GitHub and wallet pill paint
// over each other, because viewport breakpoints assumed a full
// width header while the sidebar also took 272px. The navbar now
// sits in a container-query wrapper, spans the available width,
// hides search then nav as its own width shrinks (the sidebar /
// drawer carries those routes), and never lets a column paint
// outside its grid cell. Page-level `button{width:100%}` rules
// must not stretch header controls either.
export const OWNERZ_V11_CSS = `
.ownerz-navwrap{container-type:inline-size;position:sticky;top:0;z-index:60;width:100%}
header.brand{width:100%!important;max-width:none!important;margin:0!important;box-sizing:border-box;overflow:visible}
header.brand>*{min-width:0}
header.brand nav.nav{min-width:0;overflow:hidden;justify-content:center}
header.brand nav.nav a{flex:none}
header.brand .nav-search{min-width:0}
header.brand .nav-search input{box-sizing:border-box;width:100%;margin:0}
header.brand .earn-cluster,header.brand .wallet-cluster{flex:none;min-width:0}
header.brand button{width:auto;margin-top:0}
header.brand .ownerz-burger{width:44px}
header.brand .gift-btn{width:44px}
header.brand .nav-connect,header.brand .credits-pill{flex:none;width:auto}
@container (min-width:1421px){
 header.brand .nav-search{display:flex!important}
}
@container (max-width:1420px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important;column-gap:9px!important}
 header.brand .nav-search{display:none!important}
}
@container (max-width:1260px){
 header.brand nav.nav a{font-size:11.5px!important;padding:8px 4px!important;letter-spacing:.04em}
}
@container (max-width:1100px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important}
 header.brand .nav-search{display:none!important}
 header.brand nav.nav{display:flex!important}
 /* Logged out, Connect + pill need the room: search replaces nav
    (sidebar/drawer carries the routes) instead of clipping links. */
 header.brand:has(.nav-connect:not([hidden])){grid-template-columns:auto auto minmax(120px,1fr) auto auto!important;grid-template-areas:"burger logo search earn credits"!important}
 header.brand:has(.nav-connect:not([hidden])) nav.nav{display:none!important}
 header.brand:has(.nav-connect:not([hidden])) .nav-search{display:flex!important;max-width:420px;justify-self:center;width:100%}
}
@container (max-width:940px){
 header.brand{grid-template-columns:auto auto minmax(120px,1fr) auto auto!important;grid-template-areas:"burger logo search earn credits"!important}
 header.brand nav.nav{display:none!important}
 header.brand .nav-search{display:flex!important;max-width:420px;justify-self:center;width:100%}
}
@media(max-width:1023px){
 header.brand{grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important}
 header.brand .nav-search{display:none!important}
 header.brand nav.nav{display:none!important}
 header.brand:has(.nav-connect:not([hidden])){grid-template-columns:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"burger logo nav earn credits"!important}
 header.brand:has(.nav-connect:not([hidden])) .nav-search{display:none!important}
 header.brand:has(.nav-connect:not([hidden])) nav.nav{display:none!important}
}
@media(max-width:640px){
 header.brand .gift-btn{width:42px}
 header.brand .nav-connect{font-size:0!important;padding:9px 8px!important}
 header.brand .nav-connect::after{content:"Connect";font-size:11px;letter-spacing:.04em}
 header.brand .brand-logo img{width:96px!important;height:36px!important}
}
@media(max-width:480px){
 header.brand .brand-logo img{width:82px!important;height:32px!important}
 header.brand .credits-pill{padding:6px 6px!important;gap:4px!important}
 header.brand .net-tag{padding:2px 4px!important;font-size:9px!important;letter-spacing:.04em}
}
@media(max-width:380px){
 header.brand .brand-logo img{width:68px!important;height:28px!important}
 header.brand .gift-btn{width:40px}
 header.brand .nav-connect{padding:8px 6px!important}
}

@media(max-width:640px){
 /* Logged out on a phone, Connect + pill + gift + logo must share
    one row: compact logo and dot-only network tag in that state
    only; connected keeps the full MAINNET/TESTNET pill. */
 header.brand:has(.nav-connect:not([hidden])) .brand-logo img{width:76px!important;height:30px!important}
 header.brand:has(.nav-connect:not([hidden])) #netTag{display:none}
 header.brand:has(.nav-connect:not([hidden])) .wallet-cluster{gap:6px}
}
@media(max-width:480px){
 header.brand:has(.nav-connect:not([hidden])) .brand-logo img{width:64px!important;height:26px!important}
}
@media(max-width:340px){
 header.brand{column-gap:5px!important;padding:5px!important}
 header.brand:has(.nav-connect:not([hidden])) .brand-logo img{width:52px!important;height:22px!important}
}
`;

// Tiny screens (owner, 2026-12-24): the full logotype squeezed to
// 68-82px wide was illegible and ugly. At 480px and below the
// navbar carries only the original butterfly mark, larger and
// crisp from the 192px favicon asset, in a shorter bar; burger,
// gift, Connect and the credits pill keep 44px tap targets.
export const OWNERZ_V12_CSS = `
header.brand .brand-mark{display:none}
@media(max-width:480px){
 header.brand{min-height:54px!important;padding:4px 6px!important;column-gap:5px!important}
 header.brand .brand-logo{width:44px;height:44px;align-items:center;justify-content:center}
 header.brand .brand-wordmark{display:none!important}
 header.brand .brand-logo img.brand-mark,header.brand:has(.nav-connect:not([hidden])) .brand-logo img.brand-mark{display:block!important;width:42px!important;height:42px!important;object-fit:contain}
 header.brand .ownerz-burger{width:44px;height:44px;min-width:44px;min-height:44px}
 header.brand .gift-btn{width:44px;height:44px;min-width:44px;min-height:44px}
 header.brand .wallet-cluster{gap:5px}
 header.brand .nav-connect{min-height:44px;padding:8px 7px!important;font-size:11px}
 header.brand .credits-pill{min-height:44px;padding:6px 7px!important;gap:4px!important;font-size:11px!important}
 header.brand .net-tag{padding:2px 5px!important;font-size:9px!important;letter-spacing:.04em}
 header.brand #creditsBal{min-width:0}
}
@media(max-width:340px){
 header.brand{padding:4px!important;column-gap:4px!important}
 header.brand .brand-logo img.brand-mark,header.brand:has(.nav-connect:not([hidden])) .brand-logo img.brand-mark{width:40px!important;height:40px!important}
 header.brand .credits-pill{padding:6px 6px!important}
}
`;

export const DESIGN_SYSTEM_CSS = OWNERZ_TOKENS_CSS + OWNERZ_COMPONENTS_CSS + OWNERZ_V3_CSS + OWNERZ_V4_CSS + OWNERZ_V5_CSS + OWNERZ_V6_CSS + OWNERZ_V7_CSS + OWNERZ_V8_CSS + OWNERZ_V9_CSS + OWNERZ_V10_CSS + `
/* Connect + drawer close (v0.32.78) */
.nav-connect{min-height:44px;font-family:var(--font-mono);font-size:12px;font-weight:800;letter-spacing:.06em;color:#050812;background:rgba(153,176,255,.95);border:1px solid rgba(112,145,255,.8);border-radius:2px;padding:9px 14px;cursor:pointer;white-space:nowrap}
.nav-connect:hover{filter:brightness(1.1)}
.side-close{display:none}
.ownerz-backdrop{display:none}
@media(max-width:1023px){
 .side-close{display:flex;align-items:center;justify-content:center;position:absolute;top:10px;right:10px;width:44px;height:44px;font-size:26px;line-height:1;color:#fff;background:rgba(112,145,255,.14);border:1px solid rgba(112,145,255,.45);border-radius:2px;cursor:pointer;z-index:2}
 .ownerz-backdrop{display:block;position:fixed;inset:0;background:rgba(2,4,10,.62);backdrop-filter:blur(3px);z-index:90}
 .ownerz-backdrop[hidden]{display:none}
 .ownerz-sidebar{z-index:95}
}
@media(max-width:640px){.nav-connect{padding:9px 8px;font-size:11px}header.brand .wallet-cluster{gap:5px}header.brand .credits-pill{padding:6px 7px}}

header.brand .wallet-cluster{grid-area:credits;display:flex;align-items:center;gap:8px;justify-self:end}
/* Bottom nav is a <nav> too: page-level generic nav rules must not
   shift it; identical on every route. */
.ownerz-bottomnav{align-items:stretch;justify-content:flex-start;flex-wrap:nowrap;gap:0;line-height:normal}
` + OWNERZ_V11_CSS + OWNERZ_V12_CSS;
