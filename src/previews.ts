export const OWNERZ_PREVIEW_BACKGROUND_PATH = "/assets/ownerz_cosmic_background.png";
export const OWNERZ_PREVIEW_LOGO_PATH = "/assets/ownerz_logotype.webp";
export const OWNERZ_PREVIEW_FAVICON_PATH = "/assets/ownerz-butterfly-favicon.png";

export interface OwnerzPreviewOptions {
  origin?: string;
}

export type OwnerzPreviewId = "butterfly" | "orbital" | "scroll";

export interface OwnerzPreviewRoute {
  id: OwnerzPreviewId;
  path: string;
  title: string;
  description: string;
  render: (options?: OwnerzPreviewOptions) => string;
}

interface Panel {
  eyebrow: string;
  title: string;
  body: string;
}

interface PreviewConfig {
  id: OwnerzPreviewId;
  path: string;
  title: string;
  description: string;
  eyebrow: string;
  headline: string;
  lede: string;
  panels: Panel[];
}

const TOOLS = ["PDF to text", "Text to PDF", "Redact PII", "Summary"] as const;

const PREVIEWS: PreviewConfig[] = [
  {
    id: "butterfly",
    path: "/preview-butterfly",
    title: "Butterfly Preview",
    description: "A pinned Ownerz hero where scroll drives the butterfly orbit and concise product chapters.",
    eyebrow: "// Private tool registry",
    headline: "Private tools for agents.",
    lede: "Quote first. Approve explicitly. Receive an encrypted result and a signed receipt.",
    panels: [
      {
        eyebrow: "01 · Connect",
        title: "One capped key",
        body: "Connect and verify a Starknet wallet, then claim the one-time trial. Agents call tools through MCP or HTTP.",
      },
      {
        eyebrow: "02 · Run",
        title: "Sensitive files, bounded work",
        body: "Extract, convert, redact, and summarize with the privacy level declared before execution.",
      },
      {
        eyebrow: "03 · Verify",
        title: "Receipts, not promises",
        body: "Results expire quickly. Signed receipts keep hashes, credits, and billing status auditable.",
      },
      {
        eyebrow: "// New integration",
        title: "Proton Mail channel",
        body: "Structured OWNERZ/1 orders can arrive by Proton Mail and wait for explicit approval.",
      },
    ],
  },
  {
    id: "orbital",
    path: "/preview-orbital",
    title: "Orbital Preview",
    description: "Ownerz tools orbit the butterfly in a compact scroll-driven product story.",
    eyebrow: "// Tool orbit",
    headline: "Every tool in reach.",
    lede: "A small registry for sensitive file work, built for agents and priced before it runs.",
    panels: [
      {
        eyebrow: "01 · Discover",
        title: "Search by task",
        body: "Agents inspect the catalog, privacy boundary, and quote before spending a credit.",
      },
      {
        eyebrow: "02 · Execute",
        title: "Exactly-once billing",
        body: "Idempotent jobs reserve, settle, or refund once, even when clients retry.",
      },
      {
        eyebrow: "03 · Return",
        title: "Encrypted by default",
        body: "Short-lived encrypted results and signed receipts close every completed job.",
      },
      {
        eyebrow: "// New channel",
        title: "Order by Proton Mail",
        body: "Proton Mail is an additional Ownerz channel, never a replacement for approval.",
      },
    ],
  },
  {
    id: "scroll",
    path: "/preview-scroll",
    title: "Scroll Preview",
    description: "A summarized ScrollCar-style Ownerz story told inside one pinned viewport.",
    eyebrow: "// Scroll story",
    headline: "Scroll. Quote. Run. Verify.",
    lede: "The whole Ownerz loop in four moves, without leaving the hero viewport.",
    panels: [
      {
        eyebrow: "Move 01",
        title: "Ask for the task",
        body: "An agent finds the right sensitive-file tool and reads its declared privacy level.",
      },
      {
        eyebrow: "Move 02",
        title: "See the price first",
        body: "Credits are quoted before execution and protected by a spending cap.",
      },
      {
        eyebrow: "Move 03",
        title: "Approve the run",
        body: "The job executes once. Failure refunds once. Retries do not double-charge.",
      },
      {
        eyebrow: "// New integration",
        title: "Proton joins the route",
        body: "A structured Proton Mail order can enter the same approval and receipt loop.",
      },
    ],
  },
];

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function originPrefix(options: OwnerzPreviewOptions): string {
  const origin = (options.origin ?? "").replace(/\/+$/, "");
  return /^https?:\/\/[^/\s]+$/i.test(origin) ? origin : "";
}

