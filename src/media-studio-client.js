// Media Studio client: served from KV as /assets/media-studio.js so the
// Worker bundle stays deployable. Upload this file to KV key
// ownerz-media-studio-v1.js before deploying a page that references it.

"use strict";
var $=function(id){return document.getElementById(id)};
var state={stream:null,recorder:null,chunks:[],recKind:null,recStart:0,timerInt:null,
  file:null,detected:null,result:null,resultName:"",photo:null,photoState:null,
  audioBuffer:null,objectUrls:[],editTask:null,editToken:"",editDone:false,expectedKind:"",activePreset:"Original",liveKind:"",enableSeq:0,
  effect:{mode:"none",intensity:70,blur:18,x:50,y:50,w:36,h:82,feather:9},effectThumbTimer:0};
function status(m){$("fileInfo").textContent=m}
function recStatus(m){$("recState").textContent=m}
function objUrl(blob){var u=URL.createObjectURL(blob);state.objectUrls.push(u);return u}
function cleanupUrls(){state.objectUrls.forEach(function(u){URL.revokeObjectURL(u)});state.objectUrls=[]}
function downloadBlob(blob,name){
  // Anchor must be in the DOM and the object URL must outlive the
  // click: mobile Safari/Chrome drop downloads from detached anchors
  // or URLs revoked in the same tick. Not tracked in state.objectUrls,
  // so retake/pagehide cleanup cannot revoke a pending download.
  var url=URL.createObjectURL(blob);
  var a=document.createElement("a");
  a.href=url;a.download=name;a.rel="noopener";a.style.display="none";
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(function(){URL.revokeObjectURL(url)},60000);
}
function setRail(kind){
  document.querySelectorAll(".rail-btn").forEach(function(b){
    var on=b.dataset.kind===kind;b.classList.toggle("is-active",on);b.setAttribute("aria-pressed",on?"true":"false")});
}
function syncStage(kind){
  $("photoCanvas").hidden=kind!=="image";
  $("videoEl").hidden=kind!=="video"||state.effect.mode!=="none";
  if($("videoFxCanvas"))$("videoFxCanvas").hidden=!(kind==="video"&&state.effect.mode!=="none");
  $("audioStage").hidden=kind!=="audio";
  if(kind)$("preview").hidden=true;
  $("adjustEmpty").hidden=Boolean(kind);
  $("filmstripWrap").hidden=!(kind==="image"||kind==="video");
  $("presets").hidden=kind!=="image";
  $("vFilmstrip").hidden=kind!=="video";
  if(kind)setRail(kind==="image"?"photo":kind);
}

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
function clearLivePreview(){
  // Single preview surface: exactly one #preview element, ever.
  document.querySelectorAll("#stage video[data-live-preview]").forEach(function(v){
    if(v!==$("preview")){try{v.pause()}catch(e){}v.srcObject=null;v.remove()}});
  var pv=$("preview");
  try{pv.pause()}catch(e){}
  pv.srcObject=null;pv.removeAttribute("src");pv.hidden=true;
}
function showLivePreview(){
  // Live capture replaces the captured surface; never stacks below it.
  ["photoCanvas","videoEl","videoFxCanvas","audioStage"].forEach(function(id){$(id).hidden=true});
  try{$("videoEl").pause()}catch(e){}
  try{$("audioEl").pause()}catch(e){}
  $("filmstripWrap").hidden=true;
  ["photoEd","videoEd","audioEd"].forEach(function(id){$(id).hidden=true});
  $("adjustEmpty").hidden=false;
  $("retakeCaptureBtn").hidden=true;
  $("preview").hidden=false;
}
function restoreCapturedView(){
  clearLivePreview();
  if(state.detected){
    syncStage(state.detected.kind);
    $(state.detected.kind==="image"?"photoEd":state.detected.kind==="video"?"videoEd":"audioEd").hidden=false;
    updateRetakeButton();
  }else{
    syncStage(null);$("preview").hidden=true;$("retakeCaptureBtn").hidden=true;
  }
}
function updateRetakeButton(){
  var btn=$("retakeCaptureBtn");if(!btn)return;
  if(!state.detected){btn.hidden=true;return}
  btn.textContent=state.detected.kind==="image"?"Retake photo"
    :state.detected.kind==="video"?"Record video again":"Record audio again";
  btn.hidden=false;
}
function stopTracks(){
  state.enableSeq++; // invalidate any in-flight enable()
  if(state.stream){state.stream.getTracks().forEach(function(t){t.stop()});state.stream=null}
  state.liveKind="";
  ["photoBtn","videoBtn","audioBtn","stopTracks"].forEach(function(id){$(id).disabled=true});
  restoreCapturedView();
  recStatus("Camera and microphone are off.");
}
async function enable(kind){
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){
    recStatus("This browser does not expose camera/microphone capture. Use the file open buttons instead.");return}
  var seq=++state.enableSeq;
  // Replace, never stack: stop the old stream and clear the one
  // preview surface before requesting the new one.
  if(state.stream){state.stream.getTracks().forEach(function(t){t.stop()});state.stream=null}
  clearLivePreview();
  var constraints={};
  if(kind!=="audio")constraints.video=$("camSel").value?{deviceId:{exact:$("camSel").value}}
    :{facingMode:{ideal:$("facing").value},width:{ideal:1920},height:{ideal:1080}};
  if(kind!=="video")constraints.audio=$("micSel").value?{deviceId:{exact:$("micSel").value}}:true;
  if(kind==="camera")constraints.audio=true;
  var stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia(constraints);
  }catch(e){
    if(seq===state.enableSeq){restoreCapturedView();
      recStatus("Permission denied or device unavailable. Nothing was captured.")}
    return}
  if(seq!==state.enableSeq){stream.getTracks().forEach(function(t){t.stop()});return}
  state.stream=stream;state.liveKind=kind;
  var hasVideo=stream.getVideoTracks().length>0,hasAudio=stream.getAudioTracks().length>0;
  if(hasVideo){showLivePreview();$("preview").dataset.livePreview="1";
    $("preview").srcObject=stream;$("preview").play().catch(function(){})}
  else{clearLivePreview();if(state.detected)restoreCapturedView()}
  $("photoBtn").disabled=!hasVideo;$("videoBtn").disabled=!hasVideo;
  $("audioBtn").disabled=!hasAudio;$("stopTracks").disabled=false;
  recStatus((hasVideo?"Camera on. ":"")+(hasAudio?"Microphone on. ":"")+"Nothing is recording yet.");
  listDevices();
}
$("camBtn").onclick=function(){enable("camera")};
$("micBtn").onclick=function(){enable("audio")};
$("stopTracks").onclick=stopTracks;
["camSel","micSel","facing"].forEach(function(id){
  $(id).addEventListener("change",function(){
    if(state.stream&&state.liveKind)enable(state.liveKind); // replace stream, same surface
  });});
