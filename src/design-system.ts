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
.ownerz-burger{display:none;background:none;border:1px solid rgba(91,112,168,.45);color:#eef3ff;border-radius:2px;width:42px;height:42px;font-size:17px;cursor:pointer;flex:none}
/* Sidebar: specific on desktop, drawer on mobile */
.ownerz-sidebar{position:fixed;left:0;top:56px;bottom:0;width:232px;overflow-y:auto;background:rgba(5,8,18,.92);backdrop-filter:blur(18px);border-right:1px solid rgba(91,112,168,.3);padding:18px 16px 30px;z-index:55;scrollbar-width:thin}
.ownerz-sidebar .side-sec{padding:0 0 16px;margin:0 0 16px;border-bottom:1px solid rgba(91,112,168,.2)}
.ownerz-sidebar .side-kick{font-family:var(--font-mono);color:rgba(153,176,255,.95);font-size:10px;letter-spacing:.28em;text-transform:uppercase;margin:0 0 10px}
.ownerz-sidebar nav{display:flex;flex-direction:column;gap:2px}
.ownerz-sidebar nav a{color:rgba(210,221,247,.8);text-decoration:none;font-family:var(--font-mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;padding:9px 10px;border:1px solid transparent;border-radius:2px}
.ownerz-sidebar nav a:hover{color:#fff;border-color:rgba(91,112,168,.4)}
.ownerz-sidebar nav a[aria-current="page"]{color:#fff;background:rgba(112,145,255,.13);border-color:rgba(153,176,255,.55);box-shadow:inset 3px 0 0 rgba(153,176,255,.95)}
.ownerz-sidebar .side-row{display:flex;justify-content:space-between;gap:12px;font-family:var(--font-mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#7180a2;padding:5px 0}
.ownerz-sidebar .side-row strong{color:#eef3ff}
.ownerz-sidebar .side-note{color:#9fb0d4;font-size:12.5px;line-height:1.55;margin:8px 0 0}
.ownerz-bottomnav{display:none}
@media(min-width:901px){body{padding-left:232px}}
@media(max-width:1100px) and (min-width:901px){.ownerz-sidebar{width:214px}body{padding-left:214px}}
@media(max-width:900px){
 .ownerz-burger{display:block}header.brand nav.nav{display:none!important}header.brand img{width:104px!important}header.brand{grid-template-columns:auto auto minmax(0,1fr) auto!important;grid-template-areas:"burger logo nav credits"!important}.ownerz-burger{grid-area:burger}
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

export const DESIGN_SYSTEM_CSS = OWNERZ_TOKENS_CSS + OWNERZ_COMPONENTS_CSS + OWNERZ_V3_CSS;
