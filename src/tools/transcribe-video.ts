import { toBase64 } from "../crypto";
import { validatePreviewUrl } from "../responsive";
import { LIMITS, mediaFormat, validatedMedia } from "../tokenomics";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";

// Speech-to-text via Workers AI Whisper (same provider as the Worker),
// declared as processor. Accepts an uploaded audio/video file or a direct
// media URL fetched server-side with the shared SSRF guard, redirect
// revalidation, and a hard byte cap. Page URLs (YouTube watch pages and
// similar) are not media files and fail with a clear error; uploading the
// file is the supported path there. Price is per billed minute (see
// validatedMedia); provider cost is about USD 0.0005 per audio minute.
async function fetchMedia(rawUrl: string): Promise<Uint8Array> {
  const validated = validatePreviewUrl(rawUrl);
  if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
  let current = validated.url;
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || hop === 3) throw new OwnerzError("provider_failed", "Media URL redirected too many times; credits refunded", 502);
      const next = validatePreviewUrl(new URL(location, current).toString());
      if (!next.ok) throw new OwnerzError("invalid_input", next.error);
      current = next.url;
      continue;
    }
    if (!response.ok || !response.body) {
      throw new OwnerzError("provider_failed", `Media URL returned HTTP ${response.status}; credits refunded`, 502);
    }
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type && !/^(audio|video)\//.test(type) && !type.includes("octet-stream")) {
      throw new OwnerzError("invalid_input", "URL does not point to a direct audio/video file. Upload the media file instead; page links cannot be transcribed.");
    }
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > LIMITS.transcribeBytes) throw new OwnerzError("input_too_large", "Media exceeds 10,000,000 bytes", 413);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > LIMITS.transcribeBytes) {
        await reader.cancel().catch(() => undefined);
        throw new OwnerzError("input_too_large", "Media exceeds 10,000,000 bytes", 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    if (!mediaFormat(bytes)) {
      throw new OwnerzError("invalid_input", "URL content is not MP3, WAV, OGG, FLAC, WebM, MP4, M4A, or MOV media. Upload the file instead.");
    }
    return bytes;
  }
  throw new OwnerzError("provider_failed", "Media URL could not be fetched; credits refunded", 502);
}

interface WhisperSegment { start?: number; end?: number; text?: string }

export const transcribeVideoTool: ToolModule = {
  manifest: {
    id: "transcribe_video", family: "media", title: "Transcribe video / audio",
    description: "Transcribe speech from an uploaded audio/video file or a direct media URL with Workers AI Whisper. Media is processed in plaintext by Cloudflare; this is not end-to-end encrypted. Page links (for example YouTube watch pages) are not media files; upload the file instead.",
    taskKeywords: ["transcribe", "transcription", "video", "audio", "speech", "whisper", "subtitles", "captions", "text"],
    baseCredits: 5, variableUnit: "extra started minute over 1", variableCredits: 2,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-workers-ai",
    input: {
      media_base64: "Base64 MP3/WAV/OGG/FLAC/WebM/MP4/M4A/MOV, maximum 10 MB (exactly one of media_base64 or url)",
      url: "Direct https media file URL, maximum 10 MB, fetched by Ownerz",
      duration_seconds: "Optional declared duration, 0-600; billed minutes floor by file size",
      language: "Optional ISO language code, for example en or es",
    },
    output: { text: "Transcript text", segments: "Timestamped segments (capped)", language: "Detected language" },
  },
  async run(input, env) {
    if (!env?.AI || env.TRANSCRIBE_ENABLED !== "true") {
      throw new OwnerzError("provider_not_enabled", "transcribe_video is gated: the Workers AI provider is not enabled yet. No credits were charged.", 503);
    }
    const media = validatedMedia(input);
    const bytes = media.bytes ?? await fetchMedia(media.url!);
    const model = env.TRANSCRIBE_MODEL || "@cf/openai/whisper-large-v3-turbo";
    const language = String(input.language ?? "").trim();
    const result = await env.AI.run(model, {
      audio: toBase64(bytes),
      task: "transcribe",
      ...(language ? { language } : {}),
      vad_filter: true,
    }) as {
      text?: string; vtt?: string;
      segments?: WhisperSegment[];
      transcription_info?: { language?: string; duration?: number };
    };
    const text = String(result.text ?? "").trim();
    if (!text) throw new OwnerzError("provider_failed", "Workers AI returned no transcript; credits refunded", 502);
    const segments = (Array.isArray(result.segments) ? result.segments : [])
      .slice(0, 500)
      .map((s) => ({
        start: Math.max(0, Number(s.start ?? 0)),
        end: Math.max(0, Number(s.end ?? 0)),
        text: String(s.text ?? "").trim().slice(0, 2_000),
      }))
      .filter((s) => s.text);
    return {
      text: text.slice(0, 200_000),
      segments,
      ...(result.vtt ? { vtt: String(result.vtt).slice(0, 200_000) } : {}),
      language: result.transcription_info?.language ?? (language || null),
      duration_seconds: result.transcription_info?.duration ?? (media.durationSeconds || null),
      billed_minutes: media.billedMinutes,
      model,
    };
  },
};
