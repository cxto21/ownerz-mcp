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
<p class="small">Need metadata removal without re-encoding? Use the existing <a href="/app?tool=clean_metadata">Clean Metadata</a> tool (JPEG/PNG/WebP/GIF, MP4/MOV/M4A/WebM, MP3/WAV/OGG/FLAC, PDF). Photo exports here also strip EXIF by re-encode.</p>
<h3>Agent-prepared tasks</h3>
<div id="myEditLinks"></div>
<h3>Saved unlocks</h3>
<div id="mySavedUnlocks"></div>
<h3>Recent on this device</h3>
<div id="myLocalRecent"></div>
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
<script>${MEDIA_STUDIO_JS}</script>`;
  return pageShell("Media Studio", "/media-studio", body);
}

const MEDIA_STUDIO_JS = String.raw`
"use strict";
var $=function(id){return document.getElementById(id)};
var state={stream:null,recorder:null,chunks:[],recKind:null,recStart:0,timerInt:null,
  file:null,detected:null,result:null,resultName:"",photo:null,photoState:null,
  audioBuffer:null,objectUrls:[],editTask:null,editToken:"",editDone:false};
function status(m){$("fileInfo").textContent=m}
function recStatus(m){$("recState").textContent=m}
function objUrl(blob){var u=URL.createObjectURL(blob);state.objectUrls.push(u);return u}
function cleanupUrls(){state.objectUrls.forEach(function(u){URL.revokeObjectURL(u)});state.objectUrls=[]}

/* --- Secure type identification (mirror of server media-inspect) --- */
var EXT={jpeg:["jpg","jpeg"],png:["png"],webp:["webp"],gif:["gif"],mp4:["mp4","m4v"],mov:["mov"],webm:["webm"],mp3:["mp3"],wav:["wav"],ogg:["ogg","oga","opus"],flac:["flac"],pdf:["pdf"]};
var MIME={jpeg:["image/jpeg"],png:["image/png"],webp:["image/webp"],gif:["image/gif"],mp4:["video/mp4"],mov:["video/quicktime"],webm:["video/webm","audio/webm"],mp3:["audio/mpeg","audio/mp3"],wav:["audio/wav","audio/x-wav","audio/wave"],ogg:["audio/ogg","video/ogg","application/ogg"],flac:["audio/flac","audio/x-flac"],pdf:["application/pdf"]};
var KIND={jpeg:"image",png:"image",webp:"image",gif:"image",mp4:"video",mov:"video",webm:"video",mp3:"audio",wav:"audio",ogg:"audio",flac:"audio",pdf:"document"};
function asc(b,o,n){var s="";for(var i=0;i<n;i++)s+=String.fromCharCode(b[o+i]||0);return s}
function detect(b){
  if(b.length<16)throw new Error("Rejected: file is too small or truncated to identify safely.");
  var f=null;
  if(asc(b,0,5)==="%PDF-")f="pdf";
  else if(b[0]===255&&b[1]===216&&b[2]===255)f="jpeg";
  else if(b[0]===137&&asc(b,1,3)==="PNG")f="png";
  else if(asc(b,0,4)==="GIF8")f="gif";
  else if(asc(b,0,4)==="RIFF"&&asc(b,8,4)==="WEBP")f="webp";
  else if(asc(b,0,4)==="RIFF"&&asc(b,8,4)==="WAVE")f="wav";
  else if(asc(b,4,4)==="ftyp")f=asc(b,8,2)==="qt"?"mov":"mp4";
  else if(b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163){
    var head=asc(b,0,Math.min(b.length,4096));
    if(head.indexOf("webm")<0)throw new Error("Rejected: EBML container is not WebM (MKV is not accepted).");
    f="webm";
  }
  else if(asc(b,0,4)==="fLaC")f="flac";
  else if(asc(b,0,4)==="OggS"){
    var oh=asc(b,0,Math.min(b.length,512));
    if(oh.indexOf("vorbis")<0&&oh.indexOf("OpusHead")<0)throw new Error("Rejected: Ogg holds neither Vorbis nor Opus.");
    f="ogg";
  }
  else if(asc(b,0,3)==="ID3"||(b[0]===255&&(b[1]&224)===224)){
    var o=0;
    if(asc(b,0,3)==="ID3"){var sz=((b[6]&127)<<21)|((b[7]&127)<<14)|((b[8]&127)<<7)|(b[9]&127);o=10+sz+((b[5]&16)?10:0);
      if(asc(b,o,5)==="%PDF-")throw new Error("Rejected: this is a PDF with an ID3 tag, not an MP3.");}
    var found=-1;
    for(var i=o;i+4<=Math.min(b.length,o+8192);i++){
      if(b[i]===255&&(b[i+1]&224)===224&&(b[i+1]&24)!==8&&(b[i+2]&240)!==240&&(b[i+2]&12)!==12){found=i;break}}
    if(found<0||((b[found+1]>>1)&3)!==1)throw new Error("Rejected: no valid MP3 audio frame found (this is not really an MP3).");
    f="mp3";
  }
  if(!f)throw new Error("Rejected: unrecognized file signature. Supported: JPEG, PNG, WebP, GIF, MP4, MOV, WebM, MP3, WAV, OGG, FLAC.");
  var head2=asc(b,0,Math.min(b.length,4096));
  var markers=[["%PDF-","pdf"],["PK\x03\x04","zip"],["\x7fELF","elf"],["<script","html"]];
  for(var m=0;m<markers.length;m++){var at=head2.indexOf(markers[m][0]);
    if(at>0&&markers[m][1]!==f)throw new Error("Rejected: second "+markers[m][1].toUpperCase()+" signature at offset "+at+" (possible polyglot).");}
  return {format:f,kind:KIND[f],mime:MIME[f][0],extension:EXT[f][0]};
}
function checkFile(file,det,meta){
  meta=meta||{};
  if(det.kind==="document")throw new Error("Rejected: this file is really a "+det.format.toUpperCase()+" document, not media.");
  var ext=(file.name||"").indexOf(".")>=0?file.name.split(".").pop().toLowerCase():"";
  if(ext&&EXT[det.format].indexOf(ext)<0)
    throw new Error("Rejected: file is really "+det.format.toUpperCase()+" but is named ."+ext+". Disguised extensions are not accepted.");
  var mime=(file.type||"").split(";")[0].toLowerCase();
  if(mime&&mime!=="application/octet-stream"&&MIME[det.format].indexOf(mime)<0)
    throw new Error("Rejected: declared type "+mime+" does not match the real "+det.format.toUpperCase()+" content.");
  var caps={image:10*1024*1024,video:50*1024*1024,audio:25*1024*1024};
  if(file.size>caps[det.kind])throw new Error("Rejected: "+det.kind+" exceeds its size cap.");
  if(meta.width&&meta.height){
    if(det.kind==="image"&&(meta.width>12000||meta.height>12000||meta.width*meta.height>40000000))
      throw new Error("Rejected: photo exceeds 40 MP / 12000px per side (decompression bomb guard).");
    if(det.kind==="video"&&(meta.width>3840||meta.height>3840||meta.width*meta.height>3840*2160))
      throw new Error("Rejected: video resolution exceeds 3840x2160.");
  }
  if(meta.duration!==undefined&&det.kind!=="image"&&(!isFinite(meta.duration)||meta.duration<=0||meta.duration>300))
    throw new Error("Rejected: duration exceeds the 5 minute cap or is unreadable.");
}
async function inspectBlob(blob,name){
  var head=new Uint8Array(await blob.slice(0,256*1024).arrayBuffer());
  var file=new File([blob],name,{type:blob.type});
  var det=detect(head);checkFile(file,det,{});
  return {file:file,detected:det};
}