$("retakeCaptureBtn").onclick=function(){
  // One tap back to live capture; device/facing/editor settings stay.
  var kind=state.detected&&state.detected.kind==="audio"?"audio":"camera";
  if(state.stream&&state.liveKind===kind&&state.stream.getVideoTracks().length){showLivePreview();
    $("preview").srcObject=state.stream;$("preview").play().catch(function(){});
    recStatus("Camera on. Nothing is recording yet.");return}
  if(state.stream&&kind==="audio"&&state.stream.getAudioTracks().length){
    recStatus("Microphone on. Tap Record audio when ready.");return}
  enable(kind);
};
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
  c.getContext("2d").drawImage(v,0,0,c.width,c.height);
  c.toBlob(async function(blob){
    try{await loadBlob(blob,"ownerz-photo-"+Date.now()+".jpg")}catch(e){status(e.message)}
  },"image/jpeg",0.92);
};

/* --- Load + decode validation --- */
async function loadBlob(blob,name){
  var checked=await inspectBlob(blob,name);
  if(state.expectedKind&&checked.detected.kind!==state.expectedKind)
    throw new Error("Rejected: this tool expects "+state.expectedKind+", but the file is really "+checked.detected.kind+" ("+checked.detected.format.toUpperCase()+"). Choose a "+state.expectedKind+" file.");
  state.file=checked.file;state.detected=checked.detected;state.result=null;
  $("downloadBtn").disabled=true;$("retakeBtn").disabled=false;$("saveBtn").disabled=true;
  ["photoEd","videoEd","audioEd"].forEach(function(id){$(id).hidden=true});
  var det=checked.detected;
  if(det.kind==="image"){
    var bmp=await createImageBitmap(blob).catch(function(){throw new Error("Rejected: image does not decode (corrupt or truncated).")});
    checkFile(checked.file,det,{width:bmp.width,height:bmp.height});
    state.photo=bmp;state.photoState={brightness:100,contrast:100,saturate:100,grayscale:0,sepia:0,blur:0,rotate:0,flip:1};
    syncSliders();drawPhoto();$("photoEd").hidden=false;syncStage("image");buildPhotoFilmstrip();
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
    $("vEnd").value=v.duration.toFixed(1);$("videoEd").hidden=false;syncStage("video");syncTrim("v");syncVideoEffectPreview();buildVideoFilmstrip();
    status("Verified "+det.format.toUpperCase()+" video, "+v.videoWidth+"x"+v.videoHeight+", "+
      v.duration.toFixed(1)+"s, "+Math.round(blob.size/1024)+" KiB. Local only.");
    setResult(blob,name);
  }else{
    var buf=await decodeAudio(blob);
    checkFile(checked.file,det,{duration:buf.duration});
    if(buf.sampleRate>192000)throw new Error("Rejected: sample rate exceeds 192 kHz.");
    state.audioBuffer=buf;$("audioEl").src=objUrl(blob);
    $("aEnd").value=buf.duration.toFixed(1);drawWave(buf);$("audioEd").hidden=false;syncStage("audio");syncTrim("a");
    status("Verified "+det.format.toUpperCase()+" audio, "+buf.duration.toFixed(1)+"s, "+
      buf.sampleRate+" Hz, "+buf.numberOfChannels+"ch. Local only.");
    setResult(blob,name);
  }
  updateRetakeButton();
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
      if(names[p.filter]){var btn=document.querySelector('[data-preset="'+names[p.filter]+'"]');if(btn)btn.click()}
      else setEffect(p.filter)}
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
    if(p.filter&&filters[p.filter]){state.effect.mode="none";syncEffectControls();
      $("vFilter").value=filters[p.filter];$("videoEl").style.filter=filters[p.filter];syncVideoEffectPreview()}
    else if(p.filter){$("vFilter").value="effect:"+p.filter;setEffect(p.filter)}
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
  if(p.effect_intensity!==undefined)state.effect.intensity=p.effect_intensity;
  if(p.background_blur!==undefined)state.effect.blur=p.background_blur;
  if(p.subject_x_percent!==undefined)state.effect.x=p.subject_x_percent;
  if(p.subject_y_percent!==undefined)state.effect.y=p.subject_y_percent;
  if(p.subject_width_percent!==undefined)state.effect.w=p.subject_width_percent;
  if(p.subject_height_percent!==undefined)state.effect.h=p.subject_height_percent;
  if(p.subject_feather_percent!==undefined)state.effect.feather=p.subject_feather_percent;
  syncEffectControls();
  if(state.detected.kind==="image")drawPhoto();
  if(state.detected.kind==="video")syncVideoEffectPreview();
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
    state.editTask=data;state.expectedKind=data.media_kind==="photo"?"image":data.media_kind;setRail(data.media_kind);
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
function formatBytes(n){return n>=1048576?(n/1048576).toFixed(2)+" MiB":Math.max(1,Math.round(n/1024))+" KiB"}
function setMediaMeta(message,isError){
  var el=$("mediaFileMeta");if(!el)return;
  el.textContent=message;el.title=message;el.classList.toggle("error",Boolean(isError));
}
async function openMediaFile(file){
  if(!file)return;
  setMediaMeta("Checking "+file.name+" · "+formatBytes(file.size)+" · declared "+(file.type||"unknown type")+"...",false);
  try{
    await loadBlob(file,file.name);
    setMediaMeta(file.name+" · "+formatBytes(file.size)+" · verified "+state.detected.format.toUpperCase()+" "+state.detected.kind+" · routed to the "+state.detected.kind+" editor.",false);
  }catch(err){
    setMediaMeta(file.name+" · "+formatBytes(file.size)+" · "+err.message,true);
    status(err.message);
  }
}
(function(){
  var input=$("openMedia"),zone=$("mediaDropzone"),choose=$("chooseMedia");
  if(!input||!zone)return;
  function pick(){input.click()}
  choose.addEventListener("click",function(e){e.stopPropagation();pick()});
  zone.addEventListener("click",function(e){if(e.target!==input)pick()});
  zone.addEventListener("keydown",function(e){
    if(e.key==="Enter"||e.key===" "){e.preventDefault();pick()}
  });
  input.addEventListener("change",async function(){
    await openMediaFile(input.files&&input.files[0]);
    input.value="";
  });
  ["dragenter","dragover"].forEach(function(type){
    zone.addEventListener(type,function(e){e.preventDefault();zone.classList.add("dragging")});
  });
  ["dragleave","drop"].forEach(function(type){
    zone.addEventListener(type,function(e){e.preventDefault();zone.classList.remove("dragging")});
  });
  zone.addEventListener("drop",function(e){
    var files=e.dataTransfer&&e.dataTransfer.files;
    if(!files||!files.length){setMediaMeta("Drop one photo, video, or audio file.",true);return}
    if(files.length>1)setMediaMeta("Only the first file was opened; Media Studio edits one file at a time.",false);
    openMediaFile(files[0]);
  });
})();
document.querySelectorAll(".rail-btn").forEach(function(b){
  b.onclick=function(){
    setRail(b.dataset.kind);
    var loaded=state.detected&&(state.detected.kind===b.dataset.kind||(b.dataset.kind==="photo"&&state.detected.kind==="image"));
    if(!loaded)status("Open or capture "+b.dataset.kind+" media. One selector routes by verified type.");
  };
});
$("retakeBtn").onclick=function(){
  state.file=null;state.result=null;state.photo=null;state.audioBuffer=null;
  ["photoEd","videoEd","audioEd"].forEach(function(id){$(id).hidden=true});
  $("downloadBtn").disabled=true;$("saveBtn").disabled=true;$("retakeBtn").disabled=true;
  cleanupUrls();syncStage("");setMediaMeta("No file selected.",false);status("Deleted locally. Capture or open another file.");updateQuote();
};
$("downloadBtn").onclick=async function(){
  if(!state.result)return;
  downloadBlob(state.result,state.resultName);
  try{var meta=await collectResultMeta();
    recordLocalRecent({at:Date.now(),kind:state.detected?state.detected.kind:"media",
      format:meta.export_format,size_bytes:meta.size_bytes,sha256:meta.sha256,
      filename:meta.filename});
  }catch(e){}
  completeEditTask("download",null);
};

