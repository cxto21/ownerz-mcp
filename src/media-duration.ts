// Structural media-duration parsing for transcribe_video pricing.
//
// The provider (Workers AI Whisper) bills per audio minute, so Ownerz must
// know the real duration before reserving credits or calling the provider.
// Declared duration and file size are both attacker-controlled and a
// compressed long recording is small, so neither is a pricing signal.
// This module reads duration from the container structure itself (frame
// counts, sample counts, granule positions, movie/track headers) and
// takes the maximum of every signal present, so a header that understates
// duration cannot undercut a structural signal that states it plainly.
//
// Every parser is bounded (input is already capped at 10 MB) and returns
// null when duration cannot be proven. Callers fail closed on null:
// media whose duration cannot be verified is rejected before any charge
// or provider call, never transcribed on a guess.

export type MediaFormat = "mp3" | "wav" | "ogg" | "flac" | "webm" | "mp4";

/** Hard input cap, matching the transcribe_video 10 MB limit. */
export const MEDIA_DURATION_MAX_BYTES = 10_000_000;
/** Durations past a day are not provable media for this surface. */
export const MEDIA_DURATION_MAX_SECONDS = 86_400;

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32le = (b: Uint8Array, o: number) =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u64be = (b: Uint8Array, o: number) => u32be(b, o) * 2 ** 32 + u32be(b, o + 4);
const u64le = (b: Uint8Array, o: number) => u32le(b, o) + u32le(b, o + 4) * 2 ** 32;

function sane(seconds: number): number | null {
  return Number.isFinite(seconds) && seconds > 0 && seconds <= MEDIA_DURATION_MAX_SECONDS
    ? seconds
    : null;
}

// --- WAV (RIFF/RF64): data bytes / byte rate, cross-checked with fact. ---
function wavDuration(b: Uint8Array): number | null {
  if (b.length < 44 || ascii(b, 8, 4) !== "WAVE") return null;
  let byteRate = 0, sampleRate = 0, dataBytes = 0, factSamples = 0;
  let offset = 12;
  for (let chunks = 0; chunks < 256 && offset + 8 <= b.length; chunks++) {
    const id = ascii(b, offset, 4);
    let size = u32le(b, offset + 4);
    const dataStart = offset + 8;
    if (id === "ds64" && size >= 28 && dataStart + 28 <= b.length) {
      // RF64: real data size lives in ds64 (riffSize64, dataSize64, ...).
      dataBytes = Math.max(dataBytes, u64le(b, dataStart + 8));
    } else if (id === "fmt " && size >= 16 && dataStart + 16 <= b.length) {
      sampleRate = u32le(b, dataStart + 4);
      byteRate = u32le(b, dataStart + 8);
      // A lying byteRate must not shrink duration: PCM byte rate is
      // sampleRate * channels * bits/8, so trust the smaller figure.
      const channels = u16le(b, dataStart + 2);
      const bits = u16le(b, dataStart + 14);
      const expected = (sampleRate * channels * bits) / 8;
      if (expected > 0) byteRate = byteRate > 0 ? Math.min(byteRate, expected) : expected;
    } else if (id === "fact" && size >= 4 && dataStart + 4 <= b.length) {
      factSamples = u32le(b, dataStart);
    } else if (id === "data") {
      // Streaming writers leave 0xFFFFFFFF; the bytes present are the truth.
      const present = b.length - dataStart;
      dataBytes = Math.max(dataBytes, size === 0xffffffff ? present : Math.min(size, present));
      break; // audio data is last for duration purposes
    }
    if (size === 0xffffffff) break;
    offset = dataStart + size + (size % 2);
  }
  const signals: number[] = [];
  if (byteRate > 0 && dataBytes > 0) signals.push(dataBytes / byteRate);
  if (sampleRate > 0 && factSamples > 0) signals.push(factSamples / sampleRate);
  return signals.length ? sane(Math.max(...signals)) : null;
}