/* --- Capture --- */
async function listDevices(){
  try{var devs=await navigator.mediaDevices.enumerateDevices();
    var fill=function(sel,kind){var cur=sel.value;sel.innerHTML='<option value="">Default</option>';
      devs.filter(function(d){return d.kind===kind}).forEach(function(d,i){
        var o=document.createElement("option");o.value=d.deviceId;
        o.textContent=d.label||(kind==="videoinput"?"Camera ":"Microphone ")+(i+1);sel.appendChild(o)});
      sel.value=cur};
    fill($("camSel"),"videoinput");fill($("micSel"),"audioinput");
  }catch(e){}
}
function stopTracks(){
  if(state.stream){state.stream.getTracks().forEach(function(t){t.stop()});state.stream=null}
  $("preview").hidden=true;$("preview").srcObject=null;
  ["photoBtn","videoBtn","audioBtn","stopTracks"].forEach(function(id){$(id).disabled=true});
  recStatus("Camera and microphone are off.");
}
async function enable(kind){
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){
    recStatus("This browser does not expose camera/microphone capture. Use the file open buttons instead.");return}
  stopTracks();
  var constraints={};
  if(kind!=="audio")constraints.video=$("camSel").value?{deviceId:{exact:$("camSel").value}}
    :{facingMode:{ideal:$("facing").value},width:{ideal:1920},height:{ideal:1080}};
  if(kind!=="video")constraints.audio=$("micSel").value?{deviceId:{exact:$("micSel").value}}:true;
  if(kind==="camera")constraints.audio=true;
  try{
    state.stream=await navigator.mediaDevices.getUserMedia(constraints);
  }catch(e){recStatus("Permission denied or device unavailable. Nothing was captured.");return}
  var hasVideo=state.stream.getVideoTracks().length>0,hasAudio=state.stream.getAudioTracks().length>0;
  if(hasVideo){$("preview").srcObject=state.stream;$("preview").hidden=false;$("preview").play().catch(function(){})}
  $("photoBtn").disabled=!hasVideo;$("videoBtn").disabled=!hasVideo;
  $("audioBtn").disabled=!hasAudio;$("stopTracks").disabled=false;
  recStatus((hasVideo?"Camera on. ":"")+(hasAudio?"Microphone on. ":"")+"Nothing is recording yet.");
  listDevices();
}
$("camBtn").onclick=function(){enable("camera")};
$("micBtn").onclick=function(){enable("audio")};
$("stopTracks").onclick=stopTracks;
window.addEventListener("pagehide",function(){stopTracks();cleanupUrls()});
document.addEventListener("visibilitychange",function(){
  if(document.hidden&&state.recorder&&state.recorder.state==="recording")stopRecording()});

function startTimer(maxSec){
  state.recStart=Date.now();
  state.timerInt=setInterval(function(){
    var s=(Date.now()-state.recStart)/1000;$("timer").textContent=s.toFixed(1)+"s";
    if(s>=maxSec)stopRecording();
  },100);
}
function stopTimer(){clearInterval(state.timerInt);$("timer").textContent="0.0s"}
function pickMime(candidates){
  for(var i=0;i<candidates.length;i++)
    if(window.MediaRecorder&&MediaRecorder.isTypeSupported(candidates[i]))return candidates[i];
  return "";
}
function startRecording(kind){
  if(!state.stream)return;
  var mime=kind==="video"
    ?pickMime(["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm","video/mp4"])
    :pickMime(["audio/webm;codecs=opus","audio/webm","audio/mp4","audio/ogg;codecs=opus"]);
  if(!window.MediaRecorder){recStatus("Recording is not supported in this browser.");return}
  state.chunks=[];state.recKind=kind;
  state.recorder=new MediaRecorder(state.stream,mime?{mimeType:mime,videoBitsPerSecond:Math.min(20000,Math.max(200,Number($("vBitrate").value||8000)))*1000,audioBitsPerSecond:128000}:undefined);
  state.recorder.ondataavailable=function(e){if(e.data.size)state.chunks.push(e.data)};
  state.recorder.onstop=async function(){
    stopTimer();document.querySelector(".ms").classList.remove("recording");
    $("stopRec").disabled=true;
    var type=state.recorder.mimeType||mime||(kind==="video"?"video/webm":"audio/webm");
    var blob=new Blob(state.chunks,{type:type.split(";")[0]});
    var ext=type.indexOf("mp4")>=0?(kind==="video"?"mp4":"m4a"):type.indexOf("ogg")>=0?"ogg":"webm";
    recStatus("Recording stopped. Verifying real type locally...");
    try{
      if(kind==="audio"&&ext==="webm"){
        // Decode and re-export as WAV so the saved type is exact.
        var buf=await decodeAudio(blob);
        blob=encodeWav(buf);ext="wav";
      }
      if(kind==="audio"&&ext==="m4a")throw new Error("This browser records audio as M4A, which Media Studio does not accept. Open an MP3/WAV/OGG/FLAC file instead.");
      await loadBlob(blob,"ownerz-"+kind+"-"+Date.now()+"."+ext);
      recStatus("Captured and verified locally. Camera/mic state unchanged; stop them anytime.");
    }catch(e){status(e.message);recStatus("Capture rejected locally; nothing uploaded.")}
  };
  state.recorder.start(250);
  document.querySelector(".ms").classList.add("recording");
  $("stopRec").disabled=false;
  recStatus("● Recording "+kind+" (max "+(kind==="video"?"60s":"5 min")+"). Tap Stop recording to finish.");
  startTimer(kind==="video"?60:300);
}
function stopRecording(){if(state.recorder&&state.recorder.state==="recording")state.recorder.stop()}
$("videoBtn").onclick=function(){startRecording("video")};
$("audioBtn").onclick=function(){startRecording("audio")};
$("stopRec").onclick=stopRecording;
$("photoBtn").onclick=async function(){
  var v=$("preview");if(!v.videoWidth)return;
  var c=document.createElement("canvas");var tw=Number($("vWidth").value||0);c.width=tw>=160?Math.min(3840,Math.round(tw)):v.videoWidth;c.height=Math.max(2,Math.round(c.width*v.videoHeight/v.videoWidth));
  c.getContext("2d").drawImage(v,0,0);
  c.toBlob(async function(blob){
    try{await loadBlob(blob,"ownerz-photo-"+Date.now()+".jpg")}catch(e){status(e.message)}
  },"image/jpeg",0.92);
};