/* --- Local creative effects: Retro TV, background blur, scenes ---
   Background blur/scenes use an adjustable center-subject ellipse mask.
   This is deliberately approximate manual masking, not AI segmentation:
   no model download, no upload, and no provider sees the media. */
var EFFECT_PRESETS=[
  ["retro_tv","Retro TV"],["background_blur","Bg Blur"],
  ["scene_studio","Studio"],["scene_neon_room","Neon Room"],
  ["scene_beach","Beach"],["scene_forest","Forest"],
  ["scene_space","Space"],["scene_office","Office"]];
function effectOpts(){return state.effect}
function makeCanvas(w,h){var c=document.createElement("canvas");c.width=Math.max(1,Math.round(w));c.height=Math.max(1,Math.round(h));return c}
function cloneCanvas(src){var c=makeCanvas(src.width,src.height);c.getContext("2d").drawImage(src,0,0);return c}
function seededRandom(seed){var x=(seed>>>0)||1;return function(){x^=x<<13;x^=x>>>17;x^=x<<5;return ((x>>>0)%100000)/100000}}
function drawScene(ctx,w,h,scene){
  var g,u=Math.min(w,h),rand=seededRandom(scene.length*7919+w*31+h);
  function grad(x0,y0,x1,y1,stops){g=ctx.createLinearGradient(x0,y0,x1,y1);stops.forEach(function(s){g.addColorStop(s[0],s[1])});ctx.fillStyle=g;ctx.fillRect(0,0,w,h)}
  if(scene==="scene_beach"){
    grad(0,0,0,h,[[0,"#79c7ee"],[.48,"#c9ecf7"],[.52,"#1596b8"],[.78,"#46c2c9"],[.79,"#f2d492"],[1,"#dfb96f"]]);
    ctx.fillStyle="#fff3a6";ctx.beginPath();ctx.arc(w*.82,h*.16,u*.09,0,7);ctx.fill();
    ctx.strokeStyle="rgba(255,255,255,.65)";ctx.lineWidth=Math.max(2,u*.008);
    for(var i=0;i<7;i++){ctx.beginPath();ctx.moveTo(0,h*(.56+i*.035));
      for(var x=0;x<=w;x+=w/12)ctx.lineTo(x,h*(.56+i*.035)+Math.sin(x/w*9+i)*u*.008);ctx.stroke()}
  }else if(scene==="scene_forest"){
    grad(0,0,0,h,[[0,"#b9d9b0"],[.45,"#47784f"],[1,"#17351f"]]);
    for(var t=0;t<18;t++){var tx=rand()*w,th=h*(.45+rand()*.5),tw=u*(.025+rand()*.035);
      ctx.fillStyle=t%2?"#2b2118":"#3a2a1c";ctx.fillRect(tx-tw/2,h-th,tw,th);
      ctx.fillStyle=t%3?"rgba(31,91,45,.9)":"rgba(67,130,62,.88)";
      ctx.beginPath();ctx.arc(tx,h-th,u*(.09+rand()*.1),0,7);ctx.fill()}
    ctx.fillStyle="rgba(12,35,18,.55)";ctx.fillRect(0,h*.82,w,h*.18);
  }else if(scene==="scene_space"){
    grad(0,0,w,h,[[0,"#02030d"],[.55,"#101638"],[1,"#05020f"]]);
    for(var s=0;s<220;s++){ctx.fillStyle="rgba(255,255,255,"+(.35+rand()*.65)+")";
      ctx.fillRect(rand()*w,rand()*h,Math.max(1,u*.003),Math.max(1,u*.003))}
    var pg=ctx.createRadialGradient(w*.78,h*.24,u*.02,w*.82,h*.3,u*.24);
    pg.addColorStop(0,"#b8d7ff");pg.addColorStop(.55,"#526ee0");pg.addColorStop(1,"#171b4d");
    ctx.fillStyle=pg;ctx.beginPath();ctx.arc(w*.82,h*.3,u*.19,0,7);ctx.fill();
    ctx.strokeStyle="rgba(170,200,255,.75)";ctx.lineWidth=u*.018;
    ctx.beginPath();ctx.ellipse(w*.82,h*.32,u*.31,u*.07,-.25,0,7);ctx.stroke();
  }else if(scene==="scene_neon_room"){
    grad(0,0,0,h,[[0,"#09051c"],[.68,"#160a33"],[1,"#05030f"]]);
    ctx.strokeStyle="rgba(0,229,255,.8)";ctx.lineWidth=Math.max(2,u*.008);
    ctx.strokeRect(w*.12,h*.1,w*.76,h*.58);
    ctx.strokeStyle="rgba(255,45,180,.85)";ctx.strokeRect(w*.2,h*.17,w*.6,h*.44);
    ctx.strokeStyle="rgba(112,145,255,.55)";
    for(var n=0;n<=8;n++){ctx.beginPath();ctx.moveTo(w*.5+(n-4)*w*.045,h*.68);ctx.lineTo((n/8)*w,h);ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,h*(.7+n*.04));ctx.lineTo(w,h*(.7+n*.04));ctx.stroke()}
  }else if(scene==="scene_office"){
    grad(0,0,0,h,[[0,"#d8e2ea"],[.72,"#aebfca"],[1,"#6f7f8c"]]);
    ctx.fillStyle="#eef7fb";
    for(var o=0;o<4;o++)ctx.fillRect(w*(.06+o*.24),h*.08,w*.18,h*.5);
    ctx.strokeStyle="#607080";ctx.lineWidth=Math.max(2,u*.007);
    for(var q=0;q<4;q++)ctx.strokeRect(w*(.06+q*.24),h*.08,w*.18,h*.5);
    ctx.fillStyle="#42505c";ctx.fillRect(0,h*.78,w,h*.22);
    ctx.fillStyle="#2d3944";ctx.fillRect(w*.08,h*.7,w*.84,h*.09);
    ctx.fillStyle="#7fb069";ctx.beginPath();ctx.arc(w*.9,h*.66,u*.07,0,7);ctx.fill();
  }else{ /* studio */
    grad(0,0,0,h,[[0,"#303b55"],[.68,"#171e30"],[1,"#0a0e1a"]]);
    var rg=ctx.createRadialGradient(w*.5,h*.38,u*.05,w*.5,h*.42,u*.72);
    rg.addColorStop(0,"rgba(220,232,255,.5)");rg.addColorStop(1,"rgba(220,232,255,0)");
    ctx.fillStyle=rg;ctx.fillRect(0,0,w,h);
    ctx.fillStyle="rgba(255,255,255,.1)";ctx.beginPath();
    ctx.ellipse(w*.5,h*.88,w*.42,h*.1,0,0,7);ctx.fill();
  }
}
function maskedForeground(src,opts){
  var fg=cloneCanvas(src),ctx=fg.getContext("2d");
  var cx=src.width*opts.x/100,cy=src.height*opts.y/100;
  var rx=Math.max(2,src.width*opts.w/200),ry=Math.max(2,src.height*opts.h/200);
  var inner=Math.max(.05,1-(opts.feather/50)*.38);
  ctx.globalCompositeOperation="destination-in";
  ctx.save();ctx.translate(cx,cy);ctx.scale(rx,ry);
  var g=ctx.createRadialGradient(0,0,0,0,0,1);
  g.addColorStop(0,"rgba(255,255,255,1)");
  g.addColorStop(inner,"rgba(255,255,255,1)");
  g.addColorStop(1,"rgba(255,255,255,0)");
  ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore();
  return fg;
}
function applyBackgroundEffect(src,mode,opts){
  var out=makeCanvas(src.width,src.height),ctx=out.getContext("2d");
  var blurPx=Math.max(0,opts.blur)*(Math.max(src.width,src.height)/960);
  if(mode==="background_blur"){
    var pad=blurPx*2+4;
    ctx.filter="blur("+blurPx.toFixed(1)+"px) saturate(1.08)";
    ctx.drawImage(src,-pad,-pad,src.width+pad*2,src.height+pad*2);
    ctx.filter="none";
  }else{
    blurPx*=.22; /* scenes stay readable; Bg Blur uses full amount */
    var scene=makeCanvas(src.width,src.height);
    drawScene(scene.getContext("2d"),src.width,src.height,mode);
    if(blurPx>0){ctx.filter="blur("+blurPx.toFixed(1)+"px)";
      var p2=blurPx*2+4;ctx.drawImage(scene,-p2,-p2,src.width+p2*2,src.height+p2*2);ctx.filter="none"}
    else ctx.drawImage(scene,0,0);
  }
  ctx.drawImage(maskedForeground(src,opts),0,0);
  return out;
}
function applyRetroTv(src,opts,time){
  var w=src.width,h=src.height,out=makeCanvas(w,h),ctx=out.getContext("2d");
  var k=.15+.85*Math.max(0,Math.min(100,opts.intensity))/100;
  var t=Number(time||0);
  ctx.fillStyle="#050807";ctx.fillRect(0,0,w,h);
  var slices=Math.max(36,Math.min(220,Math.round(h/4))),sh=h/slices;
  var roll=Math.sin(t*1.7)*h*.004*k+((Math.floor(t*2)%17===0)?h*.012*k:0);
  function drawSlices(dx,alpha,filter){
    ctx.save();ctx.globalAlpha=alpha;ctx.filter=filter;
    for(var i=0;i<slices;i++){
      var y=i*sh,ny=(y+sh/2)/h,curve=1-Math.pow(ny*2-1,2);
      var dw=w*(1+.035*k*curve),x=(w-dw)/2+dx+Math.sin(ny*22+t*3)*w*.0015*k;
      ctx.drawImage(src,0,y,w,sh+1,x,y+roll,dw,sh+1);
    }
    ctx.restore();
  }
  var shift=Math.max(1,w*.004*k);
  drawSlices(-shift,.34*k,"saturate(1.5) hue-rotate(-18deg)");
  drawSlices(shift,.34*k,"saturate(1.5) hue-rotate(18deg)");
  drawSlices(0,.88,"contrast("+(1+.18*k)+") saturate("+(1-.22*k)+") brightness("+(1+.03*k)+")");
  ctx.fillStyle="rgba(80,255,170,"+(.045*k)+")";ctx.fillRect(0,0,w,h);
  var noise=makeCanvas(144,144),nctx=noise.getContext("2d");
  var img=nctx.createImageData(144,144),rand=seededRandom(1000+Math.floor(t*12));
  for(var p=0;p<img.data.length;p+=4){var v=Math.floor(rand()*255);
    img.data[p]=v;img.data[p+1]=v;img.data[p+2]=v;img.data[p+3]=255}
  nctx.putImageData(img,0,0);
  ctx.save();ctx.globalAlpha=.16*k;ctx.globalCompositeOperation="overlay";
  ctx.translate(-Math.floor(rand()*80),-Math.floor(rand()*80));
  ctx.fillStyle=ctx.createPattern(noise,"repeat");ctx.fillRect(0,0,w+160,h+160);ctx.restore();
  ctx.fillStyle="rgba(0,0,0,"+(.34*k)+")";
  var gap=Math.max(3,Math.round(h/220));
  for(var y2=0;y2<h;y2+=gap)ctx.fillRect(0,y2,w,Math.max(1,gap*.42));
  var bandY=((t*h*.14)%(h*1.3))-h*.15;
  var bg=ctx.createLinearGradient(0,bandY,0,bandY+h*.16);
  bg.addColorStop(0,"rgba(255,255,255,0)");bg.addColorStop(.5,"rgba(255,255,255,"+(.1*k)+")");
  bg.addColorStop(1,"rgba(255,255,255,0)");ctx.fillStyle=bg;ctx.fillRect(0,bandY,w,h*.16);
  var vg=ctx.createRadialGradient(w/2,h/2,Math.min(w,h)*.28,w/2,h/2,Math.max(w,h)*.72);
  vg.addColorStop(0,"rgba(0,0,0,0)");vg.addColorStop(1,"rgba(0,0,0,"+(.58*k)+")");
  ctx.fillStyle=vg;ctx.fillRect(0,0,w,h);
  return out;
}
function applyMediaEffect(src,mode,opts,time){
  opts=opts||effectOpts();
  if(!mode||mode==="none"||mode==="original")return cloneCanvas(src);
  if(mode==="retro_tv")return applyRetroTv(src,opts,time);
  return applyBackgroundEffect(src,mode,opts);
}
function syncEffectControls(){
  var e=state.effect;if(!$("effectMode"))return;
  $("effectMode").value=e.mode;
  [["effectIntensity",e.intensity],["bgBlur",e.blur],["subjectX",e.x],
   ["subjectY",e.y],["subjectW",e.w],["subjectH",e.h],["subjectFeather",e.feather]
  ].forEach(function(pair){$(pair[0]).value=pair[1];
    var out=$(pair[0]+"Out");if(out)out.textContent=pair[1]});
  var subject=e.mode==="background_blur"||e.mode.indexOf("scene_")===0;
  $("subjectControls").hidden=!subject;
  $("effectNote").textContent=e.mode==="retro_tv"
    ?"Retro TV is rendered locally and matches export."
    :subject?"Approximate center-subject mask, not AI segmentation. Adjust the ellipse to refine it. Nothing uploads."
    :"Local effects. Nothing uploads.";
}
function setEffect(mode){
  state.effect.mode=mode;syncEffectControls();
  if(state.detected&&state.detected.kind==="image"){drawPhoto();buildPhotoFilmstrip()}
  if(state.detected&&state.detected.kind==="video"){
    if(mode!=="none")$("vFilter").value="effect:"+mode;
    syncVideoEffectPreview();buildVideoFilmstrip();
  }
}
function bindEffectControls(){
  if(!$("effectMode")||$("effectMode").dataset.bound)return;
  $("effectMode").dataset.bound="1";
  $("effectMode").onchange=function(){setEffect(this.value)};
  [["effectIntensity","intensity"],["bgBlur","blur"],["subjectX","x"],
   ["subjectY","y"],["subjectW","w"],["subjectH","h"],["subjectFeather","feather"]
  ].forEach(function(pair){$(pair[0]).oninput=function(){
    state.effect[pair[1]]=Number(this.value);syncEffectControls();
    if(state.detected&&state.detected.kind==="image")drawPhoto();
    if(state.detected&&state.detected.kind==="video")drawVideoFxFrame();
    clearTimeout(state.effectThumbTimer);
    state.effectThumbTimer=setTimeout(function(){
      if(state.detected&&state.detected.kind==="image")buildPhotoFilmstrip();
      if(state.detected&&state.detected.kind==="video")buildVideoFilmstrip();
    },300);
  }});
  $("effectPlay").onclick=function(){
    var v=$("videoEl");if(v.paused)v.play().catch(function(){});else v.pause();
  };
  syncEffectControls();
}
var videoFxRaf=0,videoFxLast=0;
function videoEffectActive(){
  return Boolean(state.detected&&state.detected.kind==="video"&&state.effect.mode!=="none");
}
function drawVideoFxFrame(){
  var v=$("videoEl"),dst=$("videoFxCanvas");
  if(!v.videoWidth||!dst)return;
  var scale=Math.min(1,960/v.videoWidth,640/v.videoHeight);
  var base=makeCanvas(v.videoWidth*scale,v.videoHeight*scale);
  var bctx=base.getContext("2d");
  bctx.filter=$("vFilter").value.indexOf("effect:")===0?"none":$("vFilter").value;
  bctx.drawImage(v,0,0,base.width,base.height);
  var out=applyMediaEffect(base,state.effect.mode,state.effect,v.currentTime||0);
  if(dst.width!==out.width||dst.height!==out.height){dst.width=out.width;dst.height=out.height}
  dst.getContext("2d").drawImage(out,0,0);
}
function syncVideoEffectPreview(){
  var active=videoEffectActive();
  if($("videoFxCanvas"))$("videoFxCanvas").hidden=!active;
  if(state.detected&&state.detected.kind==="video")$("videoEl").hidden=active;
  cancelAnimationFrame(videoFxRaf);videoFxRaf=0;
  if(!active)return;
  var loop=function(now){
    if(!videoEffectActive())return;
    if(now-videoFxLast>=33){videoFxLast=now;drawVideoFxFrame()}
    videoFxRaf=requestAnimationFrame(loop);
  };
  drawVideoFxFrame();videoFxRaf=requestAnimationFrame(loop);
}

