import { pageShell } from "./payment-links";

// Media Studio: capture + edit run locally in the browser (native APIs,
// no dependency, no upload). Saving reuses the Paid File Unlock encrypted
// storage (AES-256-GCM chunks client-side, key escrow declared there).
export function mediaStudioPage(): string {
  const body = `<main class="card ms">
<p class="eyebrow">// Media Studio · LOCAL</p>
<h1>Capture. Edit. Keep it yours.</h1>
<p class="small">Camera and microphone start only when you tap. Nothing uploads while you capture or edit.
Real file type is verified from bytes: a PDF renamed .mp3 is rejected. Local work is free;
saving or selling uses encrypted storage priced by size x retention, quoted before any charge.</p>
<p class="small caps">Caps: photo 10 MiB / 40 MP · video 50 MiB / 5 min (record max 60s) · audio 25 MiB / 5 min · save up to 5 MiB.
Exports: photo PNG/JPEG/WebP · video WebM (browser codec; no fake MP4) · audio WAV.</p>

<section id="toolFocus" aria-label="Selected media tool" hidden><h2 id="toolFocusTitle"></h2><p id="toolFocusHint" class="small"></p></section>
<section id="editTask" aria-label="Agent-prepared edit task" hidden>
<h2>Agent-prepared edit task</h2>
<p id="editTaskTitle" class="status" role="status"></p>
<p id="editTaskInstructions"></p>
<p id="editTaskMeta" class="small"></p>
<p class="small">This is a bearer link: share it like a key. It expires, and completes once.
Ownerz and your agent cannot see your camera, microphone, or file. They receive metadata
only when you finish, plus the unlock link if you choose to save one. You can change every setting.</p>
<div class="row">
<button type="button" id="editTaskCancel" class="secondary">Cancel this task</button>
</div>
<p id="editTaskStatus" class="status" role="status"></p>
</section>

<section aria-label="Capture">
<h2>1. Capture or open</h2>
<div class="row">
<button type="button" id="camBtn">Enable camera</button>
<button type="button" id="micBtn" class="secondary">Enable microphone</button>
<button type="button" id="stopTracks" class="secondary" disabled>Stop camera/mic</button>
</div>
<div class="row">
<label>Camera<select id="camSel"><option value="">Default</option></select></label>
<label>Microphone<select id="micSel"><option value="">Default</option></select></label>
<label>Facing<select id="facing"><option value="environment">Back camera</option><option value="user">Front camera</option></select></label>
</div>
<p id="recState" class="status" role="status">Camera and microphone are off.</p>
<video id="preview" playsinline muted hidden></video>
<div class="row">
<button type="button" id="photoBtn" disabled>Take photo</button>
<button type="button" id="videoBtn" disabled>Record video</button>
<button type="button" id="audioBtn" disabled>Record audio</button>
<button type="button" id="stopRec" class="secondary" disabled>Stop recording</button>
</div>
<p class="small">Timer: <span id="timer">0.0s</span></p>
<div class="row">
<label>Open photo<input id="openPhoto" type="file" accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif" capture="environment"></label>
<label>Open video<input id="openVideo" type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" capture="environment"></label>
<label>Open audio<input id="openAudio" type="file" accept="audio/mpeg,audio/wav,audio/ogg,audio/flac,.mp3,.wav,.ogg,.flac" capture></label>
</div>
</section>

<section aria-label="Editor">
<h2>2. Edit</h2>
<p id="fileInfo" class="status" role="status">No file yet. Capture or open one.</p>
<div id="photoEd" hidden>
<canvas id="photoCanvas"></canvas>
<div class="row" id="presets"></div>
<div class="grid" id="sliders"></div>
<div class="row">
<button type="button" data-rot="-90" class="secondary">Rotate left</button>
<button type="button" data-rot="90" class="secondary">Rotate right</button>
<button type="button" id="flipBtn" class="secondary">Flip</button>
<label>Resize width<input id="resizeW" type="number" min="16" max="8000" placeholder="Original"></label>
<label>Crop % center<input id="cropPct" type="number" min="10" max="100" value="100"></label>
<label>Quality %<input id="photoQuality" type="number" min="10" max="100" value="92"></label>
<label>Watermark text<input id="watermarkText" maxlength="60" placeholder="Optional"></label>
<label>Blur region X %<input id="blurX" type="number" min="0" max="95" placeholder="Off"></label>
<label>Blur Y %<input id="blurY" type="number" min="0" max="95" placeholder="Off"></label>
<label>Blur width %<input id="blurW" type="number" min="1" max="100" placeholder="Off"></label>
<label>Blur height %<input id="blurH" type="number" min="1" max="100" placeholder="Off"></label>
<label>Export<select id="photoFmt"><option value="image/png">PNG</option><option value="image/jpeg">JPEG</option><option value="image/webp">WebP</option></select></label>
<button type="button" id="photoExport">Export photo</button>
</div>
<p class="small">Re-encoded on export: EXIF and metadata are stripped. Blur region is manual (you choose it; no face detection).</p>
</div>
<div id="videoEd" hidden>
<video id="videoEl" controls playsinline></video>
<div class="grid">
<label>Trim start (s)<input id="vStart" type="number" min="0" step="0.1" value="0"></label>
<label>Trim end (s)<input id="vEnd" type="number" min="0" step="0.1"></label>
<label>Filter<select id="vFilter"><option value="none">None</option><option value="grayscale(1)">Mono</option><option value="sepia(.7)">Sepia</option><option value="saturate(1.6)">Vivid</option><option value="contrast(1.25)">Contrast</option></select></label>
<label>Volume<input id="vVol" type="range" min="0" max="1" step="0.05" value="1"></label>
<label>Resize width<input id="vWidth" type="number" min="160" max="3840" placeholder="Original"></label>
<label>Bitrate kbps<input id="vBitrate" type="number" min="200" max="20000" value="8000"></label>
<label>Speed<select id="vSpeed"><option>0.5</option><option selected>1</option><option>1.5</option><option>2</option></select></label>
</div>
<div class="row">
<button type="button" id="posterBtn" class="secondary">Extract poster frame</button>
<button type="button" id="vAudioBtn" class="secondary">Extract audio (WAV)</button>
<button type="button" id="videoExport">Export video (WebM)</button>
</div>
<p class="small">Export re-encodes in real time with your browser codec (WebM). MP4 export is not claimed.</p>
</div>
<div id="audioEd" hidden>
<canvas id="wave" width="880" height="140"></canvas>
<audio id="audioEl" controls></audio>
<div class="grid">
<label>Trim start (s)<input id="aStart" type="number" min="0" step="0.1" value="0"></label>
<label>Trim end (s)<input id="aEnd" type="number" min="0" step="0.1"></label>
<label>Gain<input id="aGain" type="range" min="0" max="2" step="0.05" value="1"></label>
<label>Fade in (s)<input id="aFadeIn" type="number" min="0" max="10" step="0.1" value="0"></label>
<label>Fade out (s)<input id="aFadeOut" type="number" min="0" max="10" step="0.1" value="0"></label>
<label>Speed<select id="aSpeed"><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option></select></label>
<label>Reverse<select id="aReverse"><option value="">No</option><option value="1">Yes</option></select></label>
<label>Normalize<select id="aNorm"><option value="">No</option><option value="1">Yes</option></select></label>
</div>
<button type="button" id="audioExport">Export audio (WAV)</button>
<p class="small">WAV export only; no fake MP3 encoding is claimed.</p>
</div>
</section>

<section aria-label="Save">
<h2>3. Download or save</h2>
<div class="row">
<button type="button" id="downloadBtn" disabled>Download result</button>
<button type="button" id="retakeBtn" class="secondary" disabled>Delete / retake</button>
</div>
<label>Listing title<input id="saveTitle" maxlength="80" placeholder="What the buyer sees"></label>
<div class="row">
<label>Price (USD)<input id="savePrice" type="number" min="0.01" max="100" step="0.01" value="5"></label>
<label>Retention<select id="saveDays"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select></label>
<label>Visibility<select id="saveVis"><option value="unlisted">Unlisted link</option><option value="listed">Listed in Marketplace</option></select></label>
</div>
<p id="saveQuote" class="status" role="status">Export a result up to 5 MiB to see the exact storage quote.</p>
<button type="button" id="saveBtn" disabled>Save encrypted + create unlock link</button>
<p class="small">Encrypted in this tab before upload (AES-256-GCM chunks, filename included).
Ownerz escrows the wrapped key and releases it after verified payment: key escrow, not
end-to-end encryption against Ownerz. The server cannot verify the encrypted plaintext type;
your tab binds the detected type, duration, and SHA-256 before encryption. Deleted at expiry.</p>
<p id="saveResult" class="status" role="status"></p>
</section>
<section aria-label="My edits" id="myEdits">
<h2>4. My edits</h2>
<p class="small">Agent-prepared tasks and saved Media Studio unlocks for your signed-in
account on the selected network, plus recent exports from this browser only.
Local recents are metadata (name, type, size, hash): no media, no thumbnails,
nothing uploaded. Remove them any time.</p>
<p id="myEditsStatus" class="status" role="status">Loading your edits...</p>
<p class="small">Need metadata removal without re-encoding? Use the existing <a href="/?tool=clean_metadata#catalog">Clean Metadata</a> tool (JPEG/PNG/WebP/GIF, MP4/MOV/M4A/WebM, MP3/WAV/OGG/FLAC, PDF). Photo exports here also strip EXIF by re-encode.</p>
<h3>Agent-prepared tasks</h3>
<div id="myEditLinks"></div>
<h3>Saved unlocks</h3>
<div id="mySavedUnlocks"></div>
<h3>Recent on this device</h3>
<div id="myLocalRecent"></div>
<h3>Everyday tools</h3>
<div id="myEveryday"><p class="small">Loading everyday objects...</p></div>
<script>
(function(){
  var box=document.getElementById("myEveryday");if(!box)return;
  var recent=[];try{recent=JSON.parse(localStorage.getItem("ownerz-everyday-recent")||"[]")}catch(e){}
  var recentHtml=recent.length?("<p class=\"small\">Recent on this device: "+recent.slice(0,10).map(function(r){
    return '<a href="/everyday/'+String(r.tool).replace(/[^a-z0-9_]/g,"")+'">'+String(r.tool).replace(/[<>&"]/g,"")+"</a>"}).join(" · ")+"</p>"):"";
  fetch("/api/everyday-objects",{headers:{"x-ownerz-csrf":"1"}}).then(function(r){return r.ok?r.json():null}).then(function(d){
    if(!d){box.innerHTML=recentHtml+'<p class="small">Sign in to see stored short links, bio pages, polls, forms and booking pages.</p>';return}
    var items=d.items||[];
    box.innerHTML=recentHtml+(items.length?items.slice(0,20).map(function(i){
      return '<p class="small"><a href="'+i.url+'">'+i.kind+" /"+i.slug+'</a> · '+i.response_count+' responses · expires '+new Date(i.expires_at*1000).toLocaleString()+' · <a href="/expiring">extend</a></p>'}).join("")
      :'<p class="small">No stored everyday objects yet. <a href="/everyday/short_link">Create a short link</a></p>');
  }).catch(function(){box.innerHTML=recentHtml});
})();
</script>
<div class="row">
<button type="button" id="myEditsRefresh" class="secondary">Refresh my edits</button>
<button type="button" id="myEditsMore" class="secondary" hidden>Show more</button>
<button type="button" id="myLocalClear" class="secondary">Clear local recents</button>
</div>
</section>
</main>
<style>
.ms{max-width:960px}.ms section{border-top:1px solid rgba(112,145,255,.25);margin-top:26px;padding-top:8px}
.ms h2{font-family:Orbitron,Inter,sans-serif;font-size:18px;letter-spacing:.05em}
.ms .row{display:flex;gap:10px;flex-wrap:wrap;align-items:end}.ms .row>*{flex:1 1 160px}
.ms .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.ms button{width:auto}.ms video,.ms canvas,.ms audio{width:100%;max-height:52vh;background:#02040a;border:1px solid rgba(112,145,255,.35);margin:12px 0}
.ms .caps{border:1px solid rgba(112,145,255,.3);padding:10px 12px}
.ms.recording #recState{color:#ffb4b4;font-weight:700}
.ms h3{font-size:14px;letter-spacing:.06em;text-transform:uppercase;color:#a9b6d9;margin:18px 0 6px}
.ms .editrow{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;border-top:1px solid rgba(91,112,168,.25);padding:10px 0;overflow-wrap:anywhere}
.ms .editrow .meta{flex:1 1 220px;min-width:0}
.ms .editrow button{flex:none}
.ms .pill{display:inline-block;border:1px solid rgba(153,176,255,.55);border-radius:2px;padding:2px 8px;font-size:11px;letter-spacing:.1em;text-transform:uppercase;margin-left:8px}
@media(max-width:640px){.ms .row>*{flex:1 1 100%}.ms button{width:100%}}
</style>
<script src="/assets/media-studio.js?v=0.33.1"></script>`;
  return pageShell("Media Studio", "/media-studio", body);
}