/* --- Load + decode validation --- */
async function loadBlob(blob,name){
  var checked=await inspectBlob(blob,name);
  state.file=checked.file;state.detected=checked.detected;state.result=null;
  $("downloadBtn").disabled=true;$("retakeBtn").disabled=false;$("saveBtn").disabled=true;
  ["photoEd","videoEd","audioEd"].forEach(function(id){$(id).hidden=true});
  var det=checked.detected;
  if(det.kind==="image"){
    var bmp=await createImageBitmap(blob).catch(function(){throw new Error("Rejected: image does not decode (corrupt or truncated).")});
    checkFile(checked.file,det,{width:bmp.width,height:bmp.height});
    state.photo=bmp;state.photoState={brightness:100,contrast:100,saturate:100,grayscale:0,sepia:0,blur:0,rotate:0,flip:1};
    syncSliders();drawPhoto();$("photoEd").hidden=false;
    status("Verified "+det.format.toUpperCase()+" photo, "+bmp.width+"x"+bmp.height+", "+
      Math.round(blob.size/1024)+" KiB. Local only.");
    setResult(blob,name);
  }else if(det.kind==="video"){
    var url=objUrl(blob);var v=$("videoEl");v.src=url;
    await new Promise(function(res,rej){v.onloadedmetadata=res;v.onerror=function(){rej(new Error("Rejected: video does not decode in this browser (corrupt, truncated, or unsupported codec)."))}});
    if(!isFinite(v.duration)){
      // MediaRecorder WebM often reports Infinity until a seek forces
      // the browser to compute the real duration.
      await new Promise(function(res){var to=setTimeout(res,3000);
        v.ondurationchange=function(){if(isFinite(v.duration)){clearTimeout(to);res()}};
        try{v.currentTime=1e7}catch(e){clearTimeout(to);res()}});
      try{v.currentTime=0}catch(e){}
    }
    checkFile(checked.file,det,{width:v.videoWidth,height:v.videoHeight,duration:v.duration});
    $("vEnd").value=v.duration.toFixed(1);$("videoEd").hidden=false;
    status("Verified "+det.format.toUpperCase()+" video, "+v.videoWidth+"x"+v.videoHeight+", "+
      v.duration.toFixed(1)+"s, "+Math.round(blob.size/1024)+" KiB. Local only.");
    setResult(blob,name);
  }else{
    var buf=await decodeAudio(blob);
    checkFile(checked.file,det,{duration:buf.duration});
    if(buf.sampleRate>192000)throw new Error("Rejected: sample rate exceeds 192 kHz.");
    state.audioBuffer=buf;$("audioEl").src=objUrl(blob);
    $("aEnd").value=buf.duration.toFixed(1);drawWave(buf);$("audioEd").hidden=false;
    status("Verified "+det.format.toUpperCase()+" audio, "+buf.duration.toFixed(1)+"s, "+
      buf.sampleRate+" Hz, "+buf.numberOfChannels+"ch. Local only.");
    setResult(blob,name);
  }
  applyEditPreset();
}
function setResult(blob,name){
  state.result=blob;state.resultName=name;
  $("downloadBtn").disabled=false;updateQuote();
}
function editTaskStatus(m){var el=$("editTaskStatus");if(el)el.textContent=m}
function applyEditPreset(){
  var t=state.editTask;if(!t||!state.detected)return;
  var p=t.preset||{};
  if(t.title&&!$("saveTitle").value)$("saveTitle").value=t.title;
  if(p.retention_days)$("saveDays").value=String(p.retention_days);
  if(state.detected.kind==="image"&&t.media_kind==="photo"){
    if(p.filter){var names={original:"Original",vivid:"Vivid",mono:"Mono",warm:"Warm",cool:"Cool",soft:"Soft"};
      var btn=document.querySelector('[data-preset="'+names[p.filter]+'"]');if(btn)btn.click()}
    if(p.rotate_degrees&&state.photoState){state.photoState.rotate=p.rotate_degrees;drawPhoto()}
    if(p.flip&&state.photoState){state.photoState.flip=-1;drawPhoto()}
    if(p.resize_width)$("resizeW").value=p.resize_width;
    if(p.crop_percent)$("cropPct").value=p.crop_percent;
    if(p.export_format)$("photoFmt").value="image/"+p.export_format;
    if(p.quality)$("photoQuality").value=p.quality;
    if(p.watermark_text)$("watermarkText").value=p.watermark_text;
    if(p.blur_x_percent!==undefined)$("blurX").value=p.blur_x_percent;
    if(p.blur_y_percent!==undefined)$("blurY").value=p.blur_y_percent;
    if(p.blur_width_percent!==undefined)$("blurW").value=p.blur_width_percent;
    if(p.blur_height_percent!==undefined)$("blurH").value=p.blur_height_percent;
    drawPhoto();
  }else if(state.detected.kind==="video"&&t.media_kind==="video"){
    if(p.trim_start_seconds!==undefined)$("vStart").value=p.trim_start_seconds;
    if(p.trim_end_seconds!==undefined)$("vEnd").value=p.trim_end_seconds;
    var filters={none:"none",mono:"grayscale(1)",sepia:"sepia(.7)",vivid:"saturate(1.6)",contrast:"contrast(1.25)"};
    if(p.filter&&filters[p.filter]){$("vFilter").value=filters[p.filter];$("videoEl").style.filter=filters[p.filter]}
    if(p.mute)$("vVol").value=0;else if(p.volume!==undefined)$("vVol").value=p.volume;
    $("videoEl").volume=Number($("vVol").value);
    if(p.speed){$("vSpeed").value=String(p.speed);$("videoEl").playbackRate=p.speed}
    if(p.video_width)$("vWidth").value=p.video_width;
    if(p.video_bitrate_kbps)$("vBitrate").value=p.video_bitrate_kbps;
    if(p.operation==="extract_poster")editTaskStatus("Preset: extract a poster frame, then download or save the result.");
    if(p.operation==="extract_audio")editTaskStatus("Preset: extract audio as WAV, then download or save the result.");
  }else if(state.detected.kind==="audio"&&t.media_kind==="audio"){
    if(p.trim_start_seconds!==undefined)$("aStart").value=p.trim_start_seconds;
    if(p.trim_end_seconds!==undefined)$("aEnd").value=p.trim_end_seconds;
    if(p.gain!==undefined)$("aGain").value=p.gain;
    if(p.fade_in_seconds!==undefined)$("aFadeIn").value=p.fade_in_seconds;
    if(p.fade_out_seconds!==undefined)$("aFadeOut").value=p.fade_out_seconds;
    if(p.speed)$("aSpeed").value=String(p.speed);
    if(p.reverse)$("aReverse").value="1";
    if(p.normalize)$("aNorm").value="1";
  }
  updateQuote();
}
async function collectResultMeta(){
  var blob=state.result,name=state.resultName;
  var checked=await inspectBlob(blob,name);
  var plain=new Uint8Array(await blob.arrayBuffer());
  var digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",plain)))
    .map(function(x){return x.toString(16).padStart(2,"0")}).join("");
  var meta={export_format:checked.detected.format==="jpg"?"jpeg":checked.detected.format,
    detected_format:checked.detected.format,size_bytes:blob.size,sha256:digest,filename:name};
  if(checked.detected.kind==="image"){
    try{var bmp=await createImageBitmap(blob);meta.width=bmp.width;meta.height=bmp.height}catch(e){}
  }else if(checked.detected.kind==="video"){
    var v=$("videoEl");if(v.videoWidth){meta.width=v.videoWidth;meta.height=v.videoHeight}
    if(isFinite(v.duration))meta.duration_seconds=Math.round(v.duration*1000)/1000;
  }else if(state.audioBuffer){
    meta.duration_seconds=Math.round(state.audioBuffer.duration*1000)/1000;
  }
  return meta;
}
async function completeEditTask(resultMode,unlock){
  var t=state.editTask;if(!t||state.editDone)return;
  try{
    var meta=await collectResultMeta();
    meta.token=state.editToken;meta.result_mode=resultMode;
    if(unlock&&unlock.unlock_id){meta.unlock_id=unlock.unlock_id;meta.unlock_url=unlock.url}
    var res=await fetch("/api/media-edit-links/"+encodeURIComponent(t.media_edit_link_id)+"/complete",
      {method:"POST",credentials:"same-origin",
       headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
       body:JSON.stringify(meta)});
    var data=await res.json().catch(function(){return{}});
    if(!res.ok)throw new Error(data.detail||data.error||"Completion could not be reported.");
    state.editDone=true;
    editTaskStatus(resultMode==="save_unlock"
      ?"Task completed. Your agent receives the metadata and unlock link, not the media content."
      :"Task completed as a local download. Your agent receives metadata only and does not receive the file.");
    $("editTaskCancel").disabled=true;
  }catch(e){editTaskStatus("Result is yours locally, but completion was not reported: "+e.message)}
}
async function initEditTask(){
  var m=location.pathname.match(/^\/media-studio\/edit\/(medit_[A-Za-z0-9_-]+)$/);
  if(!m)return;
  var token=new URLSearchParams(location.hash.replace(/^#/, "")).get("t")||"";
  state.editToken=token;
  $("editTask").hidden=false;
  if(!token){editTaskStatus("This link is missing its secret. Open the full link your agent sent, including the part after #t=.");return}
  try{
    var res=await fetch("/api/media-edit-links/"+encodeURIComponent(m[1])+"/open",
      {method:"POST",credentials:"same-origin",
       headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
       body:JSON.stringify({token:token})});
    var data=await res.json().catch(function(){return{}});
    if(!res.ok)throw new Error(data.detail||data.error||"This edit link is not active.");
    state.editTask=data;
    try{localStorage.setItem("ownerz_network_view",data.network==="starknet-mainnet"?"mainnet":"sepolia")}catch(e){}
    if(document.body)document.body.setAttribute("data-network-view",data.network==="starknet-mainnet"?"mainnet":"sepolia");
    $("editTaskTitle").textContent=data.title||("Edit a "+data.media_kind);
    $("editTaskInstructions").textContent=data.instructions||"Capture or open your "+data.media_kind+", edit locally, then download or save.";
    $("editTaskMeta").textContent="Prepared for "+data.media_kind+" · return: "+
      (data.return_mode==="save_unlock"?"save encrypted unlock":"download locally")+
      " · expires "+new Date(data.expires_at*1000).toLocaleString()+
      " · network "+(data.network==="starknet-mainnet"?"Mainnet":"Sepolia testnet");
    editTaskStatus("Task opened. Camera, microphone, and files start only when you tap.");
    applyEditPreset();
  }catch(e){editTaskStatus(e.message)}
}
$("editTaskCancel").onclick=async function(){
  var t=state.editTask;if(!t||state.editDone)return;
  try{
    var res=await fetch("/api/media-edit-links/"+encodeURIComponent(t.media_edit_link_id)+"/cancel",
      {method:"POST",credentials:"same-origin",
       headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
       body:JSON.stringify({token:state.editToken})});
    var data=await res.json().catch(function(){return{}});
    if(!res.ok)throw new Error(data.detail||data.error||"Cancel failed.");
    state.editDone=true;$("editTaskCancel").disabled=true;
    editTaskStatus("Task cancelled. Nothing was uploaded.");
  }catch(e){editTaskStatus(e.message)}
};
$("openPhoto").onchange=$("openVideo").onchange=$("openAudio").onchange=async function(e){
  var f=e.target.files[0];if(!f)return;
  try{await loadBlob(f,f.name)}catch(err){status(err.message)}
  e.target.value="";
};
$("retakeBtn").onclick=function(){
  state.file=null;state.result=null;state.photo=null;state.audioBuffer=null;
  ["photoEd","videoEd","audioEd"].forEach(function(id){$(id).hidden=true});
  $("downloadBtn").disabled=true;$("saveBtn").disabled=true;$("retakeBtn").disabled=true;
  cleanupUrls();status("Deleted locally. Capture or open another file.");updateQuote();
};
$("downloadBtn").onclick=async function(){
  if(!state.result)return;
  var a=document.createElement("a");a.href=objUrl(state.result);a.download=state.resultName;a.click();
  try{var meta=await collectResultMeta();
    recordLocalRecent({at:Date.now(),kind:state.detected?state.detected.kind:"media",
      format:meta.export_format,size_bytes:meta.size_bytes,sha256:meta.sha256,
      filename:meta.filename});
  }catch(e){}
  completeEditTask("download",null);
};

/* --- Photo editor --- */
var SLIDERS=[["brightness",0,200],["contrast",0,200],["saturate",0,300],["grayscale",0,100],["sepia",0,100],["blur",0,10]];
$("sliders").innerHTML=SLIDERS.map(function(s){
  return '<label>'+s[0]+'<input type="range" id="sl-'+s[0]+'" min="'+s[1]+'" max="'+s[2]+'" value="'+(s[0]==="grayscale"||s[0]==="sepia"||s[0]==="blur"?0:100)+'"></label>'}).join("");
var PRESETS={Original:{},Vivid:{saturate:160,contrast:110},Mono:{grayscale:100,contrast:110},
  Warm:{sepia:45,saturate:120},Cool:{saturate:85,brightness:105},Soft:{blur:1,brightness:108,contrast:92}};
$("presets").innerHTML=Object.keys(PRESETS).map(function(p){
  return '<button type="button" class="secondary" data-preset="'+p+'">'+p+'</button>'}).join("");
function syncSliders(){SLIDERS.forEach(function(s){$("sl-"+s[0]).value=state.photoState[s[0]]})}
SLIDERS.forEach(function(s){$("sl-"+s[0]).oninput=function(){
  state.photoState[s[0]]=Number(this.value);drawPhoto()}});
document.querySelectorAll("[data-preset]").forEach(function(b){b.onclick=function(){
  state.photoState=Object.assign({brightness:100,contrast:100,saturate:100,grayscale:0,sepia:0,blur:0,
    rotate:state.photoState.rotate,flip:state.photoState.flip},PRESETS[b.dataset.preset]);
  syncSliders();drawPhoto()}});
document.querySelectorAll("[data-rot]").forEach(function(b){b.onclick=function(){
  state.photoState.rotate=(state.photoState.rotate+Number(b.dataset.rot)+360)%360;drawPhoto()}});
$("flipBtn").onclick=function(){state.photoState.flip*=-1;drawPhoto()};
function renderPhoto(maxW){
  var bmp=state.photo,st=state.photoState;
  var crop=Math.min(100,Math.max(10,Number($("cropPct").value||100)))/100;
  var sw=bmp.width*crop,sh=bmp.height*crop,sx=(bmp.width-sw)/2,sy=(bmp.height-sh)/2;
  var rot=st.rotate%180!==0;
  var w=rot?sh:sw,h=rot?sw:sh;
  var target=Number($("resizeW").value||0);
  var scale=1;
  if(maxW)scale=Math.min(1,maxW/w);
  else if(target>=16)scale=target/w;
  var c=document.createElement("canvas");
  c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
  var ctx=c.getContext("2d");
  ctx.filter="brightness("+st.brightness+"%) contrast("+st.contrast+"%) saturate("+st.saturate+
    "%) grayscale("+st.grayscale+"%) sepia("+st.sepia+"%) blur("+st.blur+"px)";
  ctx.translate(c.width/2,c.height/2);ctx.rotate(st.rotate*Math.PI/180);ctx.scale(st.flip*scale,scale);
  ctx.drawImage(bmp,sx,sy,sw,sh,-sw/2,-sh/2,sw,sh);
  ctx.setTransform(1,0,0,1,0,0);ctx.filter="none";
  var bx=Number($("blurX").value),by=Number($("blurY").value),
      bw=Number($("blurW").value),bh=Number($("blurH").value);
  if(bw>0&&bh>0){
    var rx=c.width*Math.min(95,Math.max(0,bx))/100,
        ry=c.height*Math.min(95,Math.max(0,by))/100,
        rw=c.width*Math.min(100,bw)/100,rh=c.height*Math.min(100,bh)/100;
    var tiny=document.createElement("canvas");
    tiny.width=Math.max(1,Math.round(rw/24));tiny.height=Math.max(1,Math.round(rh/24));
    tiny.getContext("2d").drawImage(c,rx,ry,rw,rh,0,0,tiny.width,tiny.height);
    ctx.imageSmoothingEnabled=true;
    ctx.drawImage(tiny,0,0,tiny.width,tiny.height,rx,ry,rw,rh);
  }
  var wm=$("watermarkText").value.trim();
  if(wm){
    var fs=Math.max(14,Math.round(c.width/28));
    ctx.font="700 "+fs+"px Inter, sans-serif";ctx.textAlign="right";
    ctx.fillStyle="rgba(0,0,0,.45)";
    ctx.fillText(wm,c.width-fs*0.6+2,c.height-fs*0.6+2);
    ctx.fillStyle="rgba(255,255,255,.92)";
    ctx.fillText(wm,c.width-fs*0.6,c.height-fs*0.6);
  }
  return c;
}
function drawPhoto(){
  if(!state.photo)return;
  var src=renderPhoto(960),dst=$("photoCanvas");
  dst.width=src.width;dst.height=src.height;dst.getContext("2d").drawImage(src,0,0);
}
$("cropPct").oninput=drawPhoto;$("resizeW").oninput=drawPhoto;
["watermarkText","blurX","blurY","blurW","blurH"].forEach(function(id){$(id).oninput=drawPhoto});
$("photoExport").onclick=function(){
  var fmt=$("photoFmt").value;
  renderPhoto(0).toBlob(async function(blob){
    if(!blob){status("Export failed in this browser.");return}
    var ext=fmt==="image/jpeg"?"jpg":fmt.split("/")[1];
    try{var checked=await inspectBlob(blob,"ownerz-photo-edited."+ext);
      setResult(blob,"ownerz-photo-edited."+ext);
      status("Exported "+ext.toUpperCase()+", "+Math.round(blob.size/1024)+" KiB, metadata stripped. Verified "+checked.detected.format.toUpperCase()+".");
    }catch(e){status(e.message)}
  },fmt,Math.min(100,Math.max(10,Number($("photoQuality").value||92)))/100);
};

/* --- Audio helpers/editor --- */
var actx=null;
async function decodeAudio(blob){
  actx=actx||new (window.AudioContext||window.webkitAudioContext)();
  try{return await actx.decodeAudioData(await blob.arrayBuffer())}
  catch(e){throw new Error("Rejected: audio does not decode (corrupt, truncated, or unsupported codec).")}
}
function drawWave(buf){
  var c=$("wave"),ctx=c.getContext("2d"),data=buf.getChannelData(0);
  ctx.fillStyle="#02040a";ctx.fillRect(0,0,c.width,c.height);
  ctx.strokeStyle="#8fb0ff";ctx.beginPath();
  var step=Math.max(1,Math.floor(data.length/c.width));
  for(var x=0;x<c.width;x++){var peak=0;
    for(var i=0;i<step;i+=Math.max(1,step>>4))peak=Math.max(peak,Math.abs(data[x*step+i]||0));
    ctx.moveTo(x,c.height/2-peak*c.height/2);ctx.lineTo(x,c.height/2+peak*c.height/2)}
  ctx.stroke();
}
function encodeWav(buf){
  var ch=Math.min(2,buf.numberOfChannels),len=buf.length,rate=buf.sampleRate;
  var out=new ArrayBuffer(44+len*ch*2),v=new DataView(out);
  var ws=function(o,s){for(var i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};
  ws(0,"RIFF");v.setUint32(4,36+len*ch*2,true);ws(8,"WAVEfmt ");
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*ch*2,true);v.setUint16(32,ch*2,true);
  v.setUint16(34,16,true);ws(36,"data");v.setUint32(40,len*ch*2,true);
  var chans=[];for(var c=0;c<ch;c++)chans.push(buf.getChannelData(c));
  var o=44;
  for(var i=0;i<len;i++)for(var c2=0;c2<ch;c2++){
    var s=Math.max(-1,Math.min(1,chans[c2][i]));
    v.setInt16(o,s<0?s*32768:s*32767,true);o+=2}
  return new Blob([out],{type:"audio/wav"});
}
async function renderAudio(){
  var buf=state.audioBuffer;
  var start=Math.max(0,Number($("aStart").value||0));
  var end=Math.min(buf.duration,Number($("aEnd").value||buf.duration));
  if(end-start<0.05)throw new Error("Trim range is too short.");
  var speed=Number($("aSpeed").value||1);
  var frames=Math.floor((end-start)*buf.sampleRate/speed);
  var off=new OfflineAudioContext(Math.min(2,buf.numberOfChannels),frames,buf.sampleRate);
  var src=off.createBufferSource();src.buffer=buf;src.playbackRate.value=speed;
  var gain=off.createGain();var g=Number($("aGain").value||1);
  var fadeIn=Number($("aFadeIn").value||0),fadeOut=Number($("aFadeOut").value||0);
  var dur=frames/buf.sampleRate;
  gain.gain.setValueAtTime(fadeIn>0?0:g,0);
  if(fadeIn>0)gain.gain.linearRampToValueAtTime(g,Math.min(fadeIn,dur));
  if(fadeOut>0){gain.gain.setValueAtTime(g,Math.max(0,dur-fadeOut));
    gain.gain.linearRampToValueAtTime(0,dur)}
  src.connect(gain);gain.connect(off.destination);
  src.start(0,start,end-start);
  var rendered=await off.startRendering();
  if($("aReverse").value||$("aNorm").value){
    var peak=0,c,i;
    for(c=0;c<rendered.numberOfChannels;c++){var d=rendered.getChannelData(c);
      for(i=0;i<d.length;i++)peak=Math.max(peak,Math.abs(d[i]))}
    var norm=$("aNorm").value&&peak>0?0.98/peak:1;
    for(c=0;c<rendered.numberOfChannels;c++){var d2=rendered.getChannelData(c);
      if($("aReverse").value)d2.reverse();
      if(norm!==1)for(i=0;i<d2.length;i++)d2[i]*=norm}
  }
  return rendered;
}
$("audioExport").onclick=async function(){
  try{var blob=encodeWav(await renderAudio());
    await inspectBlob(blob,"ownerz-audio-edited.wav");
    setResult(blob,"ownerz-audio-edited.wav");
    status("Exported WAV, "+Math.round(blob.size/1024)+" KiB. Verified WAV.");
  }catch(e){status(e.message)}
};

/* --- Video editor --- */
$("vFilter").onchange=function(){$("videoEl").style.filter=$("vFilter").value};
$("vVol").oninput=function(){$("videoEl").volume=Number(this.value)};
$("vSpeed").onchange=function(){$("videoEl").playbackRate=Number(this.value)};
$("posterBtn").onclick=function(){
  var v=$("videoEl"),c=document.createElement("canvas");
  c.width=v.videoWidth;c.height=v.videoHeight;
  var ctx=c.getContext("2d");ctx.filter=$("vFilter").value;ctx.drawImage(v,0,0,c.width,c.height);
  c.toBlob(async function(blob){
    await inspectBlob(blob,"ownerz-poster.jpg");
    setResult(blob,"ownerz-poster.jpg");status("Poster frame extracted as JPEG.");
  },"image/jpeg",0.92);
};
$("vAudioBtn").onclick=async function(){
  try{var buf=await decodeAudio(state.file);
    state.audioBuffer=buf;
    var blob=encodeWav(buf);
    await inspectBlob(blob,"ownerz-video-audio.wav");
    setResult(blob,"ownerz-video-audio.wav");
    status("Audio extracted as WAV, "+Math.round(blob.size/1024)+" KiB.");
  }catch(e){status(e.message)}
};
$("videoExport").onclick=async function(){
  var v=$("videoEl");
  var start=Math.max(0,Number($("vStart").value||0));
  var end=Math.min(v.duration,Number($("vEnd").value||v.duration));
  if(end-start<0.1){status("Trim range is too short.");return}
  if(!v.captureStream&&!v.mozCaptureStream){status("Video export is not supported in this browser.");return}
  status("Exporting in real time ("+(end-start).toFixed(1)+"s)... keep this tab open.");
  var c=document.createElement("canvas");c.width=v.videoWidth;c.height=v.videoHeight;
  var ctx=c.getContext("2d");
  var stream=c.captureStream(30);
  try{
    actx=actx||new (window.AudioContext||window.webkitAudioContext)();
    var src=actx.createMediaElementSource(v);
    var dest=actx.createMediaStreamDestination();
    var gain=actx.createGain();gain.gain.value=Number($("vVol").value);
    src.connect(gain);gain.connect(dest);gain.connect(actx.destination);
    dest.stream.getAudioTracks().forEach(function(t){stream.addTrack(t)});
  }catch(e){/* video-only export */}
  var mime=pickMime(["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"]);
  if(!mime){status("WebM export is not supported in this browser; no fake MP4 is offered.");return}
  var rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:8000000});
  var chunks=[];rec.ondataavailable=function(e){if(e.data.size)chunks.push(e.data)};
  var done=new Promise(function(res){rec.onstop=res});
  v.currentTime=start;v.playbackRate=Number($("vSpeed").value);
  await new Promise(function(res){v.onseeked=res});
  rec.start(250);await v.play();
  var draw=function(){
    if(v.currentTime>=end||v.ended){v.pause();rec.stop();return}
    ctx.filter=$("vFilter").value;ctx.drawImage(v,0,0);
    requestAnimationFrame(draw)};
  draw();await done;
  var blob=new Blob(chunks,{type:"video/webm"});
  try{await inspectBlob(blob,"ownerz-video-edited.webm");
    setResult(blob,"ownerz-video-edited.webm");
    status("Exported WebM, "+Math.round(blob.size/1024)+" KiB. Verified WebM.");
  }catch(e){status(e.message)}
};