/* --- Photo editor --- */
var SLIDERS=[["brightness",0,200],["contrast",0,200],["saturate",0,300],["grayscale",0,100],["sepia",0,100],["blur",0,10]];
$("sliders").innerHTML=SLIDERS.map(function(s){
  var v=(s[0]==="grayscale"||s[0]==="sepia"||s[0]==="blur"?0:100);
  return '<label>'+s[0]+'<input type="range" id="sl-'+s[0]+'" min="'+s[1]+'" max="'+s[2]+'" value="'+v+'"><output id="slv-'+s[0]+'">'+v+'</output></label>'}).join("");
var PRESETS={Original:{},Vivid:{saturate:160,contrast:110},Mono:{grayscale:100,contrast:110},
  Warm:{sepia:45,saturate:120},Cool:{saturate:85,brightness:105},Soft:{blur:1,brightness:108,contrast:92}};
var PRESET_FILTER={Original:"none",Vivid:"saturate(1.6) contrast(1.1)",Mono:"grayscale(1) contrast(1.1)",
  Warm:"sepia(.45) saturate(1.2)",Cool:"saturate(.85) brightness(1.05)",Soft:"blur(1px) brightness(1.08) contrast(.92)"};
function buildPhotoFilmstrip(){
  var base=Object.keys(PRESETS).map(function(p){
    var selected=state.effect.mode==="none"&&state.activePreset===p;
    return '<button type="button" class="film-btn'+(selected?" is-selected":"")+'" data-preset="'+p+'" aria-pressed="'+selected+'"><img alt="" data-thumb="'+p+'"><span>'+p+'</span></button>'}).join("");
  var fx=EFFECT_PRESETS.map(function(f){
    var selected=state.effect.mode===f[0];
    return '<button type="button" class="film-btn'+(selected?" is-selected":"")+'" data-effect="'+f[0]+'" aria-pressed="'+selected+'"><img alt="" data-ethumb="'+f[0]+'"><span>'+f[1]+'</span></button>'}).join("");
  $("presets").innerHTML=base+fx;
  document.querySelectorAll("[data-preset]").forEach(function(b){b.onclick=function(){applyPreset(b.dataset.preset)}});
  document.querySelectorAll("[data-effect]").forEach(function(b){b.onclick=function(){setEffect(b.dataset.effect)}});
  if(!state.photo)return;
  var thumbBase=function(filter){
    var c=document.createElement("canvas");c.width=212;c.height=132;
    var ctx=c.getContext("2d"),bmp=state.photo;
    var scale=Math.max(c.width/bmp.width,c.height/bmp.height);
    ctx.filter=filter||"none";
    ctx.drawImage(bmp,(c.width-bmp.width*scale)/2,(c.height-bmp.height*scale)/2,bmp.width*scale,bmp.height*scale);
    return c;
  };
  document.querySelectorAll("[data-thumb]").forEach(function(img){
    img.src=thumbBase(PRESET_FILTER[img.dataset.thumb]).toDataURL("image/jpeg",0.72);
  });
  document.querySelectorAll("[data-ethumb]").forEach(function(img){
    img.src=applyMediaEffect(thumbBase("none"),img.dataset.ethumb,state.effect,0)
      .toDataURL("image/jpeg",0.72);
  });
}
function applyPreset(p){
  if(!state.photoState)return;
  state.activePreset=p;state.effect.mode="none";syncEffectControls();
  state.photoState=Object.assign({brightness:100,contrast:100,saturate:100,grayscale:0,sepia:0,blur:0,
    rotate:state.photoState.rotate,flip:state.photoState.flip},PRESETS[p]);
  syncSliders();drawPhoto();buildPhotoFilmstrip();
}
buildPhotoFilmstrip();bindEffectControls();
function syncSliders(){SLIDERS.forEach(function(s){$("sl-"+s[0]).value=state.photoState[s[0]];$("slv-"+s[0]).textContent=state.photoState[s[0]]})}
SLIDERS.forEach(function(s){$("sl-"+s[0]).oninput=function(){
  state.photoState[s[0]]=Number(this.value);$("slv-"+s[0]).textContent=this.value;drawPhoto()}});