function butterflyMarkup(): string {
  return `<div class="butterfly" aria-hidden="true">
    <span class="orbit orbit-a"></span>
    <span class="orbit orbit-b"></span>
    <span class="wing wing-left"><img src="/assets/ownerz-butterfly.webp" alt=""></span>
    <span class="wing wing-right"><img src="/assets/ownerz-butterfly.webp" alt=""></span>
    <span class="butterfly-glow"></span>
  </div>`;
}

function toolOrbitMarkup(): string {
  return `<div class="tool-orbit" aria-label="Ownerz tools">
    ${TOOLS.map((tool, index) => `<span class="tool-chip" style="--angle:${index * 90}deg">${tool}</span>`).join("")}
  </div>`;
}

function panelsMarkup(config: PreviewConfig): string {
  return `<section class="panels" aria-label="Ownerz story">
    ${config.panels
      .map(
        (panel, index) => `<article class="panel${index === 0 ? " active" : ""}" data-panel="${index}">
          <p class="eyebrow">${escapeHtml(panel.eyebrow)}</p>
          <h2>${escapeHtml(panel.title)}</h2>
          <p>${escapeHtml(panel.body)}</p>
        </article>`,
      )
      .join("")}
  </section>`;
}

function previewPage(config: PreviewConfig, options: OwnerzPreviewOptions = {}): string {
  const origin = originPrefix(options);
  const developers = escapeHtml(`${origin}/developers`);
  const pricing = escapeHtml(`${origin}/pricing`);
  const home = escapeHtml(`${origin}/`);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="description" content="${escapeHtml(config.description)}">
<meta name="theme-color" content="#050716">
<title>${escapeHtml(config.title)} · Ownerz</title>
<link rel="icon" type="image/png" href="${OWNERZ_PREVIEW_FAVICON_PATH}">
<link rel="preload" as="image" href="${OWNERZ_PREVIEW_BACKGROUND_PATH}" fetchpriority="high">
<link rel="preload" as="image" href="${OWNERZ_PREVIEW_LOGO_PATH}" fetchpriority="high">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;600;700;800;900&family=Inter:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:dark;--ink:#f2f5ff;--muted:#cbd6f5;--line:rgba(139,158,232,.42);--panel:rgba(7,11,34,.78);--accent:#8fd8ff;--violet:#b7a6ff;--warm:#ff7138;--p:0;--wing:18deg}
*{box-sizing:border-box}html{scroll-behavior:auto}body{margin:0;height:430svh;overflow-x:hidden;background:#050716;color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,sans-serif}
a{color:inherit}.stage{position:fixed;inset:0;height:100svh;overflow:hidden;isolation:isolate;background:linear-gradient(90deg,rgba(2,4,10,.94),rgba(5,10,42,.62) 48%,rgba(5,7,22,.18)),linear-gradient(180deg,rgba(5,7,22,.12),rgba(5,7,22,.88) 92%),url("${OWNERZ_PREVIEW_BACKGROUND_PATH}") center top/cover no-repeat #050716}
.stage::after{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(circle at calc(72% - var(--p)*28%) calc(34% + var(--p)*22%),rgba(116,75,255,.34),transparent 34rem),radial-gradient(circle at 12% 82%,rgba(255,113,56,.14),transparent 24rem)}
#stars{position:absolute;inset:0;width:100%;height:100%;opacity:.72;pointer-events:none}
.header{position:absolute;z-index:20;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px clamp(18px,4vw,52px)}
.brand{display:block;line-height:0}.brand img{display:block;width:min(230px,48vw);height:auto;max-height:58px;object-fit:contain;object-position:left center}
.nav{display:flex;gap:22px}.nav a{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;font-weight:600;letter-spacing:.2em;text-transform:uppercase;color:var(--muted);text-decoration:none}.nav a:hover{color:var(--ink)}
.announcement{position:absolute;z-index:19;top:82px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;max-width:min(760px,calc(100vw - 32px));padding:8px 13px;border:1px solid rgba(143,216,255,.38);border-radius:999px;background:rgba(5,10,34,.66);backdrop-filter:blur(14px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.announcement strong{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;letter-spacing:.24em;text-transform:uppercase;color:var(--accent)}.announcement span{font-size:13px;color:#dbe4ff}
.hero{position:absolute;z-index:5;left:clamp(20px,6vw,88px);top:50%;width:min(610px,52vw);transform:translateY(-54%)}
.eyebrow{margin:0 0 14px;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;font-weight:600;letter-spacing:.32em;text-transform:uppercase;color:var(--accent)}
h1,h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase}h1{margin:0;font-size:clamp(40px,6.2vw,78px);font-weight:800;line-height:1.02;letter-spacing:.01em;text-wrap:balance}
.lede{max-width:540px;margin:22px 0 0;font-size:clamp(17px,2vw,22px);line-height:1.5;color:#dbe4ff}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.button{display:inline-flex;align-items:center;min-height:44px;padding:10px 17px;border:1px solid var(--line);border-radius:999px;background:rgba(10,16,48,.72);font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;text-decoration:none}.button.primary{background:var(--ink);color:#07102e;border-color:var(--ink)}
.butterfly{position:absolute;z-index:3;right:clamp(-30px,4vw,70px);top:54%;width:min(40vw,510px);aspect-ratio:1;transform:translateY(-50%) translateX(calc(var(--p)*-7vw)) rotate(calc(-7deg + var(--p)*14deg)) scale(calc(.9 + var(--p)*.06));filter:drop-shadow(0 0 34px rgba(143,216,255,.38))}
.wing{position:absolute;inset:12% 4%;overflow:hidden;transform-style:preserve-3d}.wing img{width:100%;height:100%;object-fit:contain}.wing-left{clip-path:inset(0 49% 0 0);transform-origin:99% 50%;transform:perspective(700px) rotateY(var(--wing))}.wing-right{clip-path:inset(0 0 0 49%);transform-origin:1% 50%;transform:perspective(700px) rotateY(calc(var(--wing)*-1))}
.orbit{position:absolute;inset:8%;border:1px solid rgba(183,166,255,.34);border-radius:50%;transform:rotate(calc(-18deg + var(--p)*70deg)) scaleY(.42)}.orbit-b{inset:18%;border-color:rgba(143,216,255,.28);transform:rotate(calc(24deg - var(--p)*54deg)) scaleY(.5)}
.butterfly-glow{position:absolute;left:50%;top:50%;width:18%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.9),rgba(143,216,255,.28) 38%,transparent 72%);transform:translate(-50%,-50%)}
.panels{position:absolute;z-index:8;left:clamp(20px,6vw,88px);bottom:clamp(54px,8svh,82px);width:min(430px,42vw);min-height:168px}
.panel{position:absolute;inset:auto 0 0;padding:20px 22px;border:1px solid var(--line);border-radius:18px;background:linear-gradient(145deg,rgba(13,20,58,.82),var(--panel));box-shadow:0 24px 70px rgba(0,0,0,.32);backdrop-filter:blur(16px);opacity:0;transform:translateY(26px) scale(.98);pointer-events:none;transition:opacity .45s ease,transform .45s ease}
.panel.active{opacity:1;transform:none;pointer-events:auto}.panel h2{margin:0 0 8px;font-size:clamp(19px,2.2vw,28px);line-height:1.18}.panel p:last-child{margin:0;color:var(--muted);line-height:1.55}
.progress{position:absolute;z-index:20;left:clamp(20px,6vw,88px);right:clamp(20px,6vw,88px);bottom:26px;height:2px;background:rgba(203,214,245,.18)}.progress span{display:block;width:calc(var(--p)*100%);height:100%;background:linear-gradient(90deg,var(--accent),var(--violet),var(--warm))}
.scroll-cue{position:absolute;z-index:20;right:clamp(20px,4vw,52px);bottom:42px;font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;letter-spacing:.28em;text-transform:uppercase;color:var(--muted);writing-mode:vertical-rl}
.tool-orbit{display:none}
body[data-preview="orbital"] .hero{top:34%;width:min(560px,48vw)}body[data-preview="orbital"] .butterfly{right:50%;top:52%;width:min(38vw,470px);transform:translate(72%,-50%) rotate(calc(var(--p)*10deg))}
body[data-preview="orbital"] .tool-orbit{display:block;position:absolute;z-index:6;right:50%;top:52%;width:min(42vw,540px);aspect-ratio:1;transform:translate(72%,-50%)}
.tool-chip{position:absolute;left:50%;top:50%;padding:9px 12px;border:1px solid rgba(143,216,255,.42);border-radius:999px;background:rgba(7,11,34,.8);font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;white-space:nowrap;transform:translate(-50%,-50%) rotate(calc(var(--angle) + var(--p)*190deg)) translateX(min(19vw,245px)) rotate(calc((var(--angle) + var(--p)*190deg)*-1))}
body[data-preview="orbital"] .panels{left:clamp(20px,6vw,88px);width:min(430px,38vw)}
body[data-preview="scroll"] .hero{width:min(700px,58vw)}body[data-preview="scroll"] .butterfly{right:clamp(-40px,2vw,40px);top:55%;transform:translateY(-50%) translateX(calc(var(--p)*-18vw)) rotate(calc(-10deg + var(--p)*20deg)) scale(calc(.86 + var(--p)*.1))}
body[data-preview="scroll"] .panels{left:auto;right:clamp(20px,6vw,88px)}
@media(max-width:760px){.header{padding:12px 16px}.brand img{width:min(190px,52vw);max-height:48px}.nav{gap:14px}.nav a:nth-child(2){display:none}.announcement{top:68px;justify-content:center}.announcement span{display:none}.hero{left:20px;right:20px;top:31%;width:auto;transform:translateY(-50%)}h1{font-size:clamp(34px,11vw,54px)}.lede{font-size:16px;margin-top:14px}.actions{margin-top:18px}.button{min-height:40px;padding:8px 13px}.butterfly{right:-18vw;top:58%;width:78vw;opacity:.82}.panels{left:16px;right:16px;bottom:48px;width:auto;min-height:150px}.panel{padding:16px 18px}.progress{left:16px;right:16px;bottom:24px}.scroll-cue{display:none}body[data-preview="orbital"] .hero{top:30%;width:auto}body[data-preview="orbital"] .butterfly{right:50%;top:61%;width:58vw;transform:translate(50%,-50%)}body[data-preview="orbital"] .tool-orbit{right:50%;top:61%;width:76vw;transform:translate(50%,-50%)}.tool-chip{transform:translate(-50%,-50%) rotate(calc(var(--angle) + var(--p)*190deg)) translateX(38vw) rotate(calc((var(--angle) + var(--p)*190deg)*-1))}body[data-preview="scroll"] .hero{width:auto}body[data-preview="scroll"] .panels{right:16px}}
@media(prefers-reduced-motion:reduce){body{height:auto}.stage{position:relative;height:auto;min-height:100svh;overflow:visible;padding:112px 20px 44px}.header{position:absolute}.announcement{top:68px}.hero,.panels,.panel,.butterfly,.tool-orbit{position:relative;inset:auto;width:auto;max-width:760px;transform:none!important}.hero{margin:0 auto 28px}.butterfly{width:min(420px,86vw);margin:0 auto 28px}.tool-orbit{display:none!important}.panels{display:grid;gap:14px;margin:0 auto;min-height:0}.panel{opacity:1;pointer-events:auto;transition:none}.progress,.scroll-cue,#stars{display:none}.wing{transform:none}}
</style>
</head>
<body data-preview="${config.id}">
<main class="stage">
  <canvas id="stars" aria-hidden="true"></canvas>
  <header class="header">
    <a class="brand" href="${home}" aria-label="Ownerz home"><img src="${OWNERZ_PREVIEW_LOGO_PATH}" width="900" height="324" alt="Ownerz"></a>
    <nav class="nav" aria-label="Ownerz preview"><a href="${developers}">Developers</a><a href="${pricing}">Pricing</a></nav>
  </header>
  <aside class="announcement" aria-label="New integration">
    <strong>// New integration</strong><span>Proton Mail is now an Ownerz channel.</span>
  </aside>
  <section class="hero">
    <p class="eyebrow">${escapeHtml(config.eyebrow)}</p>
    <h1>${escapeHtml(config.headline)}</h1>
    <p class="lede">${escapeHtml(config.lede)}</p>
    <div class="actions"><a class="button primary" href="${developers}">Connect MCP ↗</a><a class="button" href="${pricing}">See pricing</a></div>
  </section>
  ${butterflyMarkup()}
  ${config.id === "orbital" ? toolOrbitMarkup() : ""}
  ${panelsMarkup(config)}
  <div class="progress" aria-hidden="true"><span></span></div>
  <div class="scroll-cue" aria-hidden="true">Scroll</div>
</main>
<script>
(() => {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const panels = [...document.querySelectorAll("[data-panel]")];
  const root = document.documentElement;
  let ticking = false;
  const update = () => {
    ticking = false;
    if (reduced.matches) return;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const progress = Math.min(1, Math.max(0, window.scrollY / max));
    root.style.setProperty("--p", progress.toFixed(4));
    root.style.setProperty("--wing", (12 + Math.sin(progress * Math.PI * 5) * 24) + "deg");
    const active = Math.min(panels.length - 1, Math.floor(progress * panels.length));
    panels.forEach((panel, index) => panel.classList.toggle("active", index === active));
  };
  const requestUpdate = () => {
    if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
  };
  window.addEventListener("scroll", requestUpdate, { passive: true });
  window.addEventListener("resize", requestUpdate);
  reduced.addEventListener?.("change", requestUpdate);
  update();

  const canvas = document.querySelector("#stars");
  if (!canvas || reduced.matches) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  let stars = [];
  const draw = () => {
    const ratio = Math.min(1.5, window.devicePixelRatio || 1);
    canvas.width = Math.floor(window.innerWidth * ratio);
    canvas.height = Math.floor(window.innerHeight * ratio);
    stars = Array.from({ length: Math.min(130, Math.floor(window.innerWidth / 10)) }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: (Math.random() * 1.2 + .25) * ratio,
      a: Math.random() * .65 + .2
    }));
    context.clearRect(0, 0, canvas.width, canvas.height);
    for (const star of stars) {
      context.globalAlpha = star.a;
      context.fillStyle = "#dbeafe";
      context.beginPath();
      context.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  };
  window.addEventListener("resize", draw);
  draw();
})();
</script>
</body>
</html>`;
}

export function previewButterflyPage(options: OwnerzPreviewOptions = {}): string {
  return previewPage(PREVIEWS[0], options);
}

export function previewOrbitalPage(options: OwnerzPreviewOptions = {}): string {
  return previewPage(PREVIEWS[1], options);
}

export function previewScrollPage(options: OwnerzPreviewOptions = {}): string {
  return previewPage(PREVIEWS[2], options);
}

export const OWNERZ_PREVIEW_ROUTES: OwnerzPreviewRoute[] = [
  { ...PREVIEWS[0], render: previewButterflyPage },
  { ...PREVIEWS[1], render: previewOrbitalPage },
  { ...PREVIEWS[2], render: previewScrollPage },
];
