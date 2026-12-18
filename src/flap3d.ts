// Ownerz landing preview: Blender-authored butterfly animation, scrubbed by scroll in Three.js.
// The central message never moves; the butterfly is art around it.
export function previewFlap3dPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Ownerz — Private tools for agents</title>
<link rel="icon" type="image/png" href="/assets/ownerz-butterfly-favicon.png"><link rel="apple-touch-icon" href="/assets/ownerz-butterfly-favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600;700&family=Inter:wght@400;500;600&family=Orbitron:wght@600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}body{margin:0;height:340svh;background:#04061a;color:#f4f6ff;font-family:Inter,system-ui,sans-serif;overflow-x:hidden}
.stage{position:fixed;inset:0;overflow:hidden;background:linear-gradient(rgba(3,5,22,.16),rgba(3,5,22,.58)),url('/assets/ownerz_cosmic_background.png') center/cover}
.stage:after{content:"";position:absolute;inset:0;background:radial-gradient(circle at 50% 44%,transparent 0 36%,rgba(2,3,16,.55) 80%);pointer-events:none}
#gl{position:absolute;inset:0;width:100%;height:100%;display:block}
header{position:absolute;z-index:20;top:0;left:0;right:0;display:flex;justify-content:space-between;align-items:center;padding:16px clamp(18px,4vw,52px)}
.brand img{display:block;width:min(230px,48vw);height:auto;max-height:58px;object-fit:contain;object-position:left center}
nav{display:flex;gap:22px}nav a{font:600 11px "IBM Plex Mono",monospace;letter-spacing:.2em;text-transform:uppercase;color:#c8d2f5;text-decoration:none}
.announcement{position:absolute;z-index:19;top:84px;left:50%;transform:translateX(-50%);padding:8px 14px;border:1px solid rgba(143,216,255,.38);border-radius:999px;background:rgba(5,10,34,.62);backdrop-filter:blur(14px);white-space:nowrap;font-size:13px;color:#dbe4ff}
.announcement strong{font:700 10px "IBM Plex Mono",monospace;letter-spacing:.24em;color:#8fd8ff}
.message{position:absolute;z-index:10;left:50%;top:58%;width:min(920px,92vw);transform:translate(-50%,-50%);text-align:center;text-shadow:0 8px 44px rgba(0,0,0,.78);pointer-events:none}
.message a{pointer-events:auto}
.eyebrow{margin:0 0 16px;font:700 11px "IBM Plex Mono",monospace;letter-spacing:.34em;text-transform:uppercase;color:#8fd8ff}
h1{margin:0;font:800 clamp(44px,8.2vw,104px)/1.02 Orbitron,Inter,sans-serif;text-transform:uppercase;text-wrap:balance}
.lede{max-width:640px;margin:22px auto 0;font-size:clamp(17px,2vw,22px);line-height:1.5;color:#e2e8ff}
.actions{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;margin-top:28px}
.button{display:inline-flex;align-items:center;min-height:46px;padding:11px 18px;border:1px solid rgba(203,214,245,.36);border-radius:999px;background:rgba(10,16,48,.72);backdrop-filter:blur(12px);color:#fff;font:700 11px "IBM Plex Mono",monospace;letter-spacing:.16em;text-transform:uppercase;text-decoration:none}
.button.primary{background:#fff;color:#07102e;border-color:#fff}
.tools{position:absolute;z-index:12;left:50%;bottom:54px;transform:translateX(-50%);display:flex;gap:8px;flex-wrap:wrap;justify-content:center;width:min(920px,94vw)}
.tools span{padding:8px 12px;border:1px solid rgba(143,216,255,.34);border-radius:999px;background:rgba(7,11,34,.58);backdrop-filter:blur(10px);font:700 10px "IBM Plex Mono",monospace;letter-spacing:.14em;text-transform:uppercase;color:#dbe4ff}
.progress{position:absolute;z-index:20;left:clamp(20px,6vw,88px);right:clamp(20px,6vw,88px);bottom:26px;height:2px;background:rgba(203,214,245,.18)}
.progress i{display:block;height:100%;width:calc(var(--p,0)*100%);background:linear-gradient(90deg,#8fd8ff,#b7a6ff,#ffb37a)}
.scroll{position:absolute;z-index:20;right:clamp(18px,4vw,52px);bottom:44px;font:600 10px "IBM Plex Mono",monospace;letter-spacing:.28em;text-transform:uppercase;color:#c8d2f5;writing-mode:vertical-rl}
.loading{position:absolute;z-index:15;left:50%;top:30%;transform:translateX(-50%);font:600 10px "IBM Plex Mono",monospace;letter-spacing:.3em;text-transform:uppercase;color:#8fd8ff;transition:opacity .5s}
.loading.done{opacity:0}
@media(max-width:760px){header{padding:12px 16px}.brand img{width:min(190px,52vw);max-height:48px}nav a:nth-child(2){display:none}.announcement{top:70px;max-width:calc(100vw - 24px);overflow:hidden;text-overflow:ellipsis}.announcement span{display:none}.message{top:58%}h1{font-size:clamp(38px,12vw,58px)}.lede{font-size:16px}.tools{bottom:48px}.tools span{padding:7px 9px;font-size:9px}.scroll{display:none}}
@media(prefers-reduced-motion:reduce){body{height:auto}.stage{position:relative;min-height:100svh}.progress,.scroll{display:none}}
</style>
<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"}}</script>
</head><body><main class="stage">
<canvas id="gl" aria-hidden="true"></canvas>
<header><a class="brand" href="/" aria-label="Ownerz home"><img src="/assets/ownerz_logotype.webp" width="900" height="324" alt="Ownerz"></a><nav><a href="/developers">Developers</a><a href="/pricing">Pricing</a><a href="/status">Status</a></nav></header>
<div class="announcement"><strong>// New integration</strong> <span>Proton Mail is now an Ownerz channel.</span></div>
<div class="loading" id="loading">Loading the butterfly</div>
<section class="message"><p class="eyebrow">// Ownerz MCP</p><h1>Private tools<br>for agents.</h1><p class="lede">Quote first. Run sensitive document tools. Verify every result with a signed receipt.</p><div class="actions"><a class="button primary" href="/developers">Connect MCP ↗</a><a class="button" href="/pricing">See pricing</a></div></section>
<div class="tools" aria-label="Ownerz tools"><span>PDF to text</span><span>Text to PDF</span><span>Redact PII</span><span>Summarize</span></div>
<div class="progress"><i></i></div><div class="scroll">Scroll</div>
</main>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const canvas=document.getElementById('gl');
const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(42,1,.1,100);camera.position.set(0,.4,9);camera.lookAt(0,0,0);
scene.add(new THREE.AmbientLight(0xbdc9ff,1.5));
const key=new THREE.DirectionalLight(0xffffff,2.4);key.position.set(4,6,6);scene.add(key);
const rim=new THREE.PointLight(0x8fd8ff,90,30);rim.position.set(-5,2,5);scene.add(rim);
const warm=new THREE.PointLight(0xffb37a,18,24);warm.position.set(4,-3,4);scene.add(warm);
let mixer=null,action=null,model=null,duration=2;
new GLTFLoader().load('/assets/ownerz-butterfly-animated.glb?v=2',g=>{
  model=g.scene;
  const box=new THREE.Box3().setFromObject(model);const size=box.getSize(new THREE.Vector3());const center=box.getCenter(new THREE.Vector3());
  const scale=2.9/Math.max(size.x,size.y);model.scale.setScalar(scale);model.position.sub(center.multiplyScalar(scale));model.position.y+=1.15;model.position.x+=1.35;
  scene.add(model);
  if(g.animations.length){mixer=new THREE.AnimationMixer(model);action=mixer.clipAction(g.animations[0]);duration=g.animations[0].duration;action.play();action.paused=true;}
  document.getElementById('loading').classList.add('done');
},undefined,()=>{document.getElementById('loading').textContent='Butterfly unavailable';});
function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
addEventListener('resize',resize);resize();
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
let target=0,progress=0;
function onScroll(){const max=document.body.scrollHeight-innerHeight;target=max>0?Math.min(1,Math.max(0,scrollY/max)):0;document.documentElement.style.setProperty('--p',target.toFixed(4));}
addEventListener('scroll',onScroll,{passive:true});onScroll();
const clock=new THREE.Clock();let phase=0;
function tick(){
  requestAnimationFrame(tick);
  const dt=Math.min(clock.getDelta(),.05);
  progress+=(target-progress)*.07;
  if(!reduced)phase+=dt*(1.05+progress*1.8);
  if(action){action.time=(phase+progress*duration*3)%duration;mixer.update(0);}
  if(model){model.rotation.y=-.18+progress*.75;model.rotation.x=.06-progress*.16;model.position.x=1.35-progress*.7;model.position.y=1.15-progress*.25+Math.sin(phase*Math.PI*2/duration)*.05;}
  renderer.render(scene,camera);
}
tick();
</script></body></html>`;
}