document.querySelectorAll("[data-rot]").forEach(function(b){b.onclick=function(){
  state.photoState.rotate=(state.photoState.rotate+Number(b.dataset.rot)+360)%360;drawPhoto()}});
$("flipBtn").onclick=function(){state.photoState.flip*=-1;drawPhoto()};
function renderPhoto(maxW,maxH){
  var bmp=state.photo,st=state.photoState;
  var crop=Math.min(100,Math.max(10,Number($("cropPct").value||100)))/100;
  var sw=bmp.width*crop,sh=bmp.height*crop,sx=(bmp.width-sw)/2,sy=(bmp.height-sh)/2;
  var rot=st.rotate%180!==0;
  var w=rot?sh:sw,h=rot?sw:sh;
  var target=Number($("resizeW").value||0);
  var scale=1;
  if(maxW)scale=Math.min(1,maxW/w,maxH?maxH/h:1);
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
  if(state.effect.mode!=="none"){
    c=applyMediaEffect(c,state.effect.mode,state.effect,0);ctx=c.getContext("2d");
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
  var src=renderPhoto(960,640),dst=$("photoCanvas");
  dst.width=src.width;dst.height=src.height;dst.getContext("2d").drawImage(src,0,0);
}
$("cropPct").oninput=drawPhoto;$("resizeW").oninput=drawPhoto;
["watermarkText","blurX","blurY","blurW","blurH"].forEach(function(id){$(id).oninput=drawPhoto});
$("photoExport").onclick=function(){
  var btn=$("photoExport");
  if(btn.disabled)return;
  if(!state.photo||!state.photoState){status("Open or capture a photo first, then Export photo.");return}
  var fmt=$("photoFmt").value;
  btn.disabled=true;btn.textContent="Exporting...";
  var restore=function(){btn.disabled=false;btn.textContent="Export photo"};
  var canvas;
  try{canvas=renderPhoto(0)}catch(e){restore();status("Export failed: "+e.message);return}
  canvas.toBlob(async function(blob){
    try{
      if(!blob)throw new Error("this browser could not encode "+fmt+". Try PNG.");
      // Some browsers (Safari WebP) silently encode a different type
      // than requested; name and verify the file by its real bytes.
      var realFmt=blob.type&&blob.type.indexOf("image/")===0?blob.type:fmt;
      var ext=realFmt==="image/jpeg"?"jpg":realFmt.split("/")[1];
      var name="ownerz-photo-edited."+ext;
      var checked=await inspectBlob(blob,name);
      setResult(blob,name);
      var fallback=realFmt!==fmt?" ("+fmt.split("/")[1].toUpperCase()+" is not encodable in this browser, exported "+ext.toUpperCase()+" instead)":"";
      // Save-unlock edit tasks must not complete as a download; every
      // other export downloads immediately, which is what Export means.
      if(state.editTask&&state.editTask.return_mode==="save_unlock"&&!state.editDone){
        status("Exported "+ext.toUpperCase()+", "+Math.round(blob.size/1024)+" KiB, metadata stripped"+fallback+". Tap Save encrypted below to return it to your agent.");
      }else{
        downloadBlob(blob,name);
        status("Downloaded "+name+", "+Math.round(blob.size/1024)+" KiB, metadata stripped"+fallback+". Verified "+checked.detected.format.toUpperCase()+".");
        try{var meta=await collectResultMeta();
          recordLocalRecent({at:Date.now(),kind:"image",format:meta.export_format,
            size_bytes:meta.size_bytes,sha256:meta.sha256,filename:meta.filename});
        }catch(e){}
        completeEditTask("download",null);
      }
    }catch(e){status("Export failed: "+e.message)}
    restore();
  },fmt,Math.min(100,Math.max(10,Number($("photoQuality").value||92)))/100);
};

/* --- Audio helpers/editor --- */
var actx=null;
async function decodeAudio(blob){
  actx=actx||new (window.AudioContext||window.webkitAudioContext)();if(actx.resume)actx.resume().catch(function(){});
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
$("vFilter").onchange=function(){
  var value=$("vFilter").value;
  if(value.indexOf("effect:")===0){$("videoEl").style.filter="none";setEffect(value.slice(7));return}
  state.effect.mode="none";syncEffectControls();
  $("videoEl").style.filter=value;syncVideoEffectPreview();buildVideoFilmstrip();
};
$("vVol").oninput=function(){$("videoEl").volume=Number(this.value)};
$("vSpeed").onchange=function(){$("videoEl").playbackRate=Number(this.value)};
var V_FILTERS=[["none","Original"],["grayscale(1)","Mono"],["sepia(.7)","Sepia"],["saturate(1.6)","Vivid"],["contrast(1.25)","Contrast"]]
  .concat(EFFECT_PRESETS.map(function(f){return ["effect:"+f[0],f[1]]}));
function buildVideoFilmstrip(){
  var v=$("videoEl");
  $("vFilmstrip").innerHTML=V_FILTERS.map(function(f){
    var selected=$("vFilter").value===f[0];
    var style=f[0].indexOf("effect:")===0?"":' style="filter:'+f[0]+'"';
    return '<button type="button" class="film-btn'+(selected?" is-selected":"")+'" data-vfilter="'+f[0]+'" aria-pressed="'+selected+'"><img alt="" data-vthumb="'+f[0]+'"'+style+'><span>'+f[1]+'</span></button>'}).join("");
  document.querySelectorAll("[data-vfilter]").forEach(function(b){b.onclick=function(){
    $("vFilter").value=b.dataset.vfilter;$("vFilter").onchange();
  }});
  if(!v.videoWidth)return;
  if(!v.dataset.thumbSeek){
    v.dataset.thumbSeek="1";
    var capture=function(){buildVideoFilmstrip()};
    v.addEventListener("seeked",capture,{once:true});
    v.addEventListener("loadeddata",capture,{once:true});
    setTimeout(capture,700);
    try{v.currentTime=Math.min(0.5,(v.duration||1)/2)}catch(e){}
  }
  var c=document.createElement("canvas");c.width=212;c.height=132;
  var ctx=c.getContext("2d"),scale=Math.max(c.width/v.videoWidth,c.height/v.videoHeight);
  try{ctx.drawImage(v,(c.width-v.videoWidth*scale)/2,(c.height-v.videoHeight*scale)/2,v.videoWidth*scale,v.videoHeight*scale);
    var url=c.toDataURL("image/jpeg",0.72);
    document.querySelectorAll("[data-vthumb]").forEach(function(img){
      img.src=img.dataset.vthumb.indexOf("effect:")===0
        ?applyMediaEffect(c,img.dataset.vthumb.slice(7),state.effect,v.currentTime||0).toDataURL("image/jpeg",0.72)
        :url;
    });
  }catch(e){}
}
function syncTrim(prefix){
  var dur=prefix==="v"?($("videoEl").duration||0):(state.audioBuffer?state.audioBuffer.duration:0);
  var start=Number($(prefix+"Start").value||0),end=Number($(prefix+"End").value||dur);
  if(dur>0){
    $(prefix+"TrimStart").value=start;$(prefix+"TrimStart").max=dur;
    $(prefix+"TrimEnd").value=end;$(prefix+"TrimEnd").max=dur;
    var fill=$(prefix+"TimelineFill");
    fill.style.left=(Math.max(0,start)/dur*100)+"%";
    fill.style.width=(Math.max(0,Math.min(end,dur)-Math.max(0,start))/dur*100)+"%";
  }
  $(prefix+"StartOut").textContent=start.toFixed(1)+"s";
  $(prefix+"EndOut").textContent=end?end.toFixed(1)+"s":"";
}
["v","a"].forEach(function(prefix){
  $(prefix+"TrimStart").oninput=function(){$(prefix+"Start").value=this.value;syncTrim(prefix)};
  $(prefix+"TrimEnd").oninput=function(){$(prefix+"End").value=this.value;syncTrim(prefix)};
  $(prefix+"Start").oninput=function(){syncTrim(prefix)};
  $(prefix+"End").oninput=function(){syncTrim(prefix)};
});
$("posterBtn").onclick=function(){
  var v=$("videoEl"),c=document.createElement("canvas");
  c.width=v.videoWidth;c.height=v.videoHeight;
  var ctx=c.getContext("2d");
  ctx.filter=$("vFilter").value.indexOf("effect:")===0?"none":$("vFilter").value;
  ctx.drawImage(v,0,0,c.width,c.height);
  if(state.effect.mode!=="none")c=applyMediaEffect(c,state.effect.mode,state.effect,v.currentTime||0);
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

/* --- Subtitles: reuse hosted transcribe_video + SRT/VTT cue format
   (same cue model as Everyday captions_editor / captions_burn).
   Audio is extracted locally; only after the exact quote and an
   explicit confirm does it leave the device. --- */
state.subsCues=[];state.subsPending=null;
function parseCues(text){
  var cues=[];var normalized=String(text||"").replace(/\r/g,"").replace(/^WEBVTT.*\n/,"");
  normalized.split(/\n\n+/).forEach(function(block){
    var lines=block.trim().split("\n").filter(Boolean);
    var ti=-1;for(var i=0;i<lines.length;i++)if(lines[i].indexOf("-->")>=0){ti=i;break}
    if(ti<0)return;
    var parts=lines[ti].split("-->").map(function(x){return x.trim().split(" ")[0]});
    var parse=function(t){var q=t.replace(",",".").split(":").map(Number);
      return q.length===3?q[0]*3600+q[1]*60+q[2]:q[0]*60+q[1]};
    var body=lines.slice(ti+1).join("\n").trim();
    if(body&&isFinite(parse(parts[0]))&&isFinite(parse(parts[1])))
      cues.push({start:parse(parts[0]),end:Math.max(parse(parts[0])+0.1,parse(parts[1])),body:body});
  });
  return cues.slice(0,5000);
}
function cueTime(seconds,vtt){
  var ms=Math.max(0,Math.round(seconds*1000));
  var h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),sec=Math.floor(ms%60000/1000),milli=ms%1000;
  var pad=function(n,l){return String(n).padStart(l,"0")};
  return pad(h,2)+":"+pad(m,2)+":"+pad(sec,2)+(vtt?".":",")+pad(milli,3);
}
function cuesToText(cues,vtt){
  return (vtt?"WEBVTT\n\n":"")+cues.map(function(c,i){
    return (vtt?"":(i+1)+"\n")+cueTime(c.start,vtt)+" --> "+cueTime(c.end,vtt)+"\n"+c.body;
  }).join("\n\n")+"\n";
}
function syncSubsOverlay(){
  var v=$("videoEl"),ov=$("subsOverlay");
  var cue=(state.subsCues||[]).find(function(c){return v.currentTime>=c.start&&v.currentTime<=c.end});
  ov.hidden=!cue||(v.hidden&&$("videoFxCanvas").hidden);
  if(cue)ov.textContent=cue.body.replace(/<[^>]+>/g,"");
  ov.classList.toggle("top",$("subsPos").value==="top");
  ov.classList.toggle("no-bg",$("subsBg").value==="none");
  ov.style.setProperty("--subs-scale",$("subsSize").value);
}
function drawSubsCue(ctx,w,h,t){
  var cue=state.subsCues.find(function(c){return t>=c.start&&t<=c.end});
  if(!cue)return;
  var scale=Number($("subsSize").value||1);
  var fontPx=Math.max(18,Math.round(h*0.045*scale));
  ctx.font="600 "+fontPx+"px sans-serif";ctx.textAlign="center";ctx.filter="none";
  var lines=cue.body.replace(/<[^>]+>/g,"").split("\n");
  lines.forEach(function(line,i){
    var y=$("subsPos").value==="top"
      ?Math.round(h*0.08)+fontPx+i*Math.round(fontPx*1.25)
      :h-Math.round(h*0.06)-(lines.length-1-i)*Math.round(fontPx*1.25);
    if($("subsBg").value!=="none"){
      ctx.fillStyle="rgba(0,0,0,0.72)";var tw=ctx.measureText(line).width;
      ctx.fillRect((w-tw)/2-14,y-fontPx,tw+28,Math.round(fontPx*1.35));
    }else{ctx.strokeStyle="rgba(0,0,0,0.9)";ctx.lineWidth=4;ctx.strokeText(line,w/2,y)}
    ctx.fillStyle="#fff";ctx.fillText(line,w/2,y);
  });
}
async function extractAudioForTranscribe(){
  var v=$("videoEl"),dur=v.duration||0;
  if(!state.file||!dur)throw new Error("Open or capture a video first.");
  if(dur>600)throw new Error("Subtitles cap is 10 minutes. Trim the video first; nothing was sent or charged.");
  // Small files go as-is (provider accepts the container); larger
  // videos are reduced locally to mono 16 kHz WAV.
  if(state.file.size<=9500000)return {blob:state.file,duration:dur,extracted:false};
  var buf=await decodeAudio(state.file);
  var frames=Math.ceil(buf.duration*16000);
  var off=new OfflineAudioContext(1,frames,16000);
  var src=off.createBufferSource();src.buffer=buf;src.connect(off.destination);src.start();
  var rendered=await off.startRendering();
  var wav=encodeWav(rendered);
  if(wav.size>10000000)throw new Error("Extracted audio is still over the 10 MB transcription cap (about 5 minutes at mono 16 kHz). Trim the video and retry; nothing was sent or charged.");
  return {blob:wav,duration:buf.duration,extracted:true};
}
function subsCredits(duration){return 5+2*Math.max(0,Math.ceil(duration/60)-1)}
$("subsBtn").onclick=async function(){
  try{
    $("subsStatus").textContent="Extracting audio locally...";
    var prep=await extractAudioForTranscribe();
    var credits=subsCredits(prep.duration);
    state.subsPending={blob:prep.blob,duration:prep.duration,credits:credits};
    $("subsQuote").textContent="Exact quote: "+credits+" credits (~$"+(credits/100).toFixed(2)+
      ") for "+prep.duration.toFixed(1)+"s ("+Math.ceil(prep.duration/60)+" started minute(s), 5 first + 2/extra). "+
      (prep.extracted?"Audio extracted locally to mono 16 kHz WAV. ":"The video file itself will be sent. ")+
      "Warning: on confirm, this audio leaves your device to the transcription provider (Cloudflare Workers AI Whisper) via Ownerz, in plaintext, not end-to-end encrypted. Mainnet credits only; trial credits cannot pay. No charge on failure.";
    $("subsConfirm").hidden=false;
    $("subsStatus").textContent="Review the quote, then confirm. Nothing has left this device yet.";
  }catch(e){$("subsStatus").textContent=e.message}
};
$("subsCancelBtn").onclick=function(){
  state.subsPending=null;$("subsConfirm").hidden=true;
  $("subsStatus").textContent="Cancelled. Nothing was sent or charged.";
};
$("subsConfirmBtn").onclick=async function(){
  var pending=state.subsPending;if(!pending)return;
  var btn=$("subsConfirmBtn");btn.disabled=true;
  try{
    $("subsStatus").textContent="Transcribing... keep this tab open.";
    var media64=b64(await pending.blob.arrayBuffer());
    var input={media_base64:media64,duration_seconds:Math.ceil(pending.duration)};
    if($("subsLang").value)input.language=$("subsLang").value;
    // Server quote must match the shown quote before any run/charge.
    var qr=await fetch("/api/quote",{method:"POST",credentials:"same-origin",
      headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
      body:JSON.stringify({tool_id:"transcribe_video",input:input})});
    var qd=await qr.json().catch(function(){return{}});
    if(!qr.ok)throw new Error((qd.error&&qd.error.message)||qd.message||"Quote failed; nothing was charged. Subtitles need a mainnet session: switch network in the credits pill and sign in.");
    if(qd.credits!==pending.credits)throw new Error("Server quote changed to "+qd.credits+" credits; stopped before charging. Review and retry.");
    var rr=await fetch("/api/tools/transcribe_video",{method:"POST",credentials:"same-origin",
      headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
      body:JSON.stringify({input:input,idempotency_key:"media-subs-"+crypto.randomUUID()})});
    var rd=await rr.json().catch(function(){return{}});
    if(!rr.ok||!rd.result)throw new Error((rd.error&&rd.error.message)||rd.message||"Transcription failed; no credits were charged.");
    var result=rd.result,cues=[];
    if(Array.isArray(result.segments)&&result.segments.length)
      cues=result.segments.filter(function(sg){return sg.text}).map(function(sg){
        return {start:Number(sg.start)||0,end:Math.max((Number(sg.start)||0)+0.1,Number(sg.end)||0),body:String(sg.text).trim()}});
    else if(result.vtt)cues=parseCues(result.vtt);
    var approximate=false;
    if(!cues.length&&result.text){
      // Provider gave no timestamps: split evenly and label it.
      approximate=true;
      var sentences=String(result.text).match(/[^.!?]+[.!?]+/g)||[String(result.text)];
      var each=pending.duration/Math.max(1,sentences.length);
      cues=sentences.map(function(t,i){return {start:i*each,end:(i+1)*each,body:t.trim()}});
    }
    if(!cues.length)throw new Error("Transcription returned no cues; check the receipt before retrying.");
    state.subsCues=cues;
    $("subsCues").value=cuesToText(cues,false);
    $("subsEditor").hidden=false;$("subsConfirm").hidden=true;state.subsPending=null;
    syncSubsOverlay();
    $("subsStatus").textContent="Done: "+cues.length+" cues, "+(rd.credits_charged!=null?rd.credits_charged:pending.credits)+
      " credits charged. Edit cues, preview with the video, download SRT/VTT, or burn them into the WebM export."+
      (approximate?" Cue timing is approximate (provider returned no timestamps).":"");
    window.dispatchEvent(new CustomEvent("ownerz:balance"));
  }catch(e){$("subsStatus").textContent=e.message}
  btn.disabled=false;
};
$("subsCues").addEventListener("input",function(){
  state.subsCues=parseCues(this.value);syncSubsOverlay();
});
["subsSize","subsPos","subsBg"].forEach(function(id){$(id).addEventListener("change",syncSubsOverlay)});
$("videoEl").addEventListener("timeupdate",syncSubsOverlay);
function downloadSubs(vtt){
  var cues=parseCues($("subsCues").value);
  if(!cues.length){$("subsStatus").textContent="No valid cues to download.";return}
  var blob=new Blob([cuesToText(cues,vtt)],{type:"text/plain"});
  var a=document.createElement("a");a.href=objUrl(blob);
  a.download="ownerz-subtitles."+(vtt?"vtt":"srt");a.textContent="Save "+a.download;
  a.className="pill";$("subsStatus").appendChild(document.createTextNode(" "));$("subsStatus").appendChild(a);a.click();
}
$("subsSrtBtn").onclick=function(){downloadSubs(false)};
$("subsVttBtn").onclick=function(){downloadSubs(true)};

$("videoExport").onclick=async function(){
  var v=$("videoEl");
  var start=Math.max(0,Number($("vStart").value||0));
  var end=Math.min(v.duration,Number($("vEnd").value||v.duration));
  if(end-start<0.1){status("Trim range is too short.");return}
  if(!v.captureStream&&!v.mozCaptureStream){status("Video export is not supported in this browser.");return}
  status("Exporting in real time ("+(end-start).toFixed(1)+"s)... keep this tab open.");
  var c=document.createElement("canvas");
  var requestedWidth=Number($("vWidth").value||0);
  c.width=requestedWidth>=160?Math.min(3840,Math.round(requestedWidth)):v.videoWidth;
  c.height=Math.max(2,Math.round(c.width*v.videoHeight/v.videoWidth));
  var ctx=c.getContext("2d");
  var stream=c.captureStream(30);
  try{
    actx=actx||new (window.AudioContext||window.webkitAudioContext)();if(actx.resume)actx.resume().catch(function(){});
    var src=actx.createMediaElementSource(v);
    var dest=actx.createMediaStreamDestination();
    var gain=actx.createGain();gain.gain.value=Number($("vVol").value);
    src.connect(gain);gain.connect(dest);gain.connect(actx.destination);
    dest.stream.getAudioTracks().forEach(function(t){stream.addTrack(t)});
  }catch(e){/* video-only export */}
  var mime=pickMime(["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"]);
  if(!mime){status("WebM export is not supported in this browser; no fake MP4 is offered.");return}
  var rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:Math.min(20000,Math.max(200,Number($("vBitrate").value||8000)))*1000});
  var chunks=[];rec.ondataavailable=function(e){if(e.data.size)chunks.push(e.data)};
  var done=new Promise(function(res){rec.onstop=res});
  v.currentTime=start;v.playbackRate=Number($("vSpeed").value);
  await new Promise(function(res){v.onseeked=res});
  rec.start(250);await v.play();
  var draw=function(){
    if(v.currentTime>=end||v.ended){v.pause();rec.stop();return}
    ctx.filter=$("vFilter").value.indexOf("effect:")===0?"none":$("vFilter").value;
    ctx.drawImage(v,0,0,c.width,c.height);
    if(state.effect.mode!=="none"){
      var effected=applyMediaEffect(c,state.effect.mode,state.effect,v.currentTime||0);
      ctx.filter="none";ctx.drawImage(effected,0,0,c.width,c.height);
    }
    if($("subsBurn").value&&state.subsCues&&state.subsCues.length)drawSubsCue(ctx,c.width,c.height,v.currentTime);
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
  state.toolFocus=id;state.expectedKind=tool[1]==="photo"?"image":tool[1];setRail(tool[1]);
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
