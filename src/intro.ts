// First-visit intro carousel: the butterfly of chaos to PQC-ready Ownerz.
// Shown once (localStorage), Skip always visible, replayable from the hero.
export const INTRO_CSS = `
.intro-replay{display:inline-flex;align-items:center;gap:8px;margin:0 0 18px;padding:8px 14px 8px 10px;border:1px solid rgba(143,216,255,.4);border-radius:999px;background:rgba(8,18,48,.55);color:var(--ink);font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;cursor:pointer;min-height:40px}
.intro-replay img{width:22px;height:22px;display:block}
.intro-overlay{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(3,5,20,.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.intro-overlay[hidden]{display:none!important}
.intro-card{position:relative;width:min(560px,100%);max-height:calc(100dvh - 36px);overflow:auto;border:1px solid rgba(143,216,255,.45);border-radius:24px;background:linear-gradient(160deg,rgba(18,28,78,.92),rgba(6,10,34,.94)),url("/assets/ownerz_cosmic_background.png?v=0.32.25") center/cover;padding:34px 30px 26px;box-shadow:0 34px 90px rgba(0,0,0,.55);text-align:center;animation:introIn .45s ease both}
@keyframes introIn{from{opacity:0;transform:translateY(14px) scale(.985)}to{opacity:1;transform:none}}
.intro-skip{position:absolute;top:14px;right:14px;min-height:40px;padding:9px 16px;background:transparent;color:var(--muted);border:1px solid rgba(143,216,255,.35)}
.intro-skip:hover{color:#fff}
.intro-butterfly{width:104px;height:104px;object-fit:contain;margin:6px auto 10px;display:block;filter:drop-shadow(0 10px 26px rgba(143,216,255,.45));animation:introFloat 5s ease-in-out infinite}
@keyframes introFloat{0%,100%{transform:translateY(0) rotate(-1.2deg)}50%{transform:translateY(-8px) rotate(1.2deg)}}
.intro-kicker{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.32em;text-transform:uppercase;color:var(--accent);margin:0 0 12px}
.intro-slide h2{font-family:Orbitron,Inter,sans-serif;text-transform:uppercase;font-size:clamp(24px,5.4vw,34px);line-height:1.15;margin:0 0 14px}
.intro-slide p{color:#dbe4ff;font-size:17px;line-height:1.6;margin:0 auto;max-width:44ch}
.intro-slide[hidden]{display:none!important}
.intro-slide.active{animation:introSlide .4s ease both}
@keyframes introSlide{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}
.intro-dots{display:flex;gap:8px;justify-content:center;margin:26px 0 18px}
.intro-dot{width:34px;height:6px;min-height:6px;padding:0;border-radius:999px;background:rgba(203,214,245,.28);border:0;cursor:pointer}
.intro-dot[aria-current="true"]{background:var(--accent)}
.intro-nav{display:flex;gap:10px;justify-content:space-between;align-items:center}
.intro-nav button{min-height:48px;padding:13px 22px}
.intro-nav .intro-next{margin-left:auto}
.intro-count{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:11px;letter-spacing:.2em;color:var(--muted)}
@media(max-width:640px){.intro-card{padding:30px 20px 20px;border-radius:20px}.intro-butterfly{width:84px;height:84px}.intro-slide p{font-size:16px}.intro-nav button{padding:13px 16px}}
@media(prefers-reduced-motion:reduce){.intro-card,.intro-butterfly,.intro-slide.active{animation:none!important;transition:none!important}}
`;

const SLIDES = [
  {
    kicker: "// The butterfly of chaos",
    title: "One wingbeat changes everything.",
    body: "In chaos theory, the smallest change can rewrite the whole system. A butterfly moves its wings, and the weather is never the same again.",
  },
  {
    kicker: "// A new machine",
    title: "Quantum changes the rules.",
    body: "A powerful quantum computer would break the classical signatures and key exchange the internet still runs on. Data harvested today could be opened tomorrow.",
  },
  {
    kicker: "// Metamorphosis",
    title: "So we change form, not identity.",
    body: "Ownerz is PQC-ready by layer: hybrid post-quantum TLS where your client offers it, ML-KEM envelopes, ML-DSA signatures, AES-256. Honest about every layer that is still classical.",
  },
  {
    kicker: "// Post Quantum Sovereign",
    title: "Private tools for agents.",
    body: "Sensitive tools for people and their agents, private payments, encrypted channels and signed receipts. Your keys stay yours. Welcome to Ownerz.",
  },
];

