import { describe, expect, it } from "vitest";
import { checkMedia, detectMedia, mediaStorageQuote, sanitizeMediaFilename } from "../src/media-inspect";
import { inspectMediaHeader } from "../src/tools/media-inspect";
import { mediaStudioPage } from "../src/media-studio-page";
import { webCatalog } from "../src/app-catalog";
import { TOOLS } from "../src/tools/registry";
const { readFileSync } = (await import("node:fs" as any)) as any;
const { join } = (await import("node:path" as any)) as any;
declare const process: { cwd(): string };
const mediaClientJs = () => readFileSync(join(process.cwd(), "src", "media-studio-client.js"), "utf8");

const bytes = (...parts: (number[] | string)[]) => {
  const out: number[] = [];
  for (const p of parts) {
    if (typeof p === "string") for (const c of p) out.push(c.charCodeAt(0));
    else out.push(...p);
  }
  return new Uint8Array(out);
};
const pad = (b: Uint8Array, n = 256) => { const o = new Uint8Array(Math.max(n, b.length)); o.set(b); return o; };

const pdf = pad(bytes("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"));
const mp3Frame = [0xff, 0xfb, 0x90, 0x00]; // MPEG1 Layer III 128kbps 44.1kHz
const mp3 = pad(bytes("ID3", [3, 0, 0, 0, 0, 0, 0], mp3Frame));
const png = pad(bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR", [0, 0, 7, 0x80, 0, 0, 4, 0x38, 8, 2, 0, 0, 0]));
const jpeg = pad(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], "JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0],
  [0xff, 0xc0, 0, 17, 8, 4, 0x38, 7, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
const gif = pad(bytes("GIF89a", [0x40, 1, 0xf0, 0]));
const webp = pad(bytes("RIFF", [100, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0, 0, 0, 0,
  0x7f, 7, 0, 0x37, 4, 0])); // 1920x1080 canvas
const wav = pad(bytes("RIFF", [100, 0, 0, 0], "WAVEfmt ", [16, 0, 0, 0, 1, 0, 2, 0,
  0x44, 0xac, 0, 0, 0x10, 0xb1, 2, 0, 4, 0, 16, 0], "data", [0, 0, 10, 0]));
const flac = pad(bytes("fLaC", [0, 0, 0, 34], new Array(10).fill(0),
  [0x0a, 0xc4, 0x42, 0xf0, 0, 0x07, 0x38, 0x00])); // 44100 Hz
const ogg = pad(bytes("OggS", [0, 2], new Array(21).fill(0), "\x01vorbis", [0, 0, 0, 0, 2, 0x44, 0xac, 0, 0]));
const mp4 = pad(bytes([0, 0, 0, 24], "ftypisom", [0, 0, 2, 0], "isomiso2"));
const mov = pad(bytes([0, 0, 0, 20], "ftypqt  ", [0, 0, 2, 0], "qt  "));
const webm = pad(bytes([0x1a, 0x45, 0xdf, 0xa3], new Array(20).fill(0), "webm"));

describe("media type identification from real bytes", () => {
  it.each([
    ["jpeg", jpeg], ["png", png], ["webp", webp], ["gif", gif],
    ["mp4", mp4], ["mov", mov], ["webm", webm],
    ["mp3", mp3], ["wav", wav], ["ogg", ogg], ["flac", flac], ["pdf", pdf],
  ])("detects %s", (format, data) => {
    expect(detectMedia(data).format).toBe(format);
  });

  it("parses dimensions and audio metadata", () => {
    expect(detectMedia(png)).toMatchObject({ width: 1920, height: 1080 });
    expect(detectMedia(jpeg)).toMatchObject({ width: 1920, height: 1080 });
    expect(detectMedia(wav)).toMatchObject({ sample_rate: 44100, channels: 2 });
    expect(detectMedia(mp3)).toMatchObject({ sample_rate: 44100, bitrate_kbps: 128 });
  });

  it("rejects a PDF renamed .mp3", () => {
    expect(() => checkMedia(pdf, { filename: "song.mp3", declaredMime: "audio/mpeg", sizeBytes: 1000 }))
      .toThrow(/really a PDF document, not media/);
  });

  it("rejects an MP3 renamed .pdf", () => {
    expect(() => checkMedia(mp3, { filename: "doc.pdf", declaredMime: "application/pdf", sizeBytes: 1000 }))
      .toThrow(/really MP3 but is named ".pdf"/);
  });

  it("rejects a PDF hiding behind an ID3 tag", () => {
    const disguised = pad(bytes("ID3", [3, 0, 0, 0, 0, 0, 0], "%PDF-1.7"));
    expect(() => detectMedia(disguised)).toThrow(/PDF with an ID3 tag/);
  });

  it("rejects extension and MIME mismatches", () => {
    expect(() => checkMedia(png, { filename: "photo.jpg", sizeBytes: 1000 })).toThrow(/really PNG/);
    expect(() => checkMedia(png, { filename: "photo.png", declaredMime: "image/jpeg", sizeBytes: 1000 }))
      .toThrow(/does not match the real PNG/);
  });

  it("rejects truncated and unknown files", () => {
    expect(() => detectMedia(new Uint8Array([0xff, 0xd8]))).toThrow(/too small or truncated/);
    expect(() => detectMedia(pad(bytes("hello world, plain text here")))).toThrow(/unrecognized/);
    expect(() => detectMedia(pad(bytes([0xff, 0xd8, 0xff, 0xd9])))).toThrow(/no readable frame/);
  });

  it("rejects polyglot signatures", () => {
    const poly = pad(bytes([0x89], "PNG\r\n\x1a\n", [0, 0, 0, 13], "IHDR",
      [0, 0, 0, 16, 0, 0, 0, 16, 8, 2, 0, 0, 0], "%PDF-1.7"));
    expect(() => detectMedia(poly)).toThrow(/polyglot/);
  });

  it("enforces size, pixel, and duration caps", () => {
    expect(() => checkMedia(png, { filename: "a.png", sizeBytes: 11 * 1024 * 1024 })).toThrow(/10 MiB/);
    expect(() => checkMedia(png, { filename: "a.png", sizeBytes: 1000, width: 9000, height: 9000 }))
      .toThrow(/40 MP/);
    expect(() => checkMedia(mp4, { filename: "a.mp4", sizeBytes: 1000, durationSeconds: 301 }))
      .toThrow(/5 minute/);
    expect(() => checkMedia(mp3, { filename: "a.mp3", sizeBytes: 26 * 1024 * 1024 })).toThrow(/25 MiB/);
  });

  it("sanitizes filenames to the real extension", () => {
    expect(sanitizeMediaFilename("../../evil song.mp3", "wav")).toBe("evil-song.wav");
    expect(sanitizeMediaFilename("", "jpeg")).toBe("ownerz-media.jpg");
  });
});

describe("media storage pricing", () => {
  it("matches Paid File Unlock size x retention economics", () => {
    expect(mediaStorageQuote(1024, 7).storage_credits).toBe(2 + 7);
    expect(mediaStorageQuote(3 * 1024 * 1024, 30, "listed").storage_credits).toBe(2 + 90 + 60);
    expect(mediaStorageQuote(6 * 1024 * 1024, 7)).toMatchObject({ saveable: false, storage_credits: null });
    expect(() => mediaStorageQuote(1024, 14)).toThrow(/1, 7, or 30/);
  });

  it("hosted media_inspect verifies header and quotes", () => {
    const header = Buffer.from(mp3).toString("base64");
    const out = inspectMediaHeader({ header_base64: header, filename: "song.mp3",
      declared_mime: "audio/mpeg", size_bytes: 2 * 1024 * 1024, retention_days: 7 });
    expect(out.verdict).toBe("accepted");
    expect(out.detected.format).toBe("mp3");
    expect(out.storage_quote.storage_credits).toBe(2 + 14);
    expect(out.note).toMatch(/agents have no camera/);
    expect(() => inspectMediaHeader({ header_base64: Buffer.from(pdf).toString("base64"),
      filename: "song.mp3", size_bytes: 1000 })).toThrow(/PDF/);
  });
});

describe("Media Studio surface", () => {
  it("catalog has local Media Studio and hosted media_inspect", () => {
    const catalog = webCatalog();
    const studio = catalog.find((t: any) => t.id === "media_studio") as any;
    expect(studio).toMatchObject({ execution: "local", privacyLevel: "local", baseCredits: 0 });
    expect(studio.description).toMatch(/PDF renamed \.mp3 is rejected/);
    const inspect = TOOLS.find((t) => t.id === "media_inspect");
    expect(inspect).toMatchObject({ execution: "hosted", baseCredits: 0 });
    expect(inspect!.description).toMatch(/agents cannot access cameras/);
  });

  it("page is local-first, permission-gated, and honest about codecs", () => {
    const html = mediaStudioPage() + mediaClientJs();
    expect(html).toContain("Media Studio");
    expect(html).toContain("getUserMedia");
    expect(html).toContain("Camera/mic only when you tap");
    expect(html).toContain("no fake MP4");
    expect(html).toContain("no fake MP3");
    expect(html).toContain("size x retention");
    // Network names come only from the shared navbar selector; the
    // network-view purity suite guards visibility per selected network.
  });

  it("uses the full workspace width with compact responsive chrome", () => {
    const html = mediaStudioPage();
    // Wide shell: no 880px centered column wasting the workspace.
    expect(html).toContain('class="wrap wrap-wide"');
    expect(html).toContain(".wrap-wide{max-width:none;width:100%");
    expect(html).toContain(".ms{max-width:none;width:100%");
    // Minimal copy up front; caps/exports behind a details disclosure.
    expect(html).toContain("Local editing. Camera/mic only when you tap.");
    expect(html).toContain('<details class="studio-details"><summary>Limits &amp; exports</summary>');
    expect(html).not.toContain('class="small">Camera and microphone start only when you tap. Nothing uploads');
    // One compact Open media row: fixed 52px height, integrated file
    // status, formats on one line and no extra status row.
    expect(html).toContain(".dz-text{display:flex;align-items:baseline");
    expect(html).toContain("height:52px;min-height:52px;max-height:52px;box-sizing:border-box");
    expect(html).toContain("#chooseMedia{width:auto;flex:none;margin:0;padding:0 15px;height:40px;min-height:40px;box-sizing:border-box");
    expect(html.indexOf('id="mediaFileMeta"')).toBeGreaterThan(html.indexOf('id="mediaDropzone"'));
    expect(html.indexOf('id="mediaFileMeta"')).toBeLessThan(html.indexOf('id="chooseMedia"'));
    expect(html).toContain("-webkit-line-clamp:2");
    expect(html).toContain(".file-meta:empty{display:none}");
    // Capture actions are compact inline buttons, not giant rows.
    expect(html).toContain(".top-actions{display:flex;gap:7px;flex-wrap:nowrap;justify-content:flex-end;flex:none;align-self:flex-end}");
    expect(html).toContain(".top-actions button{width:auto;flex:none");
    // Breakpoints: three columns only when they fit, preview wins below.
    expect(html).toContain("@media(max-width:1279px)");
    expect(html).toContain('grid-template-areas:"rail rail" "canvas inspector"');
    expect(html).toContain("@media(max-width:767px)");
    expect(html).toContain('grid-template-areas:"canvas" "rail" "inspector"');
    // Empty stage is a centered state on the flexible preview surface.
    expect(html).toContain('class="stage-empty"');
    expect(html).not.toContain("min-height:420px");
    // App shell: viewport-height studio, preview flexes, inspector is
    // the only vertical scroll region, My edits lives inside it, and
    // loaded media is contained without crop or stretch.
    expect(html).toContain("@media(min-width:768px)");
    expect(html).toContain("body:has(.ms){display:flex;flex-direction:column;height:100dvh;overflow:hidden}");
    expect(html).toContain(".studio-grid{flex:1 1 auto;min-height:0");
    expect(html).toContain(".stage{flex:1 1 auto;min-height:0}");
    expect(html).toContain(".inspector{min-height:0;overflow-y:auto;overflow-x:hidden");
    expect(html).toContain("body:has(.ms) .ownerz-footer{display:none}");
    expect(html).toContain("padding-bottom:calc(76px + env(safe-area-inset-bottom))");
    expect(html).toContain(".ms .stage>video,.ms .stage>canvas{position:absolute;inset:16px");
    expect(html).toContain("object-fit:contain");
    const inspectorAt = html.indexOf('class="inspector"');
    const myEditsAt = html.indexOf('id="myEdits"');
    const asideEndAt = html.indexOf("</aside>", inspectorAt);
    expect(inspectorAt).toBeGreaterThan(-1);
    expect(myEditsAt).toBeGreaterThan(inspectorAt);
    expect(myEditsAt).toBeLessThan(asideEndAt);
  });

  it("camera cycles reuse one preview surface and retake is one tap", () => {
    const html = mediaStudioPage() + mediaClientJs();
    expect(html).toContain('id="retakeCaptureBtn"');
    expect(html).toContain("Retake photo");
    expect(html).toContain("Record video again");
    expect(html).toContain("Record audio again");
    // Single surface: live replaces captured, old tracks stopped,
    // srcObject cleared, stale enable() results stopped, device or
    // facing switch replaces the stream on the same element.
    expect(html).toContain("function showLivePreview()");
    expect(html).toContain("function clearLivePreview()");
    expect(html).toContain("pv.srcObject=null");
    expect(html).toContain("if(seq!==state.enableSeq){stream.getTracks().forEach");
    expect(html).toContain('["camSel","micSel","facing"]');
    expect(html.match(/id="preview"/g)).toHaveLength(1);
  });

  it("Export photo downloads the file, not just an internal result", () => {
    const js = mediaClientJs();
    // Regression: Export photo used to only setResult() + status text,
    // so clicking it produced no download and looked broken.
    expect(js).toContain("function downloadBlob(blob,name)");
    expect(js).toContain("document.body.appendChild(a);a.click();a.remove();");
    expect(js).toContain("setTimeout(function(){URL.revokeObjectURL(url)},60000)");
    const exportAt = js.indexOf('$("photoExport").onclick');
    const exportBlock = js.slice(exportAt, js.indexOf("/* --- Audio helpers", exportAt));
    expect(exportBlock).toContain("downloadBlob(blob,name)");
    expect(exportBlock).toContain('btn.textContent="Exporting..."');
    expect(exportBlock).toContain('status("Downloaded "+name');
    // Safari may encode a different type than requested (WebP -> PNG);
    // the filename follows the real blob type, never the request.
    expect(exportBlock).toContain("var realFmt=blob.type");
    // Save-unlock agent tasks must not complete as a download.
    expect(exportBlock).toContain('state.editTask.return_mode==="save_unlock"');
    // Download result shares the same DOM-anchor helper.
    expect(js).toContain("downloadBlob(state.result,state.resultName)");
  });

  it("subtitles reuse transcribe_video with quote, confirm, editable cues and burn", () => {
    const html = mediaStudioPage() + mediaClientJs();
    expect(html).toContain('id="subsBtn"');
    expect(html).toContain("Add subtitles");
    expect(html).toContain('id="subsOverlay"');
    expect(html).toContain('id="subsCues"');
    // Existing hosted tool + endpoints, exact quote verified before run.
    expect(html).toContain('"/api/tools/transcribe_video"');
    expect(html).toContain('tool_id:"transcribe_video"');
    expect(html).toContain("Server quote changed");
    expect(html).toContain("function subsCredits(duration){return 5+2*");
    // Privacy warning before anything leaves the device.
    expect(html).toContain("audio leaves your device to the transcription provider");
    expect(html).toContain("Nothing has left this device yet");
    expect(html).toContain("No charge on failure");
    expect(html).toContain("Mainnet credits only");
    // Local extraction, caps, editable cues, SRT/VTT, burn + style.
    expect(html).toContain("mono 16 kHz");
    expect(html).toContain("Subtitles cap is 10 minutes");
    expect(html).toContain("Download SRT");
    expect(html).toContain("Download VTT");
    expect(html).toContain("drawSubsCue");
    expect(html).toContain('id="subsSize"');
    expect(html).toContain('id="subsPos"');
    expect(html).toContain('id="subsBg"');
    expect(html).toContain("Cue timing is approximate");
  });

  it("creative effects are local, honest, and shared by photo/video export", () => {
    const html = mediaStudioPage() + mediaClientJs();
    for (const label of ["Retro TV", "Background blur", "Studio", "Neon Room",
      "Beach", "Forest", "Space", "Office"]) expect(html).toContain(label);
    expect(html).toContain('id="effectMode"');
    expect(html).toContain('id="effectIntensity"');
    expect(html).toContain('id="bgBlur"');
    expect(html).toContain('id="subjectFeather"');
    expect(html).toContain('id="videoFxCanvas"');
    expect(html).toContain("Approximate center-subject mask, not AI segmentation");
    expect(html).toContain("function applyRetroTv");
    expect(html).toContain("function drawScene");
    expect(html).toContain("data-ethumb");
    expect(html).toContain("effect:"+String.fromCharCode(34)+"+f[0]");
    // Same pipeline in photo render, video preview, poster, and export.
    expect(html.match(/applyMediaEffect\(c,state\.effect\.mode/g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).toContain("drawVideoFxFrame");
    expect(html).not.toContain("AI background removal");
  });

  it("individual media tools are local catalog cards on the shared engine", () => {
    const catalog = webCatalog();
    const ids = ["image_filter", "image_crop", "image_resize_compress",
      "image_convert", "image_watermark", "image_blur_region",
      "audio_effects", "audio_trim", "audio_normalize", "audio_convert_wav",
      "video_trim", "video_mute", "video_speed", "video_poster",
      "video_extract_audio", "video_resize_compress"];
    for (const id of ids) {
      const tool = catalog.find((t: any) => t.id === id) as any;
      expect(tool, id).toMatchObject({
        execution: "local", privacyLevel: "local", baseCredits: 0, family: "media",
      });
    }
    // Metadata cleaning already exists as clean_metadata; no duplicate card.
    expect(catalog.find((t: any) => t.id === "image_metadata_strip")).toBeUndefined();
    expect(catalog.find((t: any) => t.id === "clean_metadata")).toBeTruthy();
    const html = mediaStudioPage() + mediaClientJs();
    expect(html).toContain("toolFocus");
    expect(html).toContain("image_filter");
    expect(html).toContain("audio_effects");
    expect(html).toContain("video_resize_compress");
    expect(html).toContain("Watermark text");
    expect(html).toContain("Blur region X %");
    expect(html).toContain("no face detection");
    expect(html).toContain("/?tool=clean_metadata#catalog");
  });
});
