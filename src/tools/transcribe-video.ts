import { toBase64 } from "../crypto";
import { validatePreviewUrl } from "../responsive";
import { LIMITS, mediaFormat, validatedMedia, validatedMediaBytes } from "../tokenomics";
import { OwnerzError } from "../types";
import type { ToolModule } from "./types";
import { boundedOptionalText, capProviderText, readResponseBytesCapped, withProviderTimeout } from "./shared";

// Speech-to-text via Workers AI Whisper (same provider as the Worker),
// declared as processor. Accepts an uploaded audio/video file or a direct
// media URL fetched server-side with the shared SSRF guard, redirect
// revalidation, and a hard byte cap. Page URLs (YouTube watch pages and
// similar) are not media files and fail with a clear error; uploading the
// file is the supported path there.
//
// Pre-analysis before money moves: duration is proven from the media
// container structure (media-duration.ts) and media over the 10-minute
// hard cap, or with unprovable duration, is rejected before credits are
// reserved and before any provider call. Nobody transcribes hours of
// media for a cent: price is per proven billed minute (5 credits first
// minute + 2 per extra started minute, max 23) against a provider cost
// of about USD 0.00051 per audio minute (46.63 Neurons/min at
// USD 0.011 per 1,000 Neurons, checked 2026-12-21), so every billed
// minute keeps a >97% margin even after the free daily allocation.
export async function fetchTranscribeMedia(rawUrl: string): Promise<Uint8Array> {
  const validated = validatePreviewUrl(rawUrl);
  if (!validated.ok) throw new OwnerzError("invalid_input", validated.error);
  let current = validated.url;
  for (let hop = 0; hop <= 3; hop++) {
    const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get("location");
      if (!location || hop === 3) throw new OwnerzError("provider_failed", "Media URL redirected too many times; credits refunded", 502);
      // A malformed Location header fails closed without echoing it.
      let redirectTarget: string;
      try {
        redirectTarget = new URL(location, current).toString();
      } catch {
        throw new OwnerzError("provider_failed", "Media URL sent an invalid redirect; credits refunded", 502);
      }
      const next = validatePreviewUrl(redirectTarget);
      if (!next.ok) throw new OwnerzError("invalid_input", next.error);
      current = next.url;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new OwnerzError("provider_failed", `Media URL returned HTTP ${response.status}; credits refunded`, 502);
    }
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type && !/^(audio|video)\//.test(type) && !type.includes("octet-stream")) {
      await response.body.cancel().catch(() => undefined);
      throw new OwnerzError("invalid_input", "URL does not point to a direct audio/video file. Upload the media file instead; page links cannot be transcribed.");
    }
    // Streamed cap with Content-Length fast fail; a lying or missing
    // header cannot buffer more than the media cap.
    const bytes = await readResponseBytesCapped(response, LIMITS.transcribeBytes, () =>
      new OwnerzError("input_too_large", "Media exceeds 10,000,000 bytes", 413));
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
    description: "Transcribe speech from an uploaded audio/video file or a direct media URL with Workers AI Whisper. Duration is auto-detected from the file structure before charging; media over 10 minutes is rejected with no charge. Media is processed in plaintext by Cloudflare; this is not end-to-end encrypted. Page links (for example YouTube watch pages) are not media files; upload the file instead.",
    taskKeywords: ["transcribe", "transcription", "video", "audio", "speech", "whisper", "subtitles", "captions", "text"],
    baseCredits: 5, variableUnit: "extra started minute over 1", variableCredits: 2,
    execution: "hosted", availability: "live",
    privacyLevel: "processor", contentAccess: "ephemeral_plaintext",
    retention: "encrypted_until_expiry", transport: "hybrid_tls_where_negotiated",
    provider: "cloudflare-workers-ai",
    input: {
      media_base64: "Base64 MP3/WAV/OGG/FLAC/WebM/MP4/M4A/MOV, maximum 10 MB (exactly one of media_base64 or url)",
      url: "Direct https media file URL, maximum 10 MB, fetched by Ownerz",
      duration_seconds: "Optional; duration is auto-detected from the media structure and billed per started minute (max 600 seconds). A declared value only raises billed minutes, never lowers them",
      language: "Optional ISO language code, for example en or es",
    },
    output: { text: "Transcript text", segments: "Timestamped segments (capped)", language: "Detected language" },
  },
  async run(input, env) {
    if (!env?.AI || env.TRANSCRIBE_ENABLED !== "true") {
      throw new OwnerzError("provider_not_enabled", "transcribe_video is gated: the Workers AI provider is not enabled yet. No credits were charged.", 503);
    }
    const declared = validatedMedia(input);
    // URL media is fetched and pre-analyzed here too (the run path in
    // core.ts already did so before reserving credits and passes bytes;
    // direct tool calls still fail closed before the provider).
    const media = declared.bytes
      ? declared
      : validatedMediaBytes(await fetchTranscribeMedia(declared.url!), declared.durationSeconds);
    const bytes = media.bytes!;
    const model = env.TRANSCRIBE_MODEL || "@cf/openai/whisper-large-v3-turbo";
    // validatedMedia already regex-checked the language; re-derive it
    // bounded so a non-string can never be coerced into the provider call.
    const language = boundedOptionalText(input.language, 35).trim();
    const rawResult = await withProviderTimeout(env.AI.run(model, {
      audio: toBase64(bytes),
      task: "transcribe",
      ...(language ? { language } : {}),
      vad_filter: true,
    }), 180_000, "Workers AI transcription");
    // A null or non-object provider result fails closed instead of
    // crashing on property access.
    if (!rawResult || typeof rawResult !== "object") {
      throw new OwnerzError("provider_failed", "Workers AI returned no transcript; credits refunded", 502);
    }
    const result = rawResult as {
      text?: unknown; vtt?: unknown;
      segments?: WhisperSegment[];
      transcription_info?: { language?: unknown; duration?: unknown };
    };
    const text = capProviderText(result.text, 200_000).trim();
    if (!text) throw new OwnerzError("provider_failed", "Workers AI returned no transcript; credits refunded", 502);
    // Provider numbers are sanitized to finite, in-range values: NaN or
    // Infinity from a faulty provider must not leak into the output.
    const boundedSeconds = (value: unknown): number => {
      const n = Number(value ?? 0);
      return Number.isFinite(n) ? Math.min(3_600, Math.max(0, n)) : 0;
    };
    const segments = (Array.isArray(result.segments) ? result.segments : [])
      .slice(0, 500)
      .map((s) => ({
        start: boundedSeconds(s?.start),
        end: boundedSeconds(s?.end),
        text: capProviderText(s?.text, 2_000).trim(),
      }))
      .filter((s) => s.text);
    const providerDuration = Number(result.transcription_info?.duration);
    const providerLanguage = capProviderText(result.transcription_info?.language, 35);
    return {
      text,
      segments,
      ...(typeof result.vtt === "string" && result.vtt ? { vtt: result.vtt.slice(0, 200_000) } : {}),
      language: providerLanguage || language || null,
      duration_seconds: Number.isFinite(providerDuration) && providerDuration >= 0
        ? Math.min(3_600, providerDuration)
        : media.parsedDurationSeconds,
      detected_duration_seconds: media.parsedDurationSeconds,
      billed_minutes: media.billedMinutes,
      model,
    };
  },
};
