import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { executeCleanMetadata } from "../src/tools/clean-metadata";

type Result = {
  format: string;
  file_base64: string;
  image_base64?: string;
  mime_type: string;
  extension: string;
  removed: Record<string, number>;
  original_bytes: number;
  cleaned_bytes: number;
};

const run = async (bytes: Uint8Array, filename?: string): Promise<Result> =>
  (await executeCleanMetadata({
    file_base64: Buffer.from(bytes).toString("base64"),
    ...(filename ? { filename } : {}),
  })) as Result;
const cleaned = (result: Result) => Buffer.from(result.file_base64, "base64");
const enc = (text: string) => [...new TextEncoder().encode(text)];

function box(type: string, body: number[]): number[] {
  const size = body.length + 8;
  return [(size >> 24) & 0xff, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff, ...enc(type), ...body];
}

describe("clean_metadata media formats", () => {
  it("strips MP4 meta/udta in place and zeroes mvhd times, preserving offsets", async () => {
    const mvhd = box("mvhd", [0, 0, 0, 0, 0x12, 0x34, 0x56, 0x78, 0x12, 0x34, 0x56, 0x78, ...new Array(80).fill(0)]);
    const moov = box("moov", [
      ...mvhd,
      ...box("udta", enc("GPS-SECRET-LOCATION")),
      ...box("meta", [0, 0, 0, 0, ...box("ilst", enc("Secret Author"))]),
    ]);
    const mp4 = new Uint8Array([
      ...box("ftyp", [...enc("isom"), 0, 0, 2, 0, ...enc("isomiso2")]),
      ...box("mdat", [1, 2, 3, 4, 5]),
      ...moov,
    ]);
    const result = await run(mp4, "clip.mp4");
    const out = cleaned(result);
    expect(result.format).toBe("mp4");
    expect(result.mime_type).toBe("video/mp4");
    expect(result.removed).toMatchObject({ udta: 1, meta: 1, mvhd_times: 1 });
    expect(out.length).toBe(mp4.length); // offsets never move
    expect(out.includes("GPS-SECRET")).toBe(false);
    expect(out.includes("Secret Author")).toBe(false);
    expect(out.includes("free")).toBe(true);
    expect(out.includes("mdat")).toBe(true);
  });

  it("labels MOV by brand and M4A by filename", async () => {
    const mov = new Uint8Array([
      ...box("ftyp", [...enc("qt  "), 0, 0, 2, 0, ...enc("qt  ")]),
      ...box("moov", box("udta", enc("secret"))),
    ]);
    expect((await run(mov)).format).toBe("mov");
    expect((await run(mov, "voice.m4a")).format).toBe("m4a");
  });

  it("voids WebM Tags and Info title/date/app at the same length", async () => {
    const element = (id: number[], body: number[]): number[] => [
      ...id, 0x80 | body.length, ...body,
    ];
    const info = element([0x15, 0x49, 0xa9, 0x66], [
      ...element([0x7b, 0xa9], enc("Secret Title")),
      ...element([0x4d, 0x80], enc("SecretMuxer")),
      ...element([0x44, 0x89], [0x40, 0x00]), // Duration kept
    ]);
    const tags = element([0x12, 0x54, 0xc3, 0x67], enc("GPS-SECRET-TAG"));
    const segmentBody = [...info, ...tags];
    const webm = new Uint8Array([
      0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01, // EBML header
      0x18, 0x53, 0x80, 0x67, 0x80 | segmentBody.length, ...segmentBody,
    ]);
    const result = await run(webm);
    const out = cleaned(result);
    expect(result.format).toBe("webm");
    expect(result.removed).toMatchObject({ title: 1, muxing_app: 1, tags: 1 });
    expect(out.length).toBe(webm.length);
    expect(out.includes("Secret Title")).toBe(false);
    expect(out.includes("GPS-SECRET")).toBe(false);
    expect(out.includes(Buffer.from([0x44, 0x89]))).toBe(true);
  });

  it("strips MP3 ID3v2 and ID3v1, keeps frames", async () => {
    const id3Body = enc("TIT2Secret Song");
    const mp3 = new Uint8Array([
      ...enc("ID3"), 3, 0, 0, 0, 0, 0, id3Body.length, ...id3Body,
      0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4,
      ...enc("TAG"), ...new Array(125).fill(0x20),
    ]);
    const result = await run(mp3);
    const out = cleaned(result);
    expect(result.format).toBe("mp3");
    expect(result.removed).toMatchObject({ id3v2: 1, id3v1: 1 });
    expect(out.includes("Secret Song")).toBe(false);
    expect([...out.subarray(0, 2)]).toEqual([0xff, 0xfb]);
  });

  it("drops WAV LIST/bext chunks, keeps fmt and data", async () => {
    const chunk = (type: string, body: number[]): number[] => [
      ...enc(type), body.length & 0xff, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : []),
    ];
    const body = [
      ...chunk("fmt ", new Array(16).fill(0)),
      ...chunk("LIST", enc("INFOINAMSecret Title")),
      ...chunk("bext", enc("Secret Broadcast")),
      ...chunk("data", [9, 8, 7, 6]),
    ];
    const wav = new Uint8Array([
      ...enc("RIFF"), (body.length + 4) & 0xff, 0, 0, 0, ...enc("WAVE"), ...body,
    ]);
    const result = await run(wav);
    const out = cleaned(result);
    expect(result.format).toBe("wav");
    expect(result.removed).toMatchObject({ LIST: 1, bext: 1 });
    expect(out.includes("Secret")).toBe(false);
    expect(out.includes("data")).toBe(true);
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
  });

  it("drops FLAC comment and picture blocks, keeps STREAMINFO and audio", async () => {
    const block = (type: number, body: number[], last: boolean): number[] => [
      (last ? 0x80 : 0) | type, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff, ...body,
    ];
    const flac = new Uint8Array([
      ...enc("fLaC"),
      ...block(0, new Array(34).fill(0), false),
      ...block(4, enc("vendorTITLE=Secret Song"), false),
      ...block(6, enc("cover-art-bytes"), true),
      0xff, 0xf8, 1, 2, 3,
    ]);
    const result = await run(flac);
    const out = cleaned(result);
    expect(result.format).toBe("flac");
    expect(result.removed).toMatchObject({ vorbis_comment: 1, picture: 1 });
    expect(out.includes("Secret Song")).toBe(false);
    expect(out[4] & 0x80).toBe(0x80); // STREAMINFO now last
    expect(out[out.length - 1]).toBe(3);
  });

  it("zeroes OGG Vorbis comment strings and fixes the page CRC", async () => {
    const comment = [
      0x03, ...enc("vorbis"),
      6, 0, 0, 0, ...enc("vendor"),
      1, 0, 0, 0,
      18, 0, 0, 0, ...enc("TITLE=Secret Song!"),
      1,
    ];
    const header = new Array(27).fill(0);
    header.splice(0, 4, ...enc("OggS"));
    header[26] = 1;
    const ogg = new Uint8Array([...header, comment.length, ...comment]);
    const result = await run(ogg);
    const out = cleaned(result);
    expect(result.format).toBe("ogg");
    expect(result.removed.vorbis_comment).toBeGreaterThan(0);
    expect(out.includes("Secret Song")).toBe(false);
    expect(out.includes("vendor")).toBe(false);
    expect(out.length).toBe(ogg.length);
  });

  it("clears PDF info and XMP, preserves pages", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 200]);
    pdf.setTitle("Secret Title");
    pdf.setAuthor("Jane Doe");
    pdf.setCreator("Secret App");
    const bytes = await pdf.save();
    const result = await run(bytes);
    const out = cleaned(result);
    expect(result.format).toBe("pdf");
    expect(result.removed).toMatchObject({ title: 1, author: 1, creator: 1 });
    expect(out.includes("Secret Title")).toBe(false);
    expect(out.includes("Jane Doe")).toBe(false);
    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(1);
    expect(reloaded.getTitle() ?? "").toBe("");
  });

  it("strips WebP EXIF/XMP chunks and GIF comments, keeps animation loop", async () => {
    const riffChunk = (type: string, body: number[]): number[] => [
      ...enc(type), body.length & 0xff, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : []),
    ];
    const webpBody = [
      ...riffChunk("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      ...riffChunk("EXIF", enc("GPS-SECRET")),
      ...riffChunk("XMP ", enc("<xmp>Secret</xmp>")),
      ...riffChunk("VP8 ", [1, 2, 3, 4]),
    ];
    const webp = new Uint8Array([
      ...enc("RIFF"), (webpBody.length + 4) & 0xff, 0, 0, 0, ...enc("WEBP"), ...webpBody,
    ]);
    const webpResult = await run(webp);
    const webpOut = cleaned(webpResult);
    expect(webpResult.format).toBe("webp");
    expect(webpResult.image_base64).toBe(webpResult.file_base64);
    expect(webpOut.includes("GPS-SECRET")).toBe(false);
    expect(webpOut.includes("Secret")).toBe(false);
    expect(webpOut[20] & 0x0c).toBe(0); // VP8X flags cleared

    const subBlocks = (body: number[]): number[] => [body.length, ...body, 0];
    const gif = new Uint8Array([
      ...enc("GIF89a"), 1, 0, 1, 0, 0, 0, 0,
      0x21, 0xff, ...subBlocks([...enc("NETSCAPE2.0"), 3, 1, 0, 0]),
      0x21, 0xfe, ...subBlocks(enc("secret comment")),
      0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, ...subBlocks([0x44, 0x01]),
      0x3b,
    ]);
    const gifResult = await run(gif);
    const gifOut = cleaned(gifResult);
    expect(gifResult.format).toBe("gif");
    expect(gifResult.removed).toMatchObject({ comment: 1 });
    expect(gifOut.includes("secret comment")).toBe(false);
    expect(gifOut.includes("NETSCAPE")).toBe(true);
  });

  it("rejects unsupported, malformed, and oversize files without echoing content", async () => {
    await expect(run(new Uint8Array(enc("MZ executable secret")))).rejects.toMatchObject({
      code: "invalid_input",
    });
    const truncatedMp4 = new Uint8Array([...box("ftyp", enc("isom")), 0, 0, 0, 100, ...enc("moov")]);
    await expect(run(truncatedMp4)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      executeCleanMetadata({ file_base64: "A".repeat(14_000_000) }),
    ).rejects.toMatchObject({ code: "input_too_large" });
    await expect(
      executeCleanMetadata({ file_base64: "AAAA", text: "both" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });
});
