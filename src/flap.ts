// Ownerz flap landing preview: the message stays central; everything else is art.
export function previewFlapPage(origin = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Ownerz — Private tools for agents</title>
<link rel="icon" type="image/png" href="/assets/ownerz-butterfly-favicon.png"><link rel="apple-touch-icon" href="/assets/ownerz-butterfly-favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600;700&family=Inter:wght@400;500;600&family=Orbitron:wght@600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;height:320svh;background:#04061a;color:#f4f6ff;font-family:Inter,system-ui,sans-serif;overflow-x:hidden}
.stage{position:fixed;inset:0;overflow:hidden;background:linear-gradient(rgba(3,5,22,.18),rgba(3,5,22,.55)),url('/assets/ownerz_cosmic_background.png') center/cover}
.stage:after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 50% 42%,transparent 0 34%,rgba(2,3,16,.58) 78%);pointer-events:none}
header{position:absolute;z-index:20;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:16px clamp(18px,4vw,52px)}
.brand img{display:block;width:min(230px,48vw);height:auto;max-height:58px;object-fit:contain;object-position:left center}
nav{display:flex;gap:22px}nav a{font:600 11px "IBM Plex Mono",monospace;letter-spacing:.2em;text-transform:uppercase;color:#c8d2f5;text-decoration:none}
.announcement{position:absolute;z-index:19;top:84px;left:50%;transform:translateX(-50%);padding:8px 14px;border:1px solid rgba(143,216,255,.38);border-radius:999px;background:rgba(5,10,34,.62);backdrop-filter:blur(14px);white-space:nowrap;font-size:13px;color:#dbe4ff}
.announcement strong{font:700 10px "IBM Plex Mono",monospace;letter-spacing:.24em;color:#8fd8ff}
.butterfly{position:absolute;z-index:4;left:50%;top:43%;width:min(58vw,720px);aspect-ratio:1.3;transform:translate(-50%,-50%) translate(calc(var(--p,0)*16vw),calc(var(--p,0)*-9svh)) rotate(calc(-4deg + var(--p,0)*10deg));filter:drop-shadow(0 0 42px rgba(143,216,255,.42));animation:bob 3.2s ease-in-out infinite}
.wing{position:absolute;inset:0;overflow:hidden;transform-style:preserve-3d;will-change:transform}
.wing img{width:100%;height:100%;object-fit:contain}
.wing-left{clip-path:inset(0 49.5% 0 0);transform-origin:99.5% 52%;animation:flap-left var(--flap,1.15s) ease-in-out infinite}
.wing-right{clip-path:inset(0 0 0 49.5%);transform-origin:.5% 52%;animation:flap-right var(--flap,1.15s) ease-in-out infinite}
.orbit{position:absolute;inset:12% 2%;border:1px solid rgba(183,166,255,.32);border-radius:50%;transform:rotate(calc(-16deg + var(--p,0)*64deg)) scaleY(.4)}
.orbit.b{inset:22% 8%;border-color:rgba(143,216,255,.26);transform:rotate(calc(22deg - var(--p,0)*48deg)) scaleY(.48)}
@keyframes flap-left{0%,100%{transform:perspective(760px) rotateY(4deg)}50%{transform:perspective(760px) rotateY(58deg)}}
@keyframes flap-right{0%,100%{transform:perspective(760px) rotateY(-4deg)}50%{transform:perspective(760px) rotateY(-58deg)}}
@keyframes bob{0%,100%{margin-top:0}50%{margin-top:-14px}}
.message{position:absolute;z-index:10;left:50%;top:52%;width:min(920px,92vw);transform:translate(-50%,-50%);text-align:center;text-shadow:0 8px 44px rgba(0,0,0,.72)}
.eyebrow{margin:0 0 16px;font:700 11px "IBM Plex Mono",monospace;letter-spacing:.34em;text-transform:uppercase;color:#8fd8ff}
h1{margin:0;font:800 clamp(44px,8.2vw,104px)/1.02 Orbitron,Inter,sans-serif;text-transform:uppercase;letter-spacing:.01em;text-wrap:balance}
.lede{max-width:640px;margin:22px auto 0;font-size:clamp(17px,2vw,22px);line-height:1.5;color:#e2e8ff}
.actions{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;margin-top:28px}
.button{display:inline-flex;align-items:center;min-height:46px;padding:11px 18px;border:1px solid rgba(203,214,245,.36);border-radius:999px;background:rgba(10,16,48,.72);backdrop-filter:blur(12px);color:#fff;font:700 11px "IBM Plex Mono",monospace;letter-spacing:.16em;text-transform:uppercase;text-decoration:none}
.button.primary{background:#fff;color:#07102e;border-color:#fff}
.tools{position:absolute;z-index:12;left:50%;bottom:54px;transform:translateX(-50%);display:flex;gap:8px;flex-wrap:wrap;justify-content:center;width:min(920px,94vw)}
.tools span{padding:8px 12px;border:1px solid rgba(143,216,255,.34);border-radius:999px;background:rgba(7,11,34,.58);backdrop-filter:blur(10px);font:700 10px "IBM Plex Mono",monospace;letter-spacing:.14em;text-transform:uppercase;color:#dbe4ff}
.progress{position:absolute;z-index:20;left:clamp(20px,6vw,88px);right:clamp(20px,6vw,88px);bottom:26px;height:2px;background:rgba(203,214,245,.18)}
.progress i{display:block;height:100%;width:calc(var(--p,0)*100%);background:linear-gradient(90deg,#8fd8ff,#b7a6ff,#ffb37a)}
.scroll{position:absolute;z-index:20;right:clamp(18px,4vw,52px);bottom:44px;font:600 10px "IBM Plex Mono",monospace;letter-spacing:.28em;text-transform:uppercase;color:#c8d2f5;writing-mode:vertical-rl}
@media(max-width:760px){header{padding:12px 16px}.brand img{width:min(190px,52vw);max-height:48px}nav a:nth-child(2){display:none}.announcement{top:70px;max-width:calc(100vw - 24px);overflow:hidden;text-overflow:ellipsis}.announcement span{display:none}.butterfly{top:39%;width:104vw}.message{top:56%}h1{font-size:clamp(38px,12vw,58px)}.lede{font-size:16px}.tools{bottom:48px}.tools span{padding:7px 9px;font-size:9px}.scroll{display:none}}
@media(prefers-reduced-motion:reduce){body{height:auto}.stage{position:relative;min-height:100svh}.wing,.butterfly{animation:none}.progress,.scroll{display:none}}
</style></head><body><main class="stage">
<header><a class="brand" href="/" aria-label="Ownerz home"><img src="/assets/ownerz_logotype.webp" width="900" height="324" alt="Ownerz"></a><nav><a href="/developers">Developers</a><a href="/pricing">Pricing</a><a href="/status">Status</a></nav></header>
<div class="announcement"><strong>// New integration</strong> <span>Proton Mail is now an Ownerz channel.</span></div>
<div class="butterfly" aria-hidden="true"><span class="orbit"></span><span class="orbit b"></span><span class="wing wing-left"><img src="/assets/ownerz-butterfly.webp" alt=""></span><span class="wing wing-right"><img src="/assets/ownerz-butterfly.webp" alt=""></span></div>
<section class="message"><p class="eyebrow">// Ownerz MCP</p><h1>Private tools<br>for agents.</h1><p class="lede">Quote first. Run sensitive document tools. Verify every result with a signed receipt.</p><div class="actions"><a class="button primary" href="/developers">Connect MCP ↗</a><a class="button" href="/pricing">See pricing</a></div></section>
<div class="tools" aria-label="Ownerz tools"><span>PDF to text</span><span>Text to PDF</span><span>Redact PII</span><span>Summarize</span></div>
<div class="progress"><i></i></div><div class="scroll">Scroll</div>
</main><script>
const root=document.documentElement;
function update(){const max=document.body.scrollHeight-innerHeight;const p=max>0?Math.min(1,Math.max(0,scrollY/max)):0;root.style.setProperty('--p',p.toFixed(4));root.style.setProperty('--flap',(1.15-p*.55)+'s')}
addEventListener('scroll',update,{passive:true});addEventListener('resize',update);update();
</script></body></html>`;
}