/* --- Save as encrypted unlock (existing storage economics) --- */
function storageCredits(size,days,vis){
  return 2+Math.ceil(size/(1024*1024))*days+(vis==="listed"?2*days:0)}
function updateQuote(){
  var btn=$("saveBtn");
  if(!state.result){$("saveQuote").textContent="Export a result up to 5 MiB to see the exact storage quote.";btn.disabled=true;return}
  if(state.result.size>5*1024*1024){
    $("saveQuote").textContent="Result is "+(state.result.size/1048576).toFixed(1)+
      " MiB: above the 5 MiB encrypted-save cap. Download it locally, or export smaller/shorter.";
    btn.disabled=true;return}
  var days=Number($("saveDays").value),vis=$("saveVis").value;
  var credits=storageCredits(state.result.size,days,vis);
  $("saveQuote").textContent="Exact quote: "+credits+" credits (~$"+(credits/100).toFixed(2)+
    ") for "+days+" day(s), "+vis+". Charged only when you save; deleted at expiry.";
  btn.disabled=false;
}
$("saveDays").onchange=updateQuote;$("saveVis").onchange=updateQuote;
function b64(bytes){var out="",view=new Uint8Array(bytes);
  for(var i=0;i<view.length;i+=32768)out+=String.fromCharCode.apply(null,view.subarray(i,i+32768));
  return btoa(out)}