// --- FLAC: STREAMINFO total samples / sample rate. ---
function flacDuration(b: Uint8Array): number | null {
  if (b.length < 42 || ascii(b, 0, 4) !== "fLaC") return null;
  // First metadata block must be STREAMINFO (type 0, 34 bytes).
  if ((b[4] & 0x7f) !== 0) return null;
  const info = 8; // STREAMINFO payload start
  const sampleRate = (b[info + 10] << 12) | (b[info + 11] << 4) | (b[info + 12] >> 4);
  // 36-bit total samples: low nibble of byte 13, then bytes 14..17.
  const totalSamples = (b[info + 13] & 0x0f) * 2 ** 32 + u32be(b, info + 14);
  if (!sampleRate || !totalSamples) return null; // 0 = unknown per spec
  return sane(totalSamples / sampleRate);
}

// --- OGG (Vorbis/Opus): last granule position / sample rate. ---
function oggDuration(b: Uint8Array): number | null {
  let offset = 0, maxGranule = -1, sampleRate = 0, preskip = 0, pages = 0;
  let firstPacket: Uint8Array | null = null;
  while (offset + 27 <= b.length && pages < 200_000) {
    if (ascii(b, offset, 4) !== "OggS") return null;
    const granule = u64le(b, offset + 6);
    // Granule -1 (0xFFFF...F) marks a page with no completed packet.
    if (granule < 2 ** 63) maxGranule = Math.max(maxGranule, granule);
    const segmentCount = b[offset + 26];
    const headerBytes = 27 + segmentCount;
    if (offset + headerBytes > b.length) return null;
    let pageBytes = 0;
    for (let i = 0; i < segmentCount; i++) pageBytes += b[offset + 27 + i];
    if (pages === 0) {
      // First packet identifies the codec and its sample rate.
      const packetBytes = Math.min(pageBytes, 64);
      firstPacket = b.subarray(offset + headerBytes, offset + headerBytes + packetBytes);
    }
    offset += headerBytes + pageBytes;
    pages++;
  }
  if (!firstPacket || maxGranule <= 0) return null;
  if (firstPacket.length >= 16 && firstPacket[0] === 0x01 && ascii(firstPacket, 1, 6) === "vorbis") {
    sampleRate = u32le(firstPacket, 12);
  } else if (firstPacket.length >= 12 && ascii(firstPacket, 0, 8) === "OpusHead") {
    sampleRate = 48_000; // Opus granules are always 48 kHz
    preskip = u16le(firstPacket, 10);
  } else {
    return null; // e.g. FLAC-in-Ogg: not proven here, fail closed
  }
  if (!sampleRate) return null;
  return sane((maxGranule - preskip) / sampleRate);
}

