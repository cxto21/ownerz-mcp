// Everyday tools client: served from KV as /assets/everyday.js so the
// Worker bundle stays deployable. Upload to KV key ownerz-everyday-v1.js
// before deploying a page that references it.

const TOOL=window.__EVERYDAY_TOOL__;
const $=s=>document.querySelector(s);
const statusEl=$("#status"), outEl=$("#output"), dlEl=$("#downloads");
function setStatus(t){if(statusEl)statusEl.textContent=t}
function show(v){if(outEl)outEl.textContent=typeof v==="string"?v:JSON.stringify(v,null,2)}
function opts(){const o={};document.querySelectorAll("[data-opt]").forEach(e=>o[e.dataset.opt]=e.value);return o}
function files(){const e=$("#files");return e?[...e.files]:[]}
function needFiles(n){const f=files();if(f.length<n)throw new Error("Choose "+n+" file(s) first.");return f}
function download(blob,name){const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.textContent="Download "+name;a.className="btn";dlEl.appendChild(a);return a}
function baseName(name){return name.replace(/\.[^.]+$/,"")||"ownerz"}
async function head(file,n){return new Uint8Array(await file.slice(0,n||64).arrayBuffer())}
function ascii(b,s,e){return String.fromCharCode(...b.slice(s,e))}
async function detect(file){
  const b=await head(file,64);
  if(ascii(b,0,5)==="%PDF-")return "pdf";
  if(b[0]===0xff&&b[1]===0xd8)return "jpeg";
  if(b[0]===0x89&&ascii(b,1,4)==="PNG")return "png";
  if(ascii(b,0,4)==="RIFF"&&ascii(b,8,12)==="WEBP")return "webp";
  if(ascii(b,0,6)==="GIF87a"||ascii(b,0,6)==="GIF89a")return "gif";
  if(ascii(b,4,8)==="ftyp"){const brand=ascii(b,8,12);if(["heic","heix","hevc","mif1","mif2","heim","heis"].includes(brand))return "heic";if(["mp4","isom","iso2","avc1","dash"].some(x=>brand.startsWith(x)))return "mp4";if(brand.startsWith("qt"))return "mov";if(brand.startsWith("M4A"))return "m4a"}
  if(b[0]===0x1a&&b[1]===0x45&&b[2]===0xdf&&b[3]===0xa3)return "webm";
  if(ascii(b,0,3)==="ID3"||(b[0]===0xff&&(b[1]&0xe0)===0xe0))return "mp3";
  if(ascii(b,0,4)==="RIFF"&&ascii(b,8,12)==="WAVE")return "wav";
  if(ascii(b,0,4)==="OggS")return "ogg";
  if(ascii(b,0,4)==="fLaC")return "flac";
  if(b[0]===0x50&&b[1]===0x4b&&b[2]===0x03&&b[3]===0x04)return "zip";
  const text=new TextDecoder().decode(b).trimStart();
  if(text.startsWith("<svg")||text.startsWith("<?xml"))return "svg";
  return "unknown";
}
async function requireType(file,allowed,label){
  const kind=await detect(file);
  if(!allowed.includes(kind))throw new Error(file.name+" is really "+kind+", not "+label+". Nothing was processed.");
  return kind;
}
function loadScript(src){return new Promise((resolve,reject)=>{const s=document.createElement("script");s.src=src;s.onload=resolve;s.onerror=()=>reject(new Error("Could not load a local library. Check connection and retry."));document.head.appendChild(s)})}
async function pdfLib(encrypt){
  if(encrypt){
    if(!window.__cantoo){window.__cantoo=await import("https://esm.sh/@cantoo/pdf-lib@2.4.1")}
    return window.__cantoo;
  }
  if(!window.PDFLib)await loadScript("https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js");
  return window.PDFLib;
}
async function pdfJs(){
  if(!window.__pdfjs){
    const mod=await import("https://unpkg.com/pdfjs-dist@4.2.67/build/pdf.min.mjs");
    const workerCode=await (await fetch("https://unpkg.com/pdfjs-dist@4.2.67/build/pdf.worker.min.mjs")).text();
    mod.GlobalWorkerOptions.workerSrc=URL.createObjectURL(new Blob([workerCode],{type:"text/javascript"}));
    window.__pdfjs=mod;
  }
  return window.__pdfjs;
}
async function jsZip(){if(!window.JSZip)await loadScript("https://unpkg.com/jszip@3.10.1/dist/jszip.min.js");return window.JSZip}
function parsePages(spec,total){
  const pages=[];
  for(const part of String(spec||"").split(",")){
    const p=part.trim();if(!p)continue;
    const m=p.match(/^(\d+)(?:-(\d+))?$/);if(!m)throw new Error("Invalid page range: "+p);
    let a=Number(m[1]),b=m[2]?Number(m[2]):a;
    if(a<1||b<1||a>total||b>total)throw new Error("Pages must be between 1 and "+total);
    const step=a<=b?1:-1;
    for(let i=a;step>0?i<=b:i>=b;i+=step)pages.push(i-1);
  }
  if(!pages.length)throw new Error("Choose at least one page");
  if(pages.length>500)throw new Error("Page cap is 500");
  return pages;
}
async function loadPdf(file,encrypt){
  await requireType(file,["pdf"],"a PDF");
  if(file.size>50*1024*1024)throw new Error("PDF cap is 50 MiB for local tools");
  const lib=await pdfLib(encrypt);
  try{return {lib,doc:await lib.PDFDocument.load(await file.arrayBuffer(),{ignoreEncryption:false})}}
  catch(e){throw new Error("Could not open PDF. It may be encrypted or damaged. Ownerz does not crack PDF passwords.")}
}
async function savePdf(doc,name){const bytes=await doc.save({useObjectStreams:true});download(new Blob([bytes],{type:"application/pdf"}),name);return bytes.length}
async function imageBitmap(file){
  await requireType(file,["jpeg","png","webp","gif"],"an image");
  if(file.size>25*1024*1024)throw new Error("Image cap is 25 MiB");
  const bmp=await createImageBitmap(file);
  if(bmp.width*bmp.height>60_000_000)throw new Error("Image cap is 60 megapixels");
  return bmp;
}
function canvasBlob(canvas,type,quality){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Export failed")),type,quality))}
async function drawImage(file,width,height,fit){
  const bmp=await imageBitmap(file);
  const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);
  const scale=fit==="cover"?Math.max(width/bmp.width,height/bmp.height):Math.min(width/bmp.width,height/bmp.height);
  const w=bmp.width*scale,h=bmp.height*scale;
  ctx.drawImage(bmp,(width-w)/2,(height-h)/2,w,h);
  return canvas;
}
function wrapText(text,max){const lines=[];for(const para of String(text).split(/\n/)){let line="";for(const word of para.split(/\s+/)){if((line+" "+word).trim().length>max){lines.push(line);line=word}else line=(line+" "+word).trim()}lines.push(line)}return lines}
async function textPdf(title,sections,name){
  const lib=await pdfLib(false);const doc=await lib.PDFDocument.create();
  const font=await doc.embedFont(lib.StandardFonts.Helvetica);
  const bold=await doc.embedFont(lib.StandardFonts.HelveticaBold);
  let page=doc.addPage([595,842]);let y=790;
  const line=(text,size,isBold)=>{for(const l of wrapText(text,92)){if(y<56){page=doc.addPage([595,842]);y=790}page.drawText(l,{x:48,y,size:size||11,font:isBold?bold:font,color:lib.rgb(0.05,0.07,0.12)});y-=(size||11)+7}};
  line(title,22,true);y-=8;
  for(const [heading,body] of sections){if(heading){y-=4;line(heading,13,true)}if(body)line(body,11,false);y-=4}
  const size=await savePdf(doc,name);return size;
}
function moneyToCents(value){
  const m=String(value).trim().match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if(!m)throw new Error("Money values need at most 2 decimals: "+value);
  const cents=BigInt(m[2])*100n+BigInt((m[3]||"").padEnd(2,"0"));
  return m[1]?-cents:cents;
}
function centsText(cents){const sign=cents<0n?"-":"";const abs=cents<0n?-cents:cents;return sign+(abs/100n).toString()+"."+(abs%100n).toString().padStart(2,"0")}
async function runPdf(o){
  const f=needFiles(1);
  if(TOOL==="pdf_merge"){
    if(f.length<2)throw new Error("Choose at least two PDFs");
    if(f.length>50)throw new Error("Merge cap is 50 PDFs");
    const lib=await pdfLib(false);const out=await lib.PDFDocument.create();let total=0;
    for(const file of f){const {doc}=await loadPdf(file,false);total+=doc.getPageCount();if(total>500)throw new Error("Merged PDF cap is 500 pages");
      const pages=await out.copyPages(doc,doc.getPageIndices());pages.forEach(p=>out.addPage(p));}
    const size=await savePdf(out,"merged.pdf");return "Merged "+f.length+" PDFs, "+total+" pages, "+size+" bytes.";
  }
  const file=f[0];
  if(TOOL==="pdf_to_images"||TOOL==="pdf_to_word"||TOOL==="pdf_compress"&&o.mode==="raster"){
    await requireType(file,["pdf"],"a PDF");
    const pdfjs=await pdfJs();
    const pdf=await pdfjs.getDocument({data:await file.arrayBuffer()}).promise;
    if(pdf.numPages>200)throw new Error("Render cap is 200 pages");
    if(TOOL==="pdf_to_word"){
      const paragraphs=[];
      for(let i=1;i<=pdf.numPages;i++){const page=await pdf.getPage(i);const tc=await page.getTextContent();
        paragraphs.push(tc.items.map(it=>it.str).join(" "));}
      const escXml=s=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
      const body=paragraphs.map(p=>"<w:p><w:r><w:t xml:space=\"preserve\">"+escXml(p)+"</w:t></w:r></w:p>").join("");
      const Zip=await jsZip();const zip=new Zip();
      zip.file("[Content_Types].xml",'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
      zip.folder("_rels").file(".rels",'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
      zip.folder("word").file("document.xml",'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+"</w:body></w:document>");
      download(await zip.generateAsync({type:"blob"}),baseName(file.name)+".docx");
      return "Extracted text from "+pdf.numPages+" pages. Layout simplified; scanned PDFs need OCR.";
    }
    const scale=Math.min(3,Math.max(0.5,Number(o.scale)||1.5));
    const rendered=[];
    for(let i=1;i<=pdf.numPages;i++){
      const page=await pdf.getPage(i);const viewport=page.getViewport({scale});
      if(viewport.width*viewport.height>40_000_000)throw new Error("Rendered page cap is 40 megapixels");
      const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
      await page.render({canvasContext:ctx,viewport}).promise;
      rendered.push(canvas);
    }
    if(TOOL==="pdf_to_images"){
      const format=o.format==="jpeg"?"image/jpeg":"image/png";const ext=o.format==="jpeg"?"jpg":"png";
      if(rendered.length===1){download(await canvasBlob(rendered[0],format,0.92),baseName(file.name)+"-page-1."+ext)}
      else{const Zip=await jsZip();const zip=new Zip();
        for(let i=0;i<rendered.length;i++)zip.file("page-"+(i+1)+"."+ext,await canvasBlob(rendered[i],format,0.92));
        download(await zip.generateAsync({type:"blob"}),baseName(file.name)+"-images.zip");}
      return "Rendered "+rendered.length+" page image(s) locally.";
    }
    const lib=await pdfLib(false);const out=await lib.PDFDocument.create();
    const quality=Math.min(0.95,Math.max(0.3,Number(o.quality)||0.72));
    for(const canvas of rendered){
      const blob=await canvasBlob(canvas,"image/jpeg",quality);
      const img=await out.embedJpg(await blob.arrayBuffer());
      const page=out.addPage([canvas.width/scale,canvas.height/scale]);
      page.drawImage(img,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
    }
    const size=await savePdf(out,baseName(file.name)+"-compressed.pdf");
    return "Raster compressed: "+file.size+" -> "+size+" bytes. Selectable text is not preserved in raster mode.";
  }
  const encrypt=TOOL==="pdf_password_protect";
  const {lib,doc}=await loadPdf(file,encrypt);
  const total=doc.getPageCount();
  if(total>500)throw new Error("PDF cap is 500 pages");
  if(TOOL==="pdf_split"||TOOL==="pdf_organize_pages"){
    const pages=parsePages(TOOL==="pdf_split"?o.range:o.order,total);
    const out=await lib.PDFDocument.create();
    const copied=await out.copyPages(doc,pages);copied.forEach(p=>out.addPage(p));
    const size=await savePdf(out,baseName(file.name)+"-pages.pdf");
    return "Kept "+pages.length+" page(s), "+size+" bytes.";
  }
  if(TOOL==="pdf_rotate_pages"){
    const degrees=[90,180,270].includes(Number(o.degrees))?Number(o.degrees):90;
    const pages=o.range&&o.range.trim()?parsePages(o.range,total):doc.getPageIndices();
    for(const i of pages){const page=doc.getPage(i);page.setRotation(lib.degrees((page.getRotation().angle+degrees)%360))}
    await savePdf(doc,baseName(file.name)+"-rotated.pdf");return "Rotated "+pages.length+" page(s) by "+degrees+" degrees.";
  }
  if(TOOL==="pdf_compress"){
    doc.setTitle("");doc.setAuthor("");doc.setSubject("");doc.setKeywords([]);doc.setProducer("Ownerz");doc.setCreator("Ownerz");
    const size=await savePdf(doc,baseName(file.name)+"-optimized.pdf");
    return "Optimized structure/metadata: "+file.size+" -> "+size+" bytes. Use raster mode for image-heavy PDFs.";
  }
  if(TOOL==="pdf_password_protect"){
    if(!o.password||o.password.length<4)throw new Error("Use a password of at least 4 characters");
    if(typeof doc.encrypt!=="function")throw new Error("Encryption library unavailable in this browser");
    doc.encrypt({userPassword:o.password,ownerPassword:o.password,permissions:{printing:"highResolution",modifying:false,copying:false,annotating:false,fillingForms:true,contentAccessibility:true,documentAssembly:false}});
    const bytes=await doc.save({useObjectStreams:false});
    download(new Blob([bytes],{type:"application/pdf"}),baseName(file.name)+"-protected.pdf");
    return "Encrypted locally. Keep the password: Ownerz cannot recover it.";
  }
  if(TOOL==="pdf_sign_fill"){
    let filled=0;
    try{
      const form=doc.getForm();
      for(const line of String(o.fields||"").split(/\n/)){
        const idx=line.indexOf("=");if(idx<1)continue;
        const name=line.slice(0,idx).trim(),value=line.slice(idx+1).trim();
        try{form.getTextField(name).setText(value);filled++}
        catch(e){try{form.getCheckBox(name).check();filled++}catch(e2){}}
      }
    }catch(e){}
    const page=doc.getPage(total-1);
    const font=await doc.embedFont(lib.StandardFonts.HelveticaOblique);
    if(o.signature&&o.signature.trim()){
      page.drawText(o.signature.trim(),{x:48,y:64,size:22,font,color:lib.rgb(0.05,0.1,0.35)});
      page.drawLine({start:{x:48,y:56},end:{x:300,y:56},thickness:1,color:lib.rgb(0.2,0.25,0.4)});
    }
    const sigCanvas=$("#sigCanvas");
    if(sigCanvas&&sigCanvas.dataset.drawn==="1"){
      const blob=await canvasBlob(sigCanvas,"image/png");
      const img=await doc.embedPng(await blob.arrayBuffer());
      const sigScale=Math.min(240/img.width,68/img.height);page.drawImage(img,{x:48,y:76,width:img.width*sigScale,height:img.height*sigScale});
    }
    await savePdf(doc,baseName(file.name)+"-signed.pdf");
    return "Filled "+filled+" form field(s) and added visual signature. Not a qualified digital signature.";
  }
  throw new Error("Unsupported PDF tool");
}
async function runImagesToPdf(o){
  const f=needFiles(1);if(f.length>100)throw new Error("Cap is 100 images");
  const lib=await pdfLib(false);const doc=await lib.PDFDocument.create();
  for(const file of f){
    const bmp=await imageBitmap(file);
    const canvas=document.createElement("canvas");canvas.width=bmp.width;canvas.height=bmp.height;
    canvas.getContext("2d").drawImage(bmp,0,0);
    const blob=await canvasBlob(canvas,"image/jpeg",0.92);
    const img=await doc.embedJpg(await blob.arrayBuffer());
    const pageW=595,pageH=842,scale=Math.min(pageW/bmp.width,pageH/bmp.height);
    const page=doc.addPage([pageW,pageH]);
    page.drawImage(img,{x:(pageW-bmp.width*scale)/2,y:(pageH-bmp.height*scale)/2,width:bmp.width*scale,height:bmp.height*scale});
  }
  const size=await savePdf(doc,"images.pdf");return "Created PDF with "+f.length+" image(s), "+size+" bytes.";
}
async function runOffice(o){
  const file=needFiles(1)[0];
  await requireType(file,["zip"],"a DOCX, XLSX or PPTX file");
  const ext=(file.name.split(".").pop()||"").toLowerCase();
  if(!["docx","xlsx","pptx"].includes(ext))throw new Error("Choose a .docx, .xlsx or .pptx file");
  const Zip=await jsZip();const zip=await Zip.loadAsync(file);
  const names=Object.keys(zip.files);
  if(names.length>2000)throw new Error("Office package cap is 2000 entries");
  const xmlText=async name=>{
    const entry=zip.file(name);if(!entry)return "";
    const xml=await entry.async("string");
    if(xml.length>20_000_000)throw new Error("Office document is too large");
    const parsed=new DOMParser().parseFromString(xml,"application/xml");
    return [...parsed.getElementsByTagName("*")].filter(n=>["t","v"].includes(n.localName)).map(n=>n.textContent).join(" ");
  };
  let sections=[];
  if(ext==="docx")sections=[["",await xmlText("word/document.xml")]];
  else if(ext==="pptx"){
    const slides=names.filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).sort();
    for(let i=0;i<slides.length;i++)sections.push(["Slide "+(i+1),await xmlText(slides[i])]);
  }else{
    const shared=await xmlText("xl/sharedStrings.xml");
    const sheets=names.filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    for(let i=0;i<sheets.length;i++)sections.push(["Sheet "+(i+1),(await xmlText(sheets[i]))+(shared?"\n"+shared:"")]);
  }
  if(!sections.some(s=>s[1].trim()))throw new Error("No readable text found in that Office file");
  await textPdf(baseName(file.name),sections,baseName(file.name)+".pdf");
  return "Converted readable text/tables to PDF. Complex layout, charts and animations are simplified.";
}
async function runHeic(o){
  const f=needFiles(1);if(f.length>50)throw new Error("Cap is 50 HEIC files");
  const outputs=[];
  for(const file of f){
    await requireType(file,["heic"],"a HEIC/HEIF photo");
    let blob=null;
    try{const bmp=await createImageBitmap(file);const canvas=document.createElement("canvas");
      canvas.width=bmp.width;canvas.height=bmp.height;canvas.getContext("2d").drawImage(bmp,0,0);
      blob=await canvasBlob(canvas,"image/jpeg",0.92);}
    catch(e){
      if(!window.heic2any)await loadScript("https://unpkg.com/heic2any@0.0.4/dist/heic2any.min.js");
      const converted=await window.heic2any({blob:file,toType:"image/jpeg",quality:0.92});
      blob=Array.isArray(converted)?converted[0]:converted;
    }
    outputs.push({name:baseName(file.name)+".jpg",blob});
  }
  if(outputs.length===1)download(outputs[0].blob,outputs[0].name);
  else{const Zip=await jsZip();const zip=new Zip();outputs.forEach(x=>zip.file(x.name,x.blob));
    download(await zip.generateAsync({type:"blob"}),"heic-jpg.zip");}
  return "Converted "+outputs.length+" HEIC photo(s). Metadata was not copied.";
}
function gifEncode(frames,width,height,delayCs){
  const palette=[];for(let r=0;r<8;r++)for(let g=0;g<8;g++)for(let b=0;b<4;b++)palette.push([r*36,g*36,b*85]);
  const bytes=[];const push=s=>{for(const c of s)bytes.push(c.charCodeAt(0))};
  push("GIF89a");bytes.push(width&255,width>>8,height&255,height>>8,0xf7,0,0);
  for(const [r,g,b] of palette)bytes.push(r,g,b);
  bytes.push(0x21,0xff,11);push("NETSCAPE2.0");bytes.push(3,1,0,0,0);
  for(const frame of frames){
    bytes.push(0x21,0xf9,4,0,delayCs&255,delayCs>>8,0,0);
    bytes.push(0x2c,0,0,0,0,width&255,width>>8,height&255,height>>8,0);
    const indices=new Uint8Array(width*height);
    for(let i=0;i<width*height;i++){const r=frame[i*4],g=frame[i*4+1],b=frame[i*4+2];
      indices[i]=((r>>5)<<5)|((g>>5)<<2)|(b>>6);}
    const minCode=8,clear=256,eoi=257;
    let dict=new Map(),next=258,codeSize=9;
    const reset=()=>{dict=new Map();for(let i=0;i<256;i++)dict.set(String(i),i);next=258;codeSize=9};
    reset();
    const out=[];let bitBuffer=0,bitCount=0;
    const emit=code=>{bitBuffer|=code<<bitCount;bitCount+=codeSize;
      while(bitCount>=8){out.push(bitBuffer&255);bitBuffer>>=8;bitCount-=8}};
    emit(clear);
    let prefix=String(indices[0]);
    for(let i=1;i<indices.length;i++){
      const k=indices[i],joined=prefix+","+k;
      if(dict.has(joined)){prefix=joined}
      else{
        emit(dict.get(prefix));
        if(next<4096){dict.set(joined,next++);if(next>(1<<codeSize)&&codeSize<12)codeSize++}
        else{emit(clear);reset()}
        prefix=String(k);
      }
    }
    emit(dict.get(prefix));emit(eoi);
    if(bitCount>0)out.push(bitBuffer&255);
    bytes.push(minCode);
    for(let i=0;i<out.length;i+=255){const chunk=out.slice(i,i+255);bytes.push(chunk.length,...chunk)}
    bytes.push(0);
  }
  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)],{type:"image/gif"});
}
function loadVideo(file){
  return new Promise((resolve,reject)=>{
    const video=document.createElement("video");video.playsInline=true;video.muted=true;
    video.src=URL.createObjectURL(file);
    video.onloadedmetadata=()=>resolve(video);
    video.onerror=()=>reject(new Error("Browser cannot decode that video"));
  });
}
function seek(video,time){return new Promise(resolve=>{video.onseeked=()=>resolve();video.currentTime=time})}
async function runVideoGif(o){
  const file=needFiles(1)[0];await requireType(file,["mp4","mov","webm"],"a video");
  if(file.size>100*1024*1024)throw new Error("Video cap is 100 MiB");
  const video=await loadVideo(file);
  const start=Math.max(0,Number(o.start)||0),duration=Math.min(15,Math.max(0.5,Number(o.duration)||5));
  const fps=Math.min(15,Math.max(5,Number(o.fps)||10));
  const width=Math.min(640,Math.max(160,Number(o.width)||480));
  const height=Math.round(width*video.videoHeight/video.videoWidth);
  const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d");const frames=[];
  const count=Math.floor(duration*fps);
  for(let i=0;i<count;i++){
    await seek(video,Math.min(video.duration-0.05,start+i/fps));
    ctx.drawImage(video,0,0,width,height);
    frames.push(ctx.getImageData(0,0,width,height).data);
    setStatus("Capturing GIF frame "+(i+1)+" / "+count);
  }
  download(gifEncode(frames,width,height,Math.round(100/fps)),baseName(file.name)+".gif");
  URL.revokeObjectURL(video.src);
  return "Created looping GIF, "+count+" frames at "+fps+" fps.";
}
async function runImageTools(o){
  const f=needFiles(1);
  if(TOOL==="image_batch_convert"){
    if(f.length>100)throw new Error("Cap is 100 images");
    const format=["png","jpeg","webp"].includes(o.format)?o.format:"jpeg";
    const Zip=await jsZip();const zip=new Zip();
    for(const file of f){const bmp=await imageBitmap(file);const canvas=document.createElement("canvas");
      canvas.width=bmp.width;canvas.height=bmp.height;canvas.getContext("2d").drawImage(bmp,0,0);
      zip.file(baseName(file.name)+"."+(format==="jpeg"?"jpg":format),await canvasBlob(canvas,"image/"+format,Number(o.quality)||0.9));}
    download(await zip.generateAsync({type:"blob"}),"images-converted.zip");
    return "Converted "+f.length+" image(s) to "+format.toUpperCase()+". Metadata stripped by re-encode.";
  }
  const file=f[0];
  if(TOOL==="image_compress_target"){
    const target=Math.max(10,Number(o.targetKb)||200)*1024;
    const bmp=await imageBitmap(file);
    const format=o.format==="webp"?"image/webp":"image/jpeg";
    let best=null;
    for(const scale of [1,0.85,0.7,0.55,0.4,0.3]){
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(16,Math.round(bmp.width*scale));canvas.height=Math.max(16,Math.round(bmp.height*scale));
      canvas.getContext("2d").drawImage(bmp,0,0,canvas.width,canvas.height);
      for(const quality of [0.92,0.82,0.72,0.62,0.5,0.4,0.3]){
        const blob=await canvasBlob(canvas,format,quality);
        if(!best||Math.abs(blob.size-target)<Math.abs(best.size-target))best=blob;
        if(blob.size<=target){download(blob,baseName(file.name)+"-"+Math.round(blob.size/1024)+"kb."+(format==="image/webp"?"webp":"jpg"));
          return "Compressed "+file.size+" -> "+blob.size+" bytes (target "+target+").";}
      }
    }
    download(best,baseName(file.name)+"-smallest."+(format==="image/webp"?"webp":"jpg"));
    return "Closest result is "+best.size+" bytes; target "+target+" was not reachable without more loss.";
  }
  if(TOOL==="image_social_crop"){
    const presets={square:[1080,1080],portrait:[1080,1350],story:[1080,1920],landscape:[1920,1080],og:[1200,630]};
    const [w,h]=presets[o.preset]||presets.square;
    const canvas=await drawImage(file,w,h,"cover");
    download(await canvasBlob(canvas,"image/jpeg",0.92),baseName(file.name)+"-"+o.preset+".jpg");
    return "Cropped to "+w+"x"+h+".";
  }
  if(TOOL==="favicon_generator"){
    const Zip=await jsZip();const zip=new Zip();
    for(const size of [16,32,48,64,128,180,192,512]){
      const canvas=await drawImage(file,size,size,"cover");
      zip.file("favicon-"+size+"x"+size+".png",await canvasBlob(canvas,"image/png"));
    }
    zip.file("site.webmanifest",JSON.stringify({name:"My site",icons:[192,512].map(s=>({src:"favicon-"+s+"x"+s+".png",sizes:s+"x"+s,type:"image/png"}))},null,2));
    zip.file("favicon.html",'<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">\n<link rel="apple-touch-icon" sizes="180x180" href="/favicon-180x180.png">\n<link rel="manifest" href="/site.webmanifest">');
    download(await zip.generateAsync({type:"blob"}),"favicons.zip");
    return "Created PNG favicon sizes, manifest and HTML snippet.";
  }
  if(TOOL==="svg_optimize"){
    await requireType(file,["svg"],"an SVG");
    if(file.size>5*1024*1024)throw new Error("SVG cap is 5 MiB");
    let text=await file.text();
    const before=text.length;
    text=text.replace(/<!--[\s\S]*?-->/g,"").replace(/<metadata[\s\S]*?<\/metadata>/gi,"")
      .replace(/<script[\s\S]*?<\/script>/gi,"").replace(/\son\w+="[^"]*"/gi,"")
      .replace(/>\s+</g,"><").trim();
    if(!/<svg[\s>]/i.test(text))throw new Error("That file does not contain an SVG root");
    download(new Blob([text],{type:"image/svg+xml"}),baseName(file.name)+"-optimized.svg");
    return "Optimized SVG "+before+" -> "+text.length+" chars. Scripts and event handlers removed.";
  }
  throw new Error("Unsupported image tool");
}
function wavBlob(buffer){
  const channels=Math.min(2,buffer.numberOfChannels),sampleRate=buffer.sampleRate,length=buffer.length;
  const bytes=44+length*channels*2;const out=new ArrayBuffer(bytes);const view=new DataView(out);
  const writeStr=(off,s)=>{for(let i=0;i<s.length;i++)view.setUint8(off+i,s.charCodeAt(i))};
  writeStr(0,"RIFF");view.setUint32(4,bytes-8,true);writeStr(8,"WAVEfmt ");
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);
  view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*channels*2,true);
  view.setUint16(32,channels*2,true);view.setUint16(34,16,true);writeStr(36,"data");
  view.setUint32(40,length*channels*2,true);
  const data=[];for(let c=0;c<channels;c++)data.push(buffer.getChannelData(c));
  let offset=44;
  for(let i=0;i<length;i++)for(let c=0;c<channels;c++){
    const sample=Math.max(-1,Math.min(1,data[c][i]));
    view.setInt16(offset,sample<0?sample*0x8000:sample*0x7fff,true);offset+=2;
  }
  return new Blob([out],{type:"audio/wav"});
}
async function decodeAudio(file,ctx){
  await requireType(file,["mp3","wav","ogg","flac","m4a"],"audio");
  if(file.size>50*1024*1024)throw new Error("Audio cap is 50 MiB");
  const buffer=await ctx.decodeAudioData(await file.arrayBuffer());
  if(buffer.duration>600)throw new Error("Audio cap is 10 minutes");
  return buffer;
}
async function renderAudio(buffer,transform){
  const offline=new OfflineAudioContext(Math.min(2,buffer.numberOfChannels),buffer.length,buffer.sampleRate);
  const source=offline.createBufferSource();source.buffer=buffer;
  const node=transform?transform(offline,source):source;
  node.connect(offline.destination);source.start();
  return offline.startRendering();
}
async function runAudioTools(o){
  const ctx=new (window.AudioContext||window.webkitAudioContext)();
  try{
    if(TOOL==="audio_join"){
      const f=needFiles(2);if(f.length>50)throw new Error("Cap is 50 audio files");
      const buffers=[];for(const file of f)buffers.push(await decodeAudio(file,ctx));
      const sampleRate=buffers[0].sampleRate,channels=Math.max(...buffers.map(b=>b.numberOfChannels));
      const crossfade=Math.min(3,Math.max(0,Number(o.crossfade)||0));
      const total=buffers.reduce((sum,b)=>sum+b.duration,0)-crossfade*(buffers.length-1);
      if(total>600)throw new Error("Joined audio cap is 10 minutes");
      const offline=new OfflineAudioContext(channels,Math.ceil(total*sampleRate),sampleRate);
      let at=0;
      buffers.forEach((buffer,i)=>{
        const source=offline.createBufferSource();source.buffer=buffer;
        const gain=offline.createGain();
        if(crossfade>0&&i>0){gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(1,at+crossfade)}
        if(crossfade>0&&i<buffers.length-1){const end=at+buffer.duration;gain.gain.setValueAtTime(1,end-crossfade);gain.gain.linearRampToValueAtTime(0,end)}
        source.connect(gain).connect(offline.destination);source.start(at);
        at+=buffer.duration-crossfade;
      });
      download(wavBlob(await offline.startRendering()),"joined.wav");
      return "Joined "+f.length+" audio files into WAV.";
    }
    const file=needFiles(1)[0];const buffer=await decodeAudio(file,ctx);
    if(TOOL==="ringtone_maker"){
      const start=Math.max(0,Number(o.start)||0),duration=Math.min(40,Math.max(1,Number(o.duration)||30));
      const offline=new OfflineAudioContext(Math.min(2,buffer.numberOfChannels),Math.ceil(duration*buffer.sampleRate),buffer.sampleRate);
      const source=offline.createBufferSource();source.buffer=buffer;
      const gain=offline.createGain();gain.gain.setValueAtTime(0,0);gain.gain.linearRampToValueAtTime(1,0.2);
      gain.gain.setValueAtTime(1,Math.max(0.2,duration-0.5));gain.gain.linearRampToValueAtTime(0,duration);
      source.connect(gain).connect(offline.destination);source.start(0,start,duration);
      download(wavBlob(await offline.startRendering()),baseName(file.name)+"-ringtone.wav");
      return "Created "+duration+"s ringtone WAV with fades.";
    }
    if(TOOL==="audio_silence_remover"){
      const threshold=Math.pow(10,(Math.min(-20,Math.max(-60,Number(o.threshold)||-45)))/20);
      const minSilence=Math.max(0.1,Number(o.minSilence)||0.7);
      const data=buffer.getChannelData(0),windowSize=Math.floor(buffer.sampleRate*0.05);
      const keep=[];
      for(let i=0;i<data.length;i+=windowSize){
        let peak=0;for(let j=i;j<Math.min(data.length,i+windowSize);j++)peak=Math.max(peak,Math.abs(data[j]));
        keep.push(peak>=threshold);
      }
      const minWindows=Math.ceil(minSilence/0.05);
      for(let i=0;i<keep.length;i++){
        if(keep[i])continue;let j=i;while(j<keep.length&&!keep[j])j++;
        if(j-i<minWindows)for(let k=i;k<j;k++)keep[k]=true;
        i=j;
      }
      const keptWindows=keep.filter(Boolean).length;
      if(!keptWindows)throw new Error("Everything looks silent at that threshold");
      const channels=Math.min(2,buffer.numberOfChannels);
      const offline=new OfflineAudioContext(channels,keptWindows*windowSize,buffer.sampleRate);
      let at=0;
      for(let i=0;i<keep.length;i++){
        if(!keep[i])continue;
        const source=offline.createBufferSource();source.buffer=buffer;
        source.connect(offline.destination);source.start(at,i*0.05,0.05);at+=0.05;
      }
      download(wavBlob(await offline.startRendering()),baseName(file.name)+"-no-silence.wav");
      return "Removed long silence: "+buffer.duration.toFixed(1)+"s -> "+at.toFixed(1)+"s.";
    }
    if(TOOL==="audio_noise_remover"){
      const strength=Math.min(1,Math.max(0,Number(o.strength)||0.6));
      const rendered=await renderAudio(buffer,(offline,source)=>{
        const highpass=offline.createBiquadFilter();highpass.type="highpass";highpass.frequency.value=80+strength*120;
        const lowpass=offline.createBiquadFilter();lowpass.type="lowpass";lowpass.frequency.value=12000-strength*5000;
        const comp=offline.createDynamicsCompressor();comp.threshold.value=-50+strength*20;comp.ratio.value=4+strength*8;
        source.connect(highpass).connect(lowpass).connect(comp);return comp;
      });
      download(wavBlob(rendered),baseName(file.name)+"-cleaned.wav");
      return "Basic local noise reduction applied. This is filtering/gating, not AI restoration.";
    }
  }finally{ctx.close().catch(()=>{})}
  throw new Error("Unsupported audio tool");
}
function parseCaptions(text){
  const cues=[];const normalized=text.replace(/\r/g,"").replace(/^WEBVTT.*\n/,"");
  for(const block of normalized.split(/\n\n+/)){
    const lines=block.trim().split("\n").filter(Boolean);
    const timeLine=lines.find(l=>l.includes("-->"));if(!timeLine)continue;
    const [a,b]=timeLine.split("-->").map(s=>s.trim().split(" ")[0]);
    const parse=t=>{const p=t.replace(",",".").split(":").map(Number);
      return p.length===3?p[0]*3600+p[1]*60+p[2]:p[0]*60+p[1]};
    const body=lines.slice(lines.indexOf(timeLine)+1).join("\n");
    if(body)cues.push({start:parse(a),end:parse(b),body});
  }
  if(!cues.length)throw new Error("No captions found. Paste or choose SRT/VTT.");
  if(cues.length>5000)throw new Error("Caption cap is 5000 cues");
  return cues;
}
function formatCueTime(seconds,vtt){
  const ms=Math.max(0,Math.round(seconds*1000));
  const h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),s=Math.floor(ms%60000/1000),milli=ms%1000;
  return String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":"+String(s).padStart(2,"0")+(vtt?".":",")+String(milli).padStart(3,"0");
}
async function runCaptionsEditor(o){
  const file=files()[0];
  const text=file?await file.text():(o.captions||"");
  if(!text)throw new Error("Choose an SRT/VTT file");
  if(text.length>2_000_000)throw new Error("Captions cap is 2 MB");
  const shift=Number(o.shift)||0;const vtt=o.format!=="srt";
  const cues=parseCaptions(text).map(c=>({...c,start:Math.max(0,c.start+shift),end:Math.max(0.1,c.end+shift)}));
  const output=(vtt?"WEBVTT\n\n":"")+cues.map((c,i)=>(vtt?"":(i+1)+"\n")+formatCueTime(c.start,vtt)+" --> "+formatCueTime(c.end,vtt)+"\n"+c.body).join("\n\n")+"\n";
  download(new Blob([output],{type:"text/plain"}),"captions."+(vtt?"vtt":"srt"));
  show(output.slice(0,4000));
  return "Converted "+cues.length+" cues to "+(vtt?"VTT":"SRT")+" with "+shift+"s shift.";
}
async function recordCanvasVideo(videos,draw,width,height){
  const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d");
  const stream=canvas.captureStream(30);
  let audioCtx=null;
  try{
    audioCtx=new (window.AudioContext||window.webkitAudioContext)();
    const dest=audioCtx.createMediaStreamDestination();
    for(const video of videos){
      const source=audioCtx.createMediaElementSource(video);
      source.connect(dest);
    }
    dest.stream.getAudioTracks().forEach(t=>stream.addTrack(t));
  }catch(e){}
  const mime=["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find(m=>window.MediaRecorder&&MediaRecorder.isTypeSupported(m));
  if(!mime)throw new Error("This browser cannot record WebM video");
  const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:6_000_000});
  const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
  const stopped=new Promise(resolve=>recorder.onstop=resolve);
  recorder.start(250);
  let raf=0;const paint=()=>{draw(ctx,width,height);raf=requestAnimationFrame(paint)};paint();
  for(const video of videos){
    video.muted=false;
    await video.play();
    await new Promise(resolve=>{video.onended=resolve});
  }
  cancelAnimationFrame(raf);recorder.stop();await stopped;
  if(audioCtx)await audioCtx.close().catch(()=>{});
  return new Blob(chunks,{type:"video/webm"});
}
async function runVideoTools(o){
  const f=needFiles(TOOL==="video_merge"?2:1);
  for(const file of f){await requireType(file,["mp4","mov","webm"],"a video");
    if(file.size>100*1024*1024)throw new Error("Video cap is 100 MiB per file");}
  const videos=[];for(const file of f)videos.push(await loadVideo(file));
  const total=videos.reduce((s,v)=>s+v.duration,0);
  if(total>180)throw new Error("Realtime export cap is 3 minutes total");
  let width=1280,height=720,draw;
  const active=()=>videos.find(v=>!v.paused&&!v.ended)||videos[videos.length-1];
  if(TOOL==="video_merge"){
    width=Math.min(1920,videos[0].videoWidth||1280);height=Math.round(width*(videos[0].videoHeight/videos[0].videoWidth));
    draw=(ctx,w,h)=>{const v=active();ctx.fillStyle="#000";ctx.fillRect(0,0,w,h);const sc=Math.min(w/v.videoWidth,h/v.videoHeight);ctx.drawImage(v,(w-v.videoWidth*sc)/2,(h-v.videoHeight*sc)/2,v.videoWidth*sc,v.videoHeight*sc)};
  }else if(TOOL==="video_rotate_crop"){
    const degrees=[0,90,180,270].includes(Number(o.degrees))?Number(o.degrees):90;
    const crop=Math.min(100,Math.max(50,Number(o.crop)||100))/100;
    const swap=degrees===90||degrees===270;
    width=Math.min(1920,swap?videos[0].videoHeight:videos[0].videoWidth);
    height=Math.round(width*(swap?videos[0].videoWidth:videos[0].videoHeight)/(swap?videos[0].videoHeight:videos[0].videoWidth));
    draw=(ctx,w,h)=>{const v=active();ctx.fillStyle="#000";ctx.fillRect(0,0,w,h);ctx.save();ctx.translate(w/2,h/2);ctx.rotate(degrees*Math.PI/180);
      const dw=(swap?h:w)*crop,dh=(swap?w:h)*crop;
      ctx.drawImage(v,v.videoWidth*(1-crop)/2,v.videoHeight*(1-crop)/2,v.videoWidth*crop,v.videoHeight*crop,-dw/2,-dh/2,dw,dh);ctx.restore()};
  }else if(TOOL==="video_vertical_resize"){
    const presets={story:[1080,1920],square:[1080,1080],portrait:[1080,1350],landscape:[1920,1080]};
    [width,height]=presets[o.preset]||presets.story;
    draw=(ctx,w,h)=>{const v=active();
      if(o.mode==="blur"){ctx.save();ctx.filter="blur(40px) brightness(0.7)";
        const s=Math.max(w/v.videoWidth,h/v.videoHeight);ctx.drawImage(v,(w-v.videoWidth*s)/2,(h-v.videoHeight*s)/2,v.videoWidth*s,v.videoHeight*s);ctx.restore();
        const s2=Math.min(w/v.videoWidth,h/v.videoHeight);ctx.drawImage(v,(w-v.videoWidth*s2)/2,(h-v.videoHeight*s2)/2,v.videoWidth*s2,v.videoHeight*s2);}
      else{const s=Math.max(w/v.videoWidth,h/v.videoHeight);ctx.drawImage(v,(w-v.videoWidth*s)/2,(h-v.videoHeight*s)/2,v.videoWidth*s,v.videoHeight*s)}};
  }else if(TOOL==="captions_burn"){
    const cues=parseCaptions(o.captions||"");
    width=Math.min(1920,videos[0].videoWidth||1280);height=Math.round(width*videos[0].videoHeight/videos[0].videoWidth);
    draw=(ctx,w,h)=>{const v=active();ctx.drawImage(v,0,0,w,h);
      const cue=cues.find(c=>v.currentTime>=c.start&&v.currentTime<=c.end);
      if(cue){ctx.font="600 "+Math.max(24,Math.round(h*0.045))+"px sans-serif";ctx.textAlign="center";
        const lines=cue.body.replace(/<[^>]+>/g,"").split("\n");
        lines.forEach((line,i)=>{const y=h-40-(lines.length-1-i)*Math.max(30,h*0.055);
          ctx.fillStyle="rgba(0,0,0,0.72)";const tw=ctx.measureText(line).width;
          ctx.fillRect((w-tw)/2-14,y-Math.max(24,h*0.045),tw+28,Math.max(34,h*0.06));
          ctx.fillStyle="#fff";ctx.fillText(line,w/2,y);});}};
  }
  setStatus("Exporting in real time ("+Math.ceil(total)+"s). Keep this tab open.");
  const blob=await recordCanvasVideo(videos,draw,width,height);
  videos.forEach(v=>URL.revokeObjectURL(v.src));
  download(blob,baseName(f[0].name)+"-"+TOOL+".webm");
  return "Exported WebM locally. Browser codec limits apply; MP4 is not claimed.";
}
function randomBelow(max){
  const limit=Math.floor(0xffffffff/max)*max;const buf=new Uint32Array(1);
  do{crypto.getRandomValues(buf)}while(buf[0]>=limit);
  return buf[0]%max;
}
async function shaHex(file,algo){
  const digest=await crypto.subtle.digest(algo,await file.arrayBuffer());
  return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
async function runDaily(o){
  if(TOOL==="password_generator"){
    const length=Math.min(128,Math.max(8,Number(o.length)||20));
    let alphabet="abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
    if(o.symbols!=="no")alphabet+="!@#$%^&*()-_=+[]{}<>?";
    let password="";for(let i=0;i<length;i++)password+=alphabet[randomBelow(alphabet.length)];
    show(password);
    return "Generated locally with crypto.getRandomValues. Nothing sent or stored.";
  }
  if(TOOL==="passphrase_generator"){
    const words="anchor apple arrow atlas autumn bamboo beacon birch breeze bridge brook candle canyon cedar cipher cliff cloud cobalt comet copper coral cosmic creek crystal dawn delta desert diamond drift dune eagle ember emerald falcon feather fern fjord flame flint forest frost galaxy garden glacier glade granite harbor harvest hazel heron horizon island ivory jade jasmine juniper karma lagoon lantern laurel lava lemon lilac linen lion lotus lunar magnet mango maple marble meadow mesa meteor mint mist moon moss nectar noble north nova oak ocean olive onyx opal orbit orchard otter pearl pebble pepper pine pioneer planet plum polar pond prairie quartz quest quill rain raven reef ridge river robin rocket rowan ruby sable saddle sage salmon sand sapphire scarlet sea shadow shell shore silver sky slate snow solar sparrow spice spring spruce star stone storm stream summit sun surf swan talon tempest terra thistle tide tiger timber topaz trail tree tulip tundra umber valley velvet violet vista vivid volcano walnut wave willow wind winter wisp wolf wonder wood yarn yellow zenith zephyr zinc".split(" ");
    const count=Math.min(12,Math.max(3,Number(o.words)||5));
    const phrase=Array.from({length:count},()=>words[randomBelow(words.length)]).join(o.separator||"-");
    show(phrase);
    return "Generated locally. Nothing sent or stored.";
  }
  if(TOOL==="file_checksum"){
    const file=needFiles(1)[0];
    if(file.size>500*1024*1024)throw new Error("Checksum cap is 500 MiB");
    const [sha256,sha512,kind]=await Promise.all([shaHex(file,"SHA-256"),shaHex(file,"SHA-512"),detect(file)]);
    const expected=(o.expected||"").trim().toLowerCase();
    const match=expected?(expected===sha256||expected===sha512):null;
    show({file:file.name,size:file.size,real_type:kind,sha256,sha512,expected_match:match});
    return match===false?"Checksum does not match the expected value.":"Checksum computed locally.";
  }
  if(TOOL==="file_compare"){
    const f=needFiles(2);
    const info=[];
    for(const file of f)info.push({name:file.name,size:file.size,real_type:await detect(file),sha512:await shaHex(file,"SHA-512")});
    let diff=null;
    if(f[0].size<2_000_000&&f[1].size<2_000_000){
      const [a,b]=await Promise.all(f.map(x=>x.text()));
      if(!a.includes("\0")&&!b.includes("\0")){
        const la=a.split(/\n/),lb=b.split(/\n/);diff=[];
        for(let i=0;i<Math.max(la.length,lb.length)&&diff.length<200;i++)
          if(la[i]!==lb[i])diff.push({line:i+1,a:la[i]??null,b:lb[i]??null});
      }
    }
    show({identical:info[0].sha512===info[1].sha512,files:info,line_differences:diff});
    return info[0].sha512===info[1].sha512?"Files are byte-identical.":"Files differ.";
  }
  if(TOOL==="zip_create_extract"){
    const Zip=await jsZip();const f=needFiles(1);
    if(o.mode==="extract"){
      const file=f[0];await requireType(file,["zip"],"a ZIP");
      const zip=await Zip.loadAsync(file);
      const entries=Object.values(zip.files).filter(e=>!e.dir);
      if(entries.length>500)throw new Error("ZIP entry cap is 500");
      let total=0;const names=[];
      for(const entry of entries){
        if(entry.name.includes("..")||entry.name.startsWith("/")||entry.name.includes("\\"))
          throw new Error("Unsafe ZIP entry blocked: "+entry.name);
        const blob=await entry.async("blob");total+=blob.size;
        if(total>200*1024*1024)throw new Error("Extracted size cap is 200 MiB");
        download(blob,entry.name.split("/").pop());names.push(entry.name);
      }
      show(names);return "Extracted "+names.length+" file(s) locally with zip-slip checks.";
    }
    if(f.length>500)throw new Error("ZIP cap is 500 files");
    const total=f.reduce((s,x)=>s+x.size,0);
    if(total>200*1024*1024)throw new Error("ZIP input cap is 200 MiB");
    const zip=new Zip();f.forEach(file=>zip.file(file.name,file));
    download(await zip.generateAsync({type:"blob",compression:"DEFLATE"}),"ownerz.zip");
    return "Created ZIP with "+f.length+" file(s) locally.";
  }
  if(TOOL==="cv_builder"){
    if(!o.name)throw new Error("Name is required");
    await textPdf(o.name,[[o.headline||"",o.contact||""],["Summary",o.summary||""],["Experience",o.experience||""],["Skills",o.skills||""]],"cv.pdf");
    return "CV PDF created locally.";
  }
  if(TOOL==="quote_generator"||TOOL==="receipt_generator"){
    const lines=String(o.items||"").split(/\n/).filter(x=>x.trim());
    if(!lines.length)throw new Error("Add at least one item");
    let subtotal=0n;const rows=[];
    for(const line of lines){
      const parts=line.split("|").map(x=>x.trim());
      if(parts.length!==3)throw new Error("Item format: description | qty | unit price");
      const qty=Number(parts[1]);
      if(!Number.isFinite(qty)||qty<=0||qty>100000)throw new Error("Invalid quantity: "+parts[1]);
      const unit=moneyToCents(parts[2]);
      const lineTotal=BigInt(Math.round(qty*1000))*unit/1000n;
      subtotal+=lineTotal;
      rows.push(parts[0]+"  x"+parts[1]+"  @ "+centsText(unit)+"  = "+centsText(lineTotal));
    }
    const taxPercent=Number(o.tax)||0;
    if(taxPercent<0||taxPercent>100)throw new Error("Tax percent must be 0-100");
    const tax=subtotal*BigInt(Math.round(taxPercent*100))/10000n;
    const title=TOOL==="quote_generator"?"Quote":"Receipt";
    await textPdf(title,[["From",o.from||""],[TOOL==="quote_generator"?"To":"Received from",o.to||""],["Items",rows.join("\n")],
      ["Totals","Subtotal "+centsText(subtotal)+"\nTax "+taxPercent+"% "+centsText(tax)+"\nTotal "+centsText(subtotal+tax)],
      ["Notes",o.notes||""]],title.toLowerCase()+".pdf");
    return title+" PDF created locally with exact decimal totals.";
  }
  if(TOOL==="contract_generator"){
    if(!o.partyA||!o.partyB||!o.terms)throw new Error("Party A, Party B and terms are required");
    const clauses=String(o.terms).split(/\n/).filter(x=>x.trim()).map((x,i)=>(i+1)+". "+x.trim()).join("\n");
    await textPdf("Simple Agreement",[["Parties",o.partyA+" and "+o.partyB],["Date",o.date||new Date().toISOString().slice(0,10)],
      ["Terms",clauses],["Signatures",o.partyA+": ______________________\n\n"+o.partyB+": ______________________"],
      ["Note","Template only, not legal advice. Have a lawyer review before relying on it."]],"agreement.pdf");
    return "Agreement PDF created locally. Template only, not legal advice.";
  }
  throw new Error("Unsupported daily tool");
}
let screenState=null,promptTimer=null;
async function runCapture(o){
  if(TOOL==="text_to_speech"){
    if(!o.text)throw new Error("Enter text first");
    speechSynthesis.cancel();
    const utterance=new SpeechSynthesisUtterance(o.text.slice(0,10000));
    utterance.rate=Math.min(2,Math.max(0.5,Number(o.rate)||1));
    speechSynthesis.speak(utterance);
    return "Reading aloud with your browser voice. Audio download is not claimed because browsers do not expose it reliably.";
  }
  if(TOOL==="teleprompter"){
    const box=$("#prompt"),text=$("#promptText");
    text.textContent=o.text||"";
    text.style.fontSize=(Number(o.size)||48)+"px";
    text.style.transform=o.mirror==="yes"?"scaleX(-1)":"none";
    box.hidden=false;box.scrollTop=0;
    const speed=Math.min(10,Math.max(1,Number(o.speed)||4));
    clearInterval(promptTimer);
    promptTimer=setInterval(()=>{box.scrollTop+=speed*0.6;
      if(box.scrollTop+box.clientHeight>=box.scrollHeight)clearInterval(promptTimer)},50);
    box.onclick=()=>{box.hidden=true;clearInterval(promptTimer)};
    return "Teleprompter running. Tap it or Stop to close.";
  }
  if(TOOL==="screen_recorder"){
    if(!navigator.mediaDevices||!navigator.mediaDevices.getDisplayMedia)
      throw new Error("Screen recording is not supported in this browser");
    const display=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
    let mic=null;
    if($("#mic")&&$("#mic").checked)mic=await navigator.mediaDevices.getUserMedia({audio:true});
    const tracks=[...display.getTracks(),...(mic?mic.getTracks():[])];
    const stream=new MediaStream(tracks);
    const mime=["video/webm;codecs=vp9,opus","video/webm"].find(m=>MediaRecorder.isTypeSupported(m));
    const recorder=new MediaRecorder(stream,{mimeType:mime});
    const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    recorder.onstop=()=>{
      tracks.forEach(t=>t.stop());
      const blob=new Blob(chunks,{type:"video/webm"});
      download(blob,"screen-recording.webm");
      const preview=$("#preview");preview.src=URL.createObjectURL(blob);preview.style.display="block";
      setStatus("Recording ready. Nothing uploaded.");
      $("#stopScreen").disabled=true;
    };
    display.getVideoTracks()[0].addEventListener("ended",()=>{if(recorder.state!=="inactive")recorder.stop()});
    recorder.start(250);screenState=recorder;
    $("#stopScreen").disabled=false;
    return "Recording locally. Stop when finished.";
  }
  throw new Error("Unsupported capture tool");
}
function storedConfig(o){
  if(TOOL==="short_link")return {url:o.url,title:""};
  if(TOOL==="bio_page")return {name:o.name,headline:o.headline,links:String(o.links||"").split(/\n/).filter(x=>x.trim()).map(line=>{
    const [label,...rest]=line.split("|");return {label:label.trim(),url:rest.join("|").trim()}})};
  if(TOOL==="poll_maker")return {question:o.question,options:String(o.options||"").split(/\n/).map(x=>x.trim()).filter(Boolean)};
  if(TOOL==="form_builder")return {title:o.title,fields:String(o.fields||"").split(/\n/).filter(x=>x.trim()).map(line=>{
    const [label,type,required]=line.split("|").map(x=>x.trim());
    return {label,type:type||"text",required:/required|yes|true/i.test(required||"")}})};
  if(TOOL==="booking_page")return {title:o.title,description:o.description,slots:String(o.slots||"").split(/\n/).map(x=>x.trim()).filter(Boolean)};
  return {};
}
async function apiJson(path,body){
  const response=await fetch(path,{method:"POST",headers:{"content-type":"application/json","x-ownerz-csrf":"1"},
    body:JSON.stringify(body)});
  const data=await response.json().catch(()=>({}));
  if(response.status===401)throw new Error("Connect and verify your wallet on the home page first, then come back.");
  if(!response.ok)throw new Error(data.detail||data.error||("Request failed ("+response.status+")"));
  return data;
}
async function runStored(o){
  const payload={kind:TOOL,config:storedConfig(o),slug:o.slug||undefined,days:Number(o.days)||30};
  const quoted=await apiJson("/api/everyday-objects",{...payload,quote_only:true});
  const credits=quoted.quote.credits;
  if(!confirm("Create for "+credits+" credits ("+payload.days+" days)?"))return "Cancelled before charge.";
  const created=await apiJson("/api/everyday-objects",payload);
  show(created);
  const a=document.createElement("a");a.href=created.url;a.textContent=created.url;a.className="btn";dlEl.appendChild(a);
  return "Created. Expires "+new Date(created.expires_at*1000).toLocaleString()+". Manage it in Expiry Center.";
}
async function runHosted(o){
  const numeric=["amount","limit","blocks"];
  const input={};
  for(const [key,value] of Object.entries(o))input[key]=numeric.includes(key)?Number(value):value;
  const data=await apiJson("/api/run",{tool_id:TOOL,input});
  const result=data.result||data.output||data;
  show(result);
  if(result&&result.csv)download(new Blob([result.csv],{type:"text/csv"}),TOOL+".csv");
  return "Done. Hosted result shown above.";
}
async function main(){
  const o=opts();dlEl.innerHTML="";show("");
  setStatus("Working...");
  let message;
  if(["pdf_merge","pdf_split","pdf_compress","pdf_rotate_pages","pdf_organize_pages","pdf_to_images","pdf_sign_fill","pdf_password_protect","pdf_to_word"].includes(TOOL))message=await runPdf(o);
  else if(TOOL==="images_to_pdf")message=await runImagesToPdf(o);
  else if(TOOL==="office_to_pdf")message=await runOffice(o);
  else if(TOOL==="heic_to_jpg")message=await runHeic(o);
  else if(TOOL==="video_to_gif")message=await runVideoGif(o);
  else if(["image_batch_convert","image_compress_target","image_social_crop","favicon_generator","svg_optimize"].includes(TOOL))message=await runImageTools(o);
  else if(["audio_silence_remover","audio_noise_remover","audio_join","ringtone_maker"].includes(TOOL))message=await runAudioTools(o);
  else if(TOOL==="captions_editor")message=await runCaptionsEditor(o);
  else if(["video_merge","video_rotate_crop","video_vertical_resize","captions_burn"].includes(TOOL))message=await runVideoTools(o);
  else if(["password_generator","passphrase_generator","zip_create_extract","file_checksum","file_compare","cv_builder","quote_generator","receipt_generator","contract_generator"].includes(TOOL))message=await runDaily(o);
  else if(["text_to_speech","screen_recorder","teleprompter"].includes(TOOL))message=await runCapture(o);
  else if(["short_link","bio_page","poll_maker","form_builder","booking_page"].includes(TOOL))message=await runStored(o);
  else message=await runHosted(o);
  setStatus(message);
  try{
    const recent=JSON.parse(localStorage.getItem("ownerz-everyday-recent")||"[]");
    recent.unshift({tool:TOOL,at:Date.now()});
    localStorage.setItem("ownerz-everyday-recent",JSON.stringify(recent.slice(0,20)));
  }catch(e){}
}
const runBtn=$("#run");
if(runBtn)runBtn.onclick=async()=>{runBtn.disabled=true;try{await main()}catch(e){setStatus(e.message||String(e))}finally{runBtn.disabled=false}};
const fileInput=$("#files");
if(fileInput)fileInput.onchange=async()=>{
  const info=$("#fileInfo");if(!info)return;
  const parts=[];
  for(const file of files())parts.push(file.name+" · "+file.size+" bytes · real type "+await detect(file));
  info.textContent=parts.join(" | ")||"Real file type is checked from bytes, not the name.";
};
const stopSpeech=$("#stopSpeech");if(stopSpeech)stopSpeech.onclick=()=>speechSynthesis.cancel();
const stopScreen=$("#stopScreen");if(stopScreen)stopScreen.onclick=()=>{if(screenState&&screenState.state!=="inactive")screenState.stop()};
const stopPrompt=$("#stopPrompt");if(stopPrompt)stopPrompt.onclick=()=>{clearInterval(promptTimer);$("#prompt").hidden=true};
const sigCanvas=$("#sigCanvas");
if(sigCanvas){
  const ctx=sigCanvas.getContext("2d");ctx.lineWidth=3;ctx.lineCap="round";ctx.strokeStyle="#10204a";
  let drawing=false;
  const pos=e=>{const r=sigCanvas.getBoundingClientRect();return [(e.clientX-r.left)*sigCanvas.width/r.width,(e.clientY-r.top)*sigCanvas.height/r.height]};
  sigCanvas.addEventListener("pointerdown",e=>{drawing=true;const [x,y]=pos(e);ctx.beginPath();ctx.moveTo(x,y);sigCanvas.setPointerCapture(e.pointerId)});
  sigCanvas.addEventListener("pointermove",e=>{if(!drawing)return;const [x,y]=pos(e);ctx.lineTo(x,y);ctx.stroke();sigCanvas.dataset.drawn="1"});
  sigCanvas.addEventListener("pointerup",()=>drawing=false);
  const clear=$("#sigClear");if(clear)clear.onclick=()=>{ctx.clearRect(0,0,sigCanvas.width,sigCanvas.height);delete sigCanvas.dataset.drawn};
}