$("saveBtn").onclick=async function(){
  var blob=state.result;if(!blob)return;
  var title=$("saveTitle").value.trim();
  if(!title){$("saveResult").textContent="Give the listing a public title first.";return}
  $("saveBtn").disabled=true;$("saveResult").textContent="Verifying, hashing, and encrypting in this tab...";
  try{
    var checked=await inspectBlob(blob,state.resultName);
    var plain=new Uint8Array(await blob.arrayBuffer());
    var digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",plain)))
      .map(function(x){return x.toString(16).padStart(2,"0")}).join("");
    var rep=await fetch("/api/run",{method:"POST",credentials:"same-origin",
      headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
      body:JSON.stringify({tool_id:"file_reputation",input:{sha256:digest},
        idempotency_key:"media-studio-"+crypto.randomUUID()})})
      .then(function(r){return r.json()}).then(function(d){return d.result||{}})
      .catch(function(){return{verdict:"unavailable"}});
    if(rep.verdict==="known_malware")throw new Error("Blocked: known-malware hash match. Nothing was uploaded.");
    var rawKey=crypto.getRandomValues(new Uint8Array(32));
    var key=await crypto.subtle.importKey("raw",rawKey,{name:"AES-GCM"},false,["encrypt"]);
    var seal=async function(bytes){var iv=crypto.getRandomValues(new Uint8Array(12));
      var data=await crypto.subtle.encrypt({name:"AES-GCM",iv:iv},key,bytes);
      return{ciphertext:b64(data),iv:b64(iv)}};
    var chunks=[];
    for(var o=0;o<plain.length;o+=256*1024)chunks.push(await seal(plain.slice(o,o+256*1024)));
    var meta=await seal(new TextEncoder().encode(JSON.stringify(
      {name:state.resultName,type:checked.detected.mime,size:blob.size,
       media_format:checked.detected.format,media_kind:checked.detected.kind,sha256:digest})));
    var days=Number($("saveDays").value);
    var res=await fetch("/api/paid-file-unlocks",{method:"POST",credentials:"same-origin",
      headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
      body:JSON.stringify({title:title,description:"Created in Ownerz Media Studio",amount_usd:$("savePrice").value,
        accepted_assets:["USDC","STRK"],mode:"both",visibility:$("saveVis").value,
        expires_in_seconds:days*86400,plaintext_size:blob.size,
        metadata_ciphertext:meta.ciphertext,metadata_iv:meta.iv,
        file_key_base64:b64(rawKey),chunks:chunks,file_sha256:digest,
        idempotency_key:"media-studio-unlock-"+crypto.randomUUID()})});
    var data=await res.json().catch(function(){return{}});
    if(!res.ok)throw new Error(data.error||data.message||("Save failed ("+res.status+"). Sign in with your wallet first if needed."));
    $("saveResult").innerHTML="Saved encrypted. Storage charged: "+data.credits_charged+
      " credits. Unlock link: <a href=\""+data.url+"\">"+data.url+"</a>";
    recordLocalRecent({at:Date.now(),title:title,
      kind:checked.detected.kind,format:checked.detected.format,
      size_bytes:blob.size,sha256:digest,filename:state.resultName,
      unlock_url:data.url});
    await completeEditTask("save_unlock",data);
    loadMyEdits(false);
  }catch(e){$("saveResult").textContent=e.message}
  updateQuote();
};