// --- MP3: sum of MPEG audio frame durations (exact for CBR and VBR). ---
const MP3_BITRATES: Record<string, number[]> = {
  // kbps by bitrate index 1..14
  v1l1: [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  v1l2: [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  v1l3: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2l1: [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  v2l23: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_SAMPLE_RATES: Record<number, number[]> = {
  3: [44_100, 48_000, 32_000], // MPEG-1
  2: [22_050, 24_000, 16_000], // MPEG-2
  0: [11_025, 12_000, 8_000], // MPEG-2.5
};

interface Mp3Frame { length: number; seconds: number }
function mp3FrameAt(b: Uint8Array, o: number): Mp3Frame | null {
  if (o + 4 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[o + 1] >> 3) & 0x03; // 3=V1, 2=V2, 0=V2.5, 1=reserved
  const layer = (b[o + 1] >> 1) & 0x03; // 3=I, 2=II, 1=III, 0=reserved
  const bitrateIndex = (b[o + 2] >> 4) & 0x0f;
  const rateIndex = (b[o + 2] >> 2) & 0x03;
  const padding = (b[o + 2] >> 1) & 0x01;
  if (version === 1 || layer === 0 || bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const table = version === 3
    ? (layer === 3 ? MP3_BITRATES.v1l1 : layer === 2 ? MP3_BITRATES.v1l2 : MP3_BITRATES.v1l3)
    : (layer === 3 ? MP3_BITRATES.v2l1 : MP3_BITRATES.v2l23);
  const bitrate = table[bitrateIndex - 1] * 1000;
  const sampleRate = MP3_SAMPLE_RATES[version][rateIndex];
  let length: number, samples: number;
  if (layer === 3) { length = Math.floor((12 * bitrate) / sampleRate + padding) * 4; samples = 384; }
  else if (layer === 2) { length = Math.floor((144 * bitrate) / sampleRate) + padding; samples = 1152; }
  else {
    length = Math.floor(((version === 3 ? 144 : 72) * bitrate) / sampleRate) + padding;
    samples = version === 3 ? 1152 : 576;
  }
  if (length < 4 || o + length > b.length) return null;
  return { length, seconds: samples / sampleRate };
}

function mp3Duration(b: Uint8Array): number | null {
  let offset = 0;
  if (b.length >= 10 && ascii(b, 0, 3) === "ID3") {
    const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    offset = 10 + size + (b[5] & 0x10 ? 10 : 0); // optional footer
  }
  let end = b.length;
  if (end >= 128 && ascii(b, end - 128, 3) === "TAG") end -= 128; // ID3v1
  const audioStart = offset;
  let seconds = 0, frames = 0, covered = 0;
  while (offset + 4 <= end && frames < 500_000) {
    const frame = mp3FrameAt(b, offset);
    if (frame && offset + frame.length <= end) {
      seconds += frame.seconds;
      covered += frame.length;
      offset += frame.length;
      frames++;
      continue;
    }
    // Resync: find the next plausible frame start within a bounded window.
    // A large uncovered gap means this is not really an MP3 stream.
    let next = -1;
    const limit = Math.min(end - 4, offset + 4096);
    for (let i = offset + 1; i <= limit; i++) {
      if (b[i] === 0xff && mp3FrameAt(b, i)) { next = i; break; }
    }
    if (next < 0) break;
    offset = next;
  }
  if (!frames) return null;
  // Frames must account for most of the audio region; otherwise the file
  // is mostly something else and its duration is not proven.
  const region = end - audioStart;
  if (region > 0 && covered < region * 0.6) return null;
  return sane(seconds);
}

// --- MP4/MOV/M4A (ISO-BMFF): max of mvhd, mdhd, and stts durations. ---
function mp4Duration(b: Uint8Array): number | null {
  let best = 0;
  let boxes = 0;
  const headerDuration = (start: number, end: number): number => {
    if (start + 4 > end) return 0;
    const version = b[start];
    if (version === 1) {
      if (start + 32 > end) return 0;
      const timescale = u32be(b, start + 20);
      const duration = u64be(b, start + 24);
      return timescale ? duration / timescale : 0;
    }
    if (start + 20 > end) return 0;
    const timescale = u32be(b, start + 12);
    const duration = u32be(b, start + 16);
    return timescale ? duration / timescale : 0;
  };
  const walk = (start: number, end: number, depth: number, trackTimescale: number): void => {
    let offset = start;
    let timescale = trackTimescale;
    while (offset + 8 <= end && boxes < 20_000) {
      boxes++;
      let size = u32be(b, offset);
      const type = ascii(b, offset + 4, 4);
      let header = 8;
      if (size === 1) { size = u64be(b, offset + 8); header = 16; }
      else if (size === 0) size = end - offset; // box extends to parent end
      if (size < header || offset + size > end + 8) return;
      const boxEnd = Math.min(offset + size, end);
      const payload = offset + header;
      if (type === "mvhd" || type === "mdhd") {
        best = Math.max(best, headerDuration(payload, boxEnd));
        if (type === "mdhd") {
          timescale = b[payload] === 1 ? u32be(b, payload + 20) : u32be(b, payload + 12);
        }
      } else if (type === "stts" && timescale > 0 && payload + 8 <= boxEnd) {
        // Decoding-time table: total samples / track timescale. This is
        // structural; a lying mvhd cannot shrink it.
        const entries = Math.min(u32be(b, payload + 4), 100_000);
        let samples = 0;
        for (let i = 0; i < entries; i++) {
          const at = payload + 8 + i * 8;
          if (at + 8 > boxEnd) break;
          samples += u32be(b, at) * u32be(b, at + 4);
        }
        best = Math.max(best, samples / timescale);
      } else if (["moov", "trak", "mdia", "minf", "stbl", "edts", "udta"].includes(type) && depth < 8) {
        walk(payload, boxEnd, depth + 1, type === "trak" ? 0 : timescale);
      }
      offset += size;
    }
  };
  walk(0, b.length, 0, 0);
  return sane(best);
}

// --- WebM (EBML): Info/Duration, cross-checked with cluster timestamps. ---
function ebmlVint(b: Uint8Array, o: number, keepMarker: boolean): { value: number; length: number } | null {
  if (o >= b.length) return null;
  const first = b[o];
  if (!first) return null;
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8 || o + length > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + b[o + i];
  return { value, length };
}

function webmDuration(b: Uint8Array): number | null {
  let scaleNs = 1_000_000; // TimestampScale default
  let declared: number | null = null;
  let maxClusterTs = -1;
  let elements = 0;

  const readUint = (start: number, size: number): number => {
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + b[start + i];
    return value;
  };
  // Walk one EBML level; `visit` returns true to descend into an element.
  const walk = (start: number, end: number, depth: number,
    visit: (id: number, payload: number, size: number) => boolean): void => {
    let offset = start;
    while (offset < end && elements < 100_000) {
      elements++;
      const id = ebmlVint(b, offset, true);
      if (!id) return;
      const sizeField = ebmlVint(b, offset + id.length, false);
      if (!sizeField) return;
      const payload = offset + id.length + sizeField.length;
      const unknownSize = sizeField.value === 2 ** (7 * sizeField.length) - 1;
      const size = unknownSize ? end - payload : sizeField.value;
      if (payload + size > end + 16) return;
      const boxEnd = Math.min(payload + size, end);
      if (visit(id.value, payload, boxEnd - payload) && depth < 6) {
        walk(payload, boxEnd, depth + 1, visit);
      }
      if (unknownSize) return; // consumes the rest of the parent
      offset = payload + size;
    }
  };

  walk(0, b.length, 0, (id, payload, size) => {
    if (id === 0x18538067) return true; // Segment: descend
    if (id === 0x1549a966) { // Info
      walk(payload, payload + size, 1, (childId, childPayload, childSize) => {
        if (childId === 0x2ad7b1 && childSize <= 8) scaleNs = readUint(childPayload, childSize) || scaleNs;
        if (childId === 0x4489 && (childSize === 4 || childSize === 8)) {
          const view = new DataView(b.buffer, b.byteOffset + childPayload, childSize);
          declared = childSize === 4 ? view.getFloat32(0) : view.getFloat64(0);
        }
        return false;
      });
      return false;
    }
    if (id === 0x1f43b675) { // Cluster: first Timestamp child bounds length
      walk(payload, payload + size, 1, (childId, childPayload, childSize) => {
        if (childId === 0xe7 && childSize <= 8) {
          maxClusterTs = Math.max(maxClusterTs, readUint(childPayload, childSize));
        }
        return false;
      });
      return false;
    }
    return false;
  });

  const signals: number[] = [];
  if (declared !== null && Number.isFinite(declared) && declared > 0) {
    signals.push((declared * scaleNs) / 1e9);
  }
  if (maxClusterTs >= 0) {
    // Last cluster start is a lower bound; clusters span seconds, so add
    // a conservative tail rather than understating the final cluster.
    signals.push((maxClusterTs * scaleNs) / 1e9 + 10);
  }
  return signals.length ? sane(Math.max(...signals)) : null;
}

/** Proven duration in seconds from container structure, or null. */
export function mediaDurationSeconds(bytes: Uint8Array, format: MediaFormat): number | null {
  // Defense in depth: callers cap uploads at 10 MB, but the parsers must
  // never scan an unbounded buffer if a future caller forgets.
  if (!(bytes instanceof Uint8Array) || bytes.length > MEDIA_DURATION_MAX_BYTES) return null;
  switch (format) {
    case "wav": return wavDuration(bytes);
    case "flac": return flacDuration(bytes);
    case "ogg": return oggDuration(bytes);
    case "mp3": return mp3Duration(bytes);
    case "mp4": return mp4Duration(bytes);
    case "webm": return webmDuration(bytes);
    default: return null; // unknown format: fail closed, never guess
  }
}