export function introHtml(): string {
  const slides = SLIDES.map(
    (s, i) => `<section class="intro-slide${i === 0 ? " active" : ""}" data-intro-slide ${i === 0 ? "" : "hidden"} aria-label="Slide ${i + 1} of ${SLIDES.length}">
      <p class="intro-kicker">${s.kicker}</p><h2>${s.title}</h2><p>${s.body}</p></section>`,
  ).join("");
  const dots = SLIDES.map(
    (_, i) => `<button type="button" class="intro-dot" data-intro-dot="${i}" aria-label="Go to slide ${i + 1}"${i === 0 ? ' aria-current="true"' : ""}></button>`,
  ).join("");
  return `<div class="intro-overlay" id="ownerzIntro" hidden role="dialog" aria-modal="true" aria-label="Welcome to Ownerz">
  <div class="intro-card">
    <button type="button" class="intro-skip" data-intro-skip>Skip intro</button>
    <img class="intro-butterfly" src="/assets/ownerz-butterfly.webp" alt="Ownerz butterfly">
    ${slides}
    <div class="intro-dots">${dots}</div>
    <div class="intro-nav">
      <button type="button" class="secondary" data-intro-back hidden>Back</button>
      <span class="intro-count" data-intro-count>1 / ${SLIDES.length}</span>
      <button type="button" class="intro-next" data-intro-next>Next</button>
    </div>
  </div>
</div>`;
}

export const INTRO_JS = `
(function(){
  var KEY="ownerz_intro_seen_v1";
  var overlay=document.getElementById("ownerzIntro");
  if(!overlay) return;
  var slides=[].slice.call(overlay.querySelectorAll("[data-intro-slide]"));
  var dots=[].slice.call(overlay.querySelectorAll("[data-intro-dot]"));
  var back=overlay.querySelector("[data-intro-back]");
  var next=overlay.querySelector("[data-intro-next]");
  var skip=overlay.querySelector("[data-intro-skip]");
  var count=overlay.querySelector("[data-intro-count]");
  var index=0,lastFocus=null,touchX=null;
  function render(){
    slides.forEach(function(s,i){s.hidden=i!==index;s.classList.toggle("active",i===index);});
    dots.forEach(function(d,i){if(i===index)d.setAttribute("aria-current","true");else d.removeAttribute("aria-current");});
    back.hidden=index===0;
    next.textContent=index===slides.length-1?"Enter Ownerz":"Next";
    count.textContent=(index+1)+" / "+slides.length;
  }
  function open(){
    lastFocus=document.activeElement;index=0;render();overlay.hidden=false;
    document.documentElement.style.overflow="hidden";next.focus();
  }
  function close(){
    overlay.hidden=true;document.documentElement.style.overflow="";
    try{localStorage.setItem(KEY,"1");}catch(e){}
    if(lastFocus&&lastFocus.focus)lastFocus.focus();
  }
  function go(i){if(!isFinite(i))return;index=Math.max(0,Math.min(slides.length-1,i));render();}
  next.addEventListener("click",function(){if(index===slides.length-1)close();else go(index+1);});
  back.addEventListener("click",function(){go(index-1);});
  skip.addEventListener("click",close);
  dots.forEach(function(d){d.addEventListener("click",function(){go(Number(d.getAttribute("data-intro-dot")));});});
  overlay.addEventListener("click",function(e){if(e.target===overlay)close();});
  document.addEventListener("keydown",function(e){
    if(overlay.hidden)return;
    if(e.key==="Escape")close();
    else if(e.key==="ArrowRight")next.click();
    else if(e.key==="ArrowLeft")go(index-1);
    else if(e.key==="Tab"){
      var f=[skip,back,next].concat(dots).filter(function(el){return !el.hidden;});
      var first=f[0],last=f[f.length-1];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  });
  overlay.addEventListener("touchstart",function(e){if(e.touches&&e.touches[0])touchX=e.touches[0].clientX;},{passive:true});
  overlay.addEventListener("touchend",function(e){
    if(touchX===null)return;
    var dx=e.changedTouches[0].clientX-touchX;touchX=null;
    if(dx<-48)next.click();else if(dx>48)go(index-1);
  },{passive:true});
  window.ownerzIntro=open;
  var tag=document.querySelector(".hero .tag");
  if(tag){
    var replay=document.createElement("button");
    replay.type="button";replay.className="intro-replay";
    var replayImg=document.createElement("img");replayImg.src="/assets/ownerz-butterfly-favicon-32.png";replayImg.alt="";
    replay.append(replayImg,document.createTextNode("Watch the intro"));
    replay.addEventListener("click",open);
    tag.after(replay);
  }
  var seen=false;
  try{seen=localStorage.getItem(KEY)==="1";}catch(e){}
  if(!seen&&!new URLSearchParams(location.search).has("nointro"))setTimeout(open,450);
})();
`;