/* --- My edits: account lists + local recent metadata only --- */
var LOCAL_RECENT_KEY="ownerz_media_recent_v1";
var myEditsOffset=0,myEditsHasMore=false;
function localRecent(){
  try{var v=JSON.parse(localStorage.getItem(LOCAL_RECENT_KEY)||"[]");
    return Array.isArray(v)?v.slice(0,20):[]}catch(e){return[]}
}
function saveLocalRecent(list){
  try{localStorage.setItem(LOCAL_RECENT_KEY,JSON.stringify(list.slice(0,20)))}catch(e){}
}
function recordLocalRecent(entry){
  var list=localRecent().filter(function(x){
    return !(entry.unlock_url&&x.unlock_url===entry.unlock_url)});
  list.unshift(entry);saveLocalRecent(list);renderLocalRecent();
}
function fmtBytes(n){n=Number(n||0);
  return n>=1048576?(n/1048576).toFixed(1)+" MiB":Math.max(1,Math.round(n/1024))+" KiB"}
function editRow(title,pill,meta,href,hrefLabel,onRemove){
  var row=document.createElement("div");row.className="editrow";
  var box=document.createElement("div");box.className="meta";
  var head=document.createElement("div");head.textContent=title;
  if(pill){var p=document.createElement("span");p.className="pill";p.textContent=pill;head.appendChild(p)}
  var sub=document.createElement("div");sub.className="small";sub.textContent=meta;
  box.appendChild(head);box.appendChild(sub);row.appendChild(box);
  if(href){var a=document.createElement("a");a.href=href;a.textContent=hrefLabel||"Open";
    a.style.color="#99b0ff";row.appendChild(a)}
  if(onRemove){var b=document.createElement("button");b.type="button";
    b.className="secondary";b.textContent="Remove";
    b.onclick=onRemove;row.appendChild(b)}
  return row;
}
function renderLocalRecent(){
  var box=$("myLocalRecent");if(!box)return;box.innerHTML="";
  var list=localRecent();
  if(!list.length){box.textContent="No recent exports on this device yet.";return}
  list.forEach(function(x,i){
    var href=x.unlock_url&&x.unlock_url.indexOf(location.origin+"/unlock/")===0
      ?x.unlock_url:null;
    box.appendChild(editRow(x.title||x.filename||"Local export",
      x.unlock_url?"saved":"downloaded",
      (x.kind||"media")+" · "+(x.format||"")+" · "+fmtBytes(x.size_bytes)+
        " · "+new Date(x.at).toLocaleString()+
        (x.sha256?" · sha256 "+String(x.sha256).slice(0,12)+"...":""),
      href,"Unlock link",function(){
        var next=localRecent();next.splice(i,1);saveLocalRecent(next);renderLocalRecent();
      }));
  });
}
async function loadMyEdits(more){
  var statusEl=$("myEditsStatus");if(!statusEl)return;
  if(!more){myEditsOffset=0;$("myEditLinks").innerHTML="";$("mySavedUnlocks").innerHTML=""}
  statusEl.textContent="Loading your edits...";
  try{
    var res=await fetch("/api/media-edits?limit=10&offset="+myEditsOffset,
      {credentials:"same-origin",cache:"no-store"});
    var data=await res.json().catch(function(){return{}});
    if(res.status===401){
      statusEl.textContent="Sign in with your wallet to see agent tasks and saved unlocks here. Recent exports on this device are listed below either way.";
      if(!$("myEditLinks").children.length)$("myEditLinks").textContent="Not signed in.";
      if(!$("mySavedUnlocks").children.length)$("mySavedUnlocks").textContent="Not signed in.";
      $("myEditsMore").hidden=true;renderLocalRecent();return;
    }
    if(!res.ok)throw new Error(data.detail||data.error||"Could not load your edits.");
    statusEl.textContent="Showing your edits on "+
      (data.network==="starknet-mainnet"?"Mainnet":"Sepolia testnet")+
      ". Switch network in the wallet pill to see the other network.";
    var links=data.agent_edit_links||[],saved=data.saved_unlocks||[];
    links.forEach(function(x){
      var meta=x.media_kind+" · return: "+
        (x.return_mode==="save_unlock"?"save unlock":"local download")+
        " · expires "+new Date(x.expires_at*1000).toLocaleString()+
        (x.completion?" · "+x.completion:"")+
        (x.result&&x.result.size_bytes?" · "+fmtBytes(x.result.size_bytes):"");
      $("myEditLinks").appendChild(editRow(
        x.title||("Edit a "+x.media_kind),x.status,meta,
        x.unlock_url||null,"Unlock link",null));
    });
    saved.forEach(function(x){
      $("mySavedUnlocks").appendChild(editRow(x.title,x.visibility,
        fmtBytes(x.plaintext_size)+" · "+x.status+" · expires "+
          new Date(x.expires_at*1000).toLocaleString()+
          " · sales "+x.sales_count+" · downloads "+x.downloads,
        x.url,"Unlock link",null));
    });
    if(!myEditsOffset&&!links.length)
      $("myEditLinks").textContent="No agent-prepared tasks yet. Your agent can create one with create_media_edit_link.";
    if(!myEditsOffset&&!saved.length)
      $("mySavedUnlocks").textContent="No saved Media Studio unlocks on this network yet.";
    myEditsHasMore=Boolean(data.agent_edit_links_has_more||data.saved_unlocks_has_more);
    myEditsOffset+=10;
    $("myEditsMore").hidden=!myEditsHasMore;
  }catch(e){statusEl.textContent=e.message}
  renderLocalRecent();
}
$("myEditsRefresh").onclick=function(){loadMyEdits(false)};
$("myEditsMore").onclick=function(){loadMyEdits(true)};
$("myLocalClear").onclick=function(){saveLocalRecent([]);renderLocalRecent()};
window.addEventListener("ownerz:network",function(){loadMyEdits(false)});
window.addEventListener("ownerz:session",function(){loadMyEdits(false)});


/* --- Individual media tools: focused presets on the shared engine --- */
var MEDIA_TOOLS={
  image_filter:["Image Filters","photo","Open or capture a photo, pick a filter preset or move the sliders, then Export photo."],
  image_crop:["Crop Image","photo","Open a photo, set Crop % center (and rotate/flip if needed), then Export photo."],
  image_resize_compress:["Resize and Compress Image","photo","Open a photo, set Resize width and Quality %, then Export photo."],
  image_convert:["Convert Image Format","photo","Open a photo, choose the Export format (PNG, JPEG, or WebP), then Export photo."],
  image_watermark:["Watermark Image","photo","Open a photo, type the Watermark text, then Export photo."],
  image_blur_region:["Blur Image Region","photo","Open a photo and set the blur region X/Y/width/height in percent. Manual region only; no face detection."],
  audio_effects:["Audio Effects","audio","Open audio, adjust gain, fades, reverse, normalize, or speed, then Export audio (WAV)."],
  audio_trim:["Trim Audio","audio","Open audio, set trim start/end seconds, then Export audio (WAV)."],
  audio_normalize:["Normalize Audio","audio","Open audio; Normalize is on. Adjust gain/fades if needed, then Export audio (WAV)."],
  audio_convert_wav:["Convert Audio to WAV","audio","Open MP3, OGG, FLAC, or WAV audio, then Export audio (WAV)."],
  video_trim:["Trim Video","video","Open a video, set trim start/end seconds, then Export video (WebM)."],
  video_mute:["Mute Video","video","Open a video; volume is set to 0. Export video (WebM) for a muted copy."],
  video_speed:["Change Video Speed","video","Open a video, choose Speed, then Export video (WebM)."],
  video_poster:["Extract Video Poster Frame","video","Open a video, seek to the frame you want, then Extract poster frame."],
  video_extract_audio:["Extract Audio from Video","video","Open a video, then Extract audio (WAV)."],
  video_resize_compress:["Resize and Compress Video","video","Open a video, set Resize width and Bitrate kbps, then Export video (WebM, real time)."]
};
function initToolFocus(){
  var id=new URLSearchParams(location.search).get("tool")||"";
  var tool=MEDIA_TOOLS[id];if(!tool)return;
  state.toolFocus=id;
  $("toolFocus").hidden=false;
  $("toolFocusTitle").textContent=tool[0]+" · LOCAL";
  $("toolFocusHint").textContent=tool[2]+" Free and local; saving uses encrypted storage quoted by size x retention. Your edits appear in My edits below.";
  if(id==="audio_normalize")$("aNorm").value="1";
  if(id==="video_mute")$("vVol").value=0;
  if(id==="image_resize_compress"){$("resizeW").value=1024;$("photoQuality").value=82}
  if(id==="image_crop")$("cropPct").value=80;
  if(id==="image_blur_region"){$("blurX").value=35;$("blurY").value=25;$("blurW").value=30;$("blurH").value=30}
  if(id==="video_resize_compress"){$("vWidth").value=854;$("vBitrate").value=2500}
  status("Tool: "+tool[0]+". Capture or open a "+tool[1]+" to start; nothing uploads.");
}
listDevices();initToolFocus();initEditTask();loadMyEdits(false);
`;
