import { randomToken, sha512Hex, timingSafeEqual } from "./crypto";
import { authNetwork, type Network } from "./network";
import { OwnerzError, type AuthContext, type Env } from "./types";

/**
 * Agent-prepared Media Studio edit links.
 *
 * A human asks an agent to prepare an edit; the agent creates one unique
 * bearer link; the human opens it and captures/edits locally in Media
 * Studio. The bearer token travels only in the URL fragment (#t=...),
 * so it is never sent to the server on page load, never logged, and
 * never sent as a Referer. Only its SHA-512 hash is stored. Media
 * plaintext never reaches Ownerz or the agent through this flow:
 * completion reports bounded metadata only (type, size, duration,
 * dimensions, SHA-256, and an unlock id when the human saved one).
 */

export const MEDIA_EDIT_LINK_DEFAULT_TTL_SECONDS = 60 * 60;
export const MEDIA_EDIT_LINK_MAX_TTL_SECONDS = 24 * 60 * 60;
export const MEDIA_EDIT_LINK_MAX_PENDING_PER_ACCOUNT = 10;
export const MEDIA_STUDIO_UNLOCK_DESCRIPTION = "Created in Ownerz Media Studio";

const now = () => Math.floor(Date.now() / 1000);
const ID_RE = /^medit_[A-Za-z0-9_-]{16,64}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const UNLOCK_ID_RE = /^unlock_[A-Za-z0-9_-]{8,96}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

export type MediaKind = "photo" | "video" | "audio";
export type MediaReturnMode = "download" | "save_unlock";

export type MediaEditOperation =
  | "edit" | "filter" | "crop" | "resize_compress" | "convert"
  | "watermark" | "blur_region" | "trim"
  | "normalize" | "mute" | "speed" | "extract_poster" | "extract_audio";
export interface MediaEditPreset {
  operation?: MediaEditOperation;
  quality?: number;
  watermark_text?: string;
  blur_x_percent?: number;
  blur_y_percent?: number;
  blur_width_percent?: number;
  blur_height_percent?: number;
  video_width?: number;
  video_bitrate_kbps?: number;
  effect_intensity?: number;
  background_blur?: number;
  subject_x_percent?: number;
  subject_y_percent?: number;
  subject_width_percent?: number;
  subject_height_percent?: number;
  subject_feather_percent?: number;
  filter?: string;
  trim_start_seconds?: number;
  trim_end_seconds?: number;
  mute?: boolean;
  volume?: number;
  speed?: number;
  export_format?: string;
  retention_days?: number;
  rotate_degrees?: number;
  flip?: boolean;
  resize_width?: number;
  crop_percent?: number;
  gain?: number;
  fade_in_seconds?: number;
  fade_out_seconds?: number;
  reverse?: boolean;
  normalize?: boolean;
}

export interface MediaEditLinkInput {
  media_kind: MediaKind;
  title?: string;
  instructions?: string;
  preset: MediaEditPreset;
  return_mode: MediaReturnMode;
  expires_in_seconds: number;
  idempotency_key?: string;
}

const TOP_LEVEL_KEYS = new Set([
  "media_kind", "title", "instructions", "preset", "return_mode",
  "expires_in_seconds", "idempotency_key", "network",
]);
const PRESET_KEYS = new Set([
  "operation", "filter", "trim_start_seconds", "trim_end_seconds",
  "mute", "volume", "speed", "export_format", "retention_days",
  "rotate_degrees", "flip", "resize_width", "crop_percent", "gain",
  "fade_in_seconds", "fade_out_seconds", "reverse", "normalize",
  "quality", "watermark_text", "blur_x_percent", "blur_y_percent",
  "blur_width_percent", "blur_height_percent", "video_width",
  "video_bitrate_kbps", "effect_intensity", "background_blur",
  "subject_x_percent", "subject_y_percent", "subject_width_percent",
  "subject_height_percent", "subject_feather_percent",
]);

const EFFECT_FILTERS = [
  "retro_tv", "background_blur", "scene_studio", "scene_neon_room",
  "scene_beach", "scene_forest", "scene_space", "scene_office",
];
const FILTERS: Record<MediaKind, string[]> = {
  photo: ["original", "vivid", "mono", "warm", "cool", "soft", ...EFFECT_FILTERS],
  video: ["none", "mono", "sepia", "vivid", "contrast", ...EFFECT_FILTERS],
  audio: [],
};
const EXPORT_FORMATS: Record<MediaKind, string[]> = {
  photo: ["png", "jpeg", "webp"],
  video: ["webm"],
  audio: ["wav"],
};
const SPEEDS: Record<MediaKind, number[]> = {
  photo: [],
  video: [0.5, 1, 1.5, 2],
  audio: [0.5, 0.75, 1, 1.25, 1.5, 2],
};

function fail(message: string): never {
  throw new OwnerzError("invalid_media_edit_link", message, 400);
}

function plainText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") fail(`${field} must be plain text.`);
  const text = value.trim();
  if (!text) return undefined;
  if (text.length > max) fail(`${field} must be at most ${max} characters.`);
  // Plain text only: no URLs (no arbitrary redirect/callback smuggling),
  // no HTML/script, no control characters.
  if (/[\u0000-\u001f\u007f<>]/.test(text)) fail(`${field} must be plain text without HTML or control characters.`);
  if (/https?:\/\/|www\.|javascript:|data:text|mailto:/i.test(text)) {
    fail(`${field} must not contain URLs. Edit links never redirect or call back.`);
  }
  return text;
}

function boundedNumber(
  value: unknown, field: string, min: number, max: number,
): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail(`${field} must be a number between ${min} and ${max}.`);
  }
  return Math.round(value * 1000) / 1000;
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") fail(`${field} must be true or false.`);
  return value;
}

export function validateMediaEditLinkInput(
  input: Record<string, unknown>,
): MediaEditLinkInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    fail("Input must be an object.");
  }
  for (const key of Object.keys(input)) {
    if (!TOP_LEVEL_KEYS.has(key)) {
      fail(`Unknown field "${key}". URLs, redirects, and callbacks are not accepted.`);
    }
  }
  const kind = input.media_kind;
  if (kind !== "photo" && kind !== "video" && kind !== "audio") {
    fail("media_kind must be photo, video, or audio.");
  }
  const returnMode = input.return_mode ?? "download";
  if (returnMode !== "download" && returnMode !== "save_unlock") {
    fail("return_mode must be download or save_unlock.");
  }
  const ttl = input.expires_in_seconds === undefined
    ? MEDIA_EDIT_LINK_DEFAULT_TTL_SECONDS
    : boundedNumber(input.expires_in_seconds, "expires_in_seconds", 300, MEDIA_EDIT_LINK_MAX_TTL_SECONDS)!;
  if (!Number.isInteger(ttl)) fail("expires_in_seconds must be a whole number of seconds.");

  let idempotencyKey: string | undefined;
  if (input.idempotency_key !== undefined && input.idempotency_key !== null && input.idempotency_key !== "") {
    if (typeof input.idempotency_key !== "string"
      || input.idempotency_key.length > 128
      || !/^[A-Za-z0-9._:-]+$/.test(input.idempotency_key)) {
      fail("idempotency_key must be at most 128 characters of letters, digits, dot, underscore, colon, or dash.");
    }
    idempotencyKey = input.idempotency_key;
  }

  const rawPreset = input.preset ?? {};
  if (!rawPreset || typeof rawPreset !== "object" || Array.isArray(rawPreset)) {
    fail("preset must be an object of allowlisted Media Studio settings.");
  }
  for (const key of Object.keys(rawPreset as Record<string, unknown>)) {
    if (!PRESET_KEYS.has(key)) fail(`Unknown preset setting "${key}".`);
  }
  const p = rawPreset as Record<string, unknown>;
  const preset: MediaEditPreset = {};

  const operation = p.operation ?? "edit";
  const OPERATIONS: Record<MediaKind, string[]> = {
    photo: ["edit", "filter", "crop", "resize_compress", "convert",
      "watermark", "blur_region"],
    video: ["edit", "filter", "trim", "mute", "speed", "resize_compress",
      "convert", "extract_poster", "extract_audio"],
    audio: ["edit", "trim", "normalize", "convert"],
  };
  if (typeof operation !== "string" || !OPERATIONS[kind].includes(operation)) {
    fail(`preset.operation for ${kind} must be one of: ${OPERATIONS[kind].join(", ")}.`);
  }
  if (operation !== "edit") preset.operation = operation as MediaEditOperation;

  if (p.filter !== undefined) {
    if (typeof p.filter !== "string" || !FILTERS[kind].includes(p.filter)) {
      fail(FILTERS[kind].length
        ? `preset.filter for ${kind} must be one of: ${FILTERS[kind].join(", ")}.`
        : `preset.filter is not supported for ${kind}.`);
    }
    preset.filter = p.filter;
  }
  if (p.export_format !== undefined) {
    const format = p.export_format === "jpg" ? "jpeg" : p.export_format;
    if (typeof format !== "string" || !EXPORT_FORMATS[kind].includes(format)) {
      fail(`preset.export_format for ${kind} must be one of: ${EXPORT_FORMATS[kind].join(", ")}.`);
    }
    preset.export_format = format;
  }
  if (p.retention_days !== undefined) {
    if (p.retention_days !== 1 && p.retention_days !== 7 && p.retention_days !== 30) {
      fail("preset.retention_days must be 1, 7, or 30.");
    }
    preset.retention_days = p.retention_days;
  }

  const trimStart = boundedNumber(p.trim_start_seconds, "preset.trim_start_seconds", 0, 300);
  const trimEnd = boundedNumber(p.trim_end_seconds, "preset.trim_end_seconds", 0, 300);
  if ((trimStart !== undefined || trimEnd !== undefined) && kind === "photo") {
    fail("Trim settings are only for video or audio.");
  }
  if (trimStart !== undefined && trimEnd !== undefined && trimEnd <= trimStart) {
    fail("preset.trim_end_seconds must be after trim_start_seconds.");
  }
  if (trimStart !== undefined) preset.trim_start_seconds = trimStart;
  if (trimEnd !== undefined) preset.trim_end_seconds = trimEnd;

  const mute = optionalBoolean(p.mute, "preset.mute");
  const volume = boundedNumber(p.volume, "preset.volume", 0, 1);
  if ((mute !== undefined || volume !== undefined) && kind !== "video") {
    fail("preset.mute/volume are only for video.");
  }
  if (mute !== undefined) preset.mute = mute;
  if (volume !== undefined) preset.volume = volume;

  if (p.speed !== undefined) {
    if (typeof p.speed !== "number" || !SPEEDS[kind].includes(p.speed)) {
      fail(SPEEDS[kind].length
        ? `preset.speed for ${kind} must be one of: ${SPEEDS[kind].join(", ")}.`
        : `preset.speed is not supported for ${kind}.`);
    }
    preset.speed = p.speed;
  }

  const rotate = p.rotate_degrees;
  const flip = optionalBoolean(p.flip, "preset.flip");
  const resize = boundedNumber(p.resize_width, "preset.resize_width", 16, 8000);
  const crop = boundedNumber(p.crop_percent, "preset.crop_percent", 10, 100);
  if ((rotate !== undefined || flip !== undefined || resize !== undefined || crop !== undefined)
    && kind !== "photo") {
    fail("Rotate/flip/resize/crop settings are only for photo.");
  }
  if (rotate !== undefined) {
    if (rotate !== 0 && rotate !== 90 && rotate !== 180 && rotate !== 270) {
      fail("preset.rotate_degrees must be 0, 90, 180, or 270.");
    }
    preset.rotate_degrees = rotate;
  }
  if (flip !== undefined) preset.flip = flip;
  if (resize !== undefined) {
    if (!Number.isInteger(resize)) fail("preset.resize_width must be a whole number.");
    preset.resize_width = resize;
  }
  if (crop !== undefined) preset.crop_percent = crop;

  const gain = boundedNumber(p.gain, "preset.gain", 0, 2);
  const fadeIn = boundedNumber(p.fade_in_seconds, "preset.fade_in_seconds", 0, 10);
  const fadeOut = boundedNumber(p.fade_out_seconds, "preset.fade_out_seconds", 0, 10);
  const reverse = optionalBoolean(p.reverse, "preset.reverse");
  const normalize = optionalBoolean(p.normalize, "preset.normalize");
  if ((gain !== undefined || fadeIn !== undefined || fadeOut !== undefined
    || reverse !== undefined || normalize !== undefined) && kind !== "audio") {
    fail("Gain/fade/reverse/normalize settings are only for audio.");
  }
  const quality = boundedNumber(p.quality, "preset.quality", 10, 100);
  if (quality !== undefined && kind !== "photo") {
    fail("preset.quality is only for photo export.");
  }
  if (quality !== undefined) preset.quality = Math.round(quality);
  const watermark = plainText(p.watermark_text, "preset.watermark_text", 60);
  if (watermark !== undefined && kind !== "photo") {
    fail("preset.watermark_text is only for photo.");
  }
  if (watermark !== undefined) preset.watermark_text = watermark;
  const blurX = boundedNumber(p.blur_x_percent, "preset.blur_x_percent", 0, 95);
  const blurY = boundedNumber(p.blur_y_percent, "preset.blur_y_percent", 0, 95);
  const blurW = boundedNumber(p.blur_width_percent, "preset.blur_width_percent", 1, 100);
  const blurH = boundedNumber(p.blur_height_percent, "preset.blur_height_percent", 1, 100);
  if ((blurX !== undefined || blurY !== undefined || blurW !== undefined
    || blurH !== undefined) && kind !== "photo") {
    fail("Blur region settings are only for photo.");
  }
  if ((blurX ?? 0) + (blurW ?? 0) > 100 || (blurY ?? 0) + (blurH ?? 0) > 100) {
    fail("Blur region must stay inside the image (x+width and y+height at most 100 percent).");
  }
  if (blurX !== undefined) preset.blur_x_percent = blurX;
  if (blurY !== undefined) preset.blur_y_percent = blurY;
  if (blurW !== undefined) preset.blur_width_percent = blurW;
  if (blurH !== undefined) preset.blur_height_percent = blurH;
  const videoWidth = boundedNumber(p.video_width, "preset.video_width", 160, 3840);
  const videoBitrate = boundedNumber(
    p.video_bitrate_kbps, "preset.video_bitrate_kbps", 200, 20000);
  if ((videoWidth !== undefined || videoBitrate !== undefined) && kind !== "video") {
    fail("preset.video_width/video_bitrate_kbps are only for video.");
  }
  if (videoWidth !== undefined) preset.video_width = Math.round(videoWidth);
  if (videoBitrate !== undefined) preset.video_bitrate_kbps = Math.round(videoBitrate);
  const effectIntensity = boundedNumber(p.effect_intensity, "preset.effect_intensity", 0, 100);
  const backgroundBlur = boundedNumber(p.background_blur, "preset.background_blur", 0, 40);
  const subjectX = boundedNumber(p.subject_x_percent, "preset.subject_x_percent", 0, 100);
  const subjectY = boundedNumber(p.subject_y_percent, "preset.subject_y_percent", 0, 100);
  const subjectW = boundedNumber(p.subject_width_percent, "preset.subject_width_percent", 10, 100);
  const subjectH = boundedNumber(p.subject_height_percent, "preset.subject_height_percent", 10, 100);
  const subjectFeather = boundedNumber(
    p.subject_feather_percent, "preset.subject_feather_percent", 0, 50);
  if ((effectIntensity !== undefined || backgroundBlur !== undefined
    || subjectX !== undefined || subjectY !== undefined || subjectW !== undefined
    || subjectH !== undefined || subjectFeather !== undefined) && kind === "audio") {
    fail("Effect settings are only for photo or video.");
  }
  if (effectIntensity !== undefined) preset.effect_intensity = Math.round(effectIntensity);
  if (backgroundBlur !== undefined) preset.background_blur = Math.round(backgroundBlur);
  if (subjectX !== undefined) preset.subject_x_percent = Math.round(subjectX);
  if (subjectY !== undefined) preset.subject_y_percent = Math.round(subjectY);
  if (subjectW !== undefined) preset.subject_width_percent = Math.round(subjectW);
  if (subjectH !== undefined) preset.subject_height_percent = Math.round(subjectH);
  if (subjectFeather !== undefined) preset.subject_feather_percent = Math.round(subjectFeather);

  if (gain !== undefined) preset.gain = gain;
  if (fadeIn !== undefined) preset.fade_in_seconds = fadeIn;
  if (fadeOut !== undefined) preset.fade_out_seconds = fadeOut;
  if (reverse !== undefined) preset.reverse = reverse;
  if (normalize !== undefined) preset.normalize = normalize;

  return {
    media_kind: kind,
    title: plainText(input.title, "title", 80),
    instructions: plainText(input.instructions, "instructions", 500),
    preset,
    return_mode: returnMode,
    expires_in_seconds: ttl,
    idempotency_key: idempotencyKey,
  };
}

async function inputHash(v: MediaEditLinkInput): Promise<string> {
  return sha512Hex(JSON.stringify({
    media_kind: v.media_kind, title: v.title ?? null,
    instructions: v.instructions ?? null, preset: v.preset,
    return_mode: v.return_mode, expires_in_seconds: v.expires_in_seconds,
  }));
}

type Row = Record<string, unknown>;

function publicStatus(row: Row, origin: string) {
  const result = row.result_json
    ? JSON.parse(String(row.result_json)) as Record<string, unknown>
    : null;
  const status = String(row.status);
  return {
    media_edit_link_id: String(row.id),
    status,
    // Honest completion label: a local download never sends the file
    // to the agent; only a saved unlock gives the agent a link.
    completion: status === "completed"
      ? (row.result_mode === "save_unlock" ? "completed_saved_unlock" : "completed_local_download")
      : null,
    media_kind: row.media_kind,
    title: row.title ?? null,
    instructions: row.instructions ?? null,
    preset: JSON.parse(String(row.preset_json ?? "{}")),
    return_mode: row.return_mode,
    network: row.network,
    expires_at: Number(row.expires_at),
    opened_at: row.opened_at ?? null,
    completed_at: row.completed_at ?? null,
    cancelled_at: row.cancelled_at ?? null,
    created_at: Number(row.created_at),
    result: result ? {
      ...result,
      ...(result.unlock_id
        ? { unlock_url: `${origin}/unlock/${String(result.unlock_id)}` }
        : {}),
    } : null,
    content_note: "Metadata only. Ownerz and the agent never received the media content through this link.",
  };
}

async function expireIfNeeded(env: Env, row: Row): Promise<Row> {
  if ((row.status === "pending" || row.status === "opened")
    && Number(row.expires_at) <= now()) {
    await env.DB.prepare(
      "UPDATE media_edit_links SET status = 'expired', updated_at = ? WHERE id = ? AND status IN ('pending','opened')",
    ).bind(now(), row.id).run();
    row.status = "expired";
  }
  return row;
}

async function loadById(env: Env, id: string): Promise<Row> {
  if (!ID_RE.test(id)) {
    throw new OwnerzError("media_edit_link_not_found", "Media edit link not found.", 404);
  }
  const row = await env.DB.prepare(
    "SELECT * FROM media_edit_links WHERE id = ?",
  ).bind(id).first<Row>();
  if (!row) {
    throw new OwnerzError("media_edit_link_not_found", "Media edit link not found.", 404);
  }
  return expireIfNeeded(env, row);
}

async function loadByBearer(env: Env, id: string, token: unknown): Promise<Row> {
  const row = await loadById(env, id).catch((error) => {
    // Same error for unknown id and bad token: no oracle.
    if (error instanceof OwnerzError && error.status === 404) {
      throw new OwnerzError("media_edit_link_not_found", "Media edit link not found or the link secret is missing. Open the full link your agent sent, including the part after #t=.", 404);
    }
    throw error;
  });
  if (typeof token !== "string" || !TOKEN_RE.test(token)
    || !timingSafeEqual(await sha512Hex(token), String(row.token_hash))) {
    throw new OwnerzError("media_edit_link_not_found", "Media edit link not found or the link secret is missing. Open the full link your agent sent, including the part after #t=.", 404);
  }
  return row;
}

function assertActive(row: Row): void {
  if (row.status === "expired") {
    throw new OwnerzError("media_edit_link_expired", "This edit link expired. Ask your agent for a fresh one. Nothing was uploaded.", 410);
  }
  if (row.status === "completed") {
    throw new OwnerzError("media_edit_link_completed", "This edit link was already completed and cannot be reused. Ask your agent for a fresh one.", 409);
  }
  if (row.status === "cancelled") {
    throw new OwnerzError("media_edit_link_cancelled", "This edit link was cancelled. Ask your agent for a fresh one.", 409);
  }
}

export async function createMediaEditLink(
  env: Env, auth: AuthContext, input: Record<string, unknown>, origin: string,
) {
  const v = validateMediaEditLinkInput(input);
  const network: Network = authNetwork(auth);
  const hash = await inputHash(v);

  if (v.idempotency_key) {
    const existing = await env.DB.prepare(
      "SELECT * FROM media_edit_links WHERE account_id = ? AND network = ? AND idempotency_key = ?",
    ).bind(auth.accountId, network, v.idempotency_key).first<Row>();
    if (existing) {
      if (String(existing.input_hash) !== hash) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input.", 409);
      }
      const row = await expireIfNeeded(env, existing);
      // Only the token hash is stored, so the original bearer link
      // cannot be re-issued. Say so instead of minting a second link.
      return {
        ...publicStatus(row, origin),
        edit_url: null,
        idempotent_replay: true,
        note: "This idempotency key already created this link. The bearer link is shown only once and only its hash is stored, so it cannot be shown again. Cancel it and create a fresh link if the original was lost.",
        poll: `GET /api/media-edit-links/${row.id} or MCP get_media_edit_link_status`,
      };
    }
  }

  const id = `medit_${randomToken(18)}`;
  const token = randomToken(32);
  const expiresAt = now() + v.expires_in_seconds;
  // Bound live links per account+network atomically with the insert.
  const inserted = await env.DB.prepare(
    `INSERT INTO media_edit_links
       (id, account_id, network, token_hash, media_kind, title, instructions,
        preset_json, return_mode, status, idempotency_key, input_hash,
        expires_at, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM media_edit_links
              WHERE account_id = ? AND network = ?
                AND status IN ('pending','opened') AND expires_at > ?) < ?`,
  ).bind(
    id, auth.accountId, network, await sha512Hex(token), v.media_kind,
    v.title ?? null, v.instructions ?? null, JSON.stringify(v.preset),
    v.return_mode, v.idempotency_key ?? null, hash, expiresAt, now(), now(),
    auth.accountId, network, now(), MEDIA_EDIT_LINK_MAX_PENDING_PER_ACCOUNT,
  ).run();
  if (!inserted.meta.changes) {
    // A concurrent create with the same idempotency key wins the unique
    // index; surface that row instead of a spurious cap error.
    if (v.idempotency_key) {
      const existing = await env.DB.prepare(
        "SELECT * FROM media_edit_links WHERE account_id = ? AND network = ? AND idempotency_key = ?",
      ).bind(auth.accountId, network, v.idempotency_key).first<Row>();
      if (existing && String(existing.input_hash) === hash) {
        return {
          ...publicStatus(await expireIfNeeded(env, existing), origin),
          edit_url: null, idempotent_replay: true,
          note: "This idempotency key already created this link. The bearer link is shown only once and only its hash is stored, so it cannot be shown again.",
          poll: `GET /api/media-edit-links/${existing.id} or MCP get_media_edit_link_status`,
        };
      }
      if (existing) {
        throw new OwnerzError("idempotency_conflict", "Idempotency key was already used with different input.", 409);
      }
    }
    throw new OwnerzError(
      "rate_limited",
      `Too many pending media edit links (max ${MEDIA_EDIT_LINK_MAX_PENDING_PER_ACCOUNT}). Wait for one to finish or expire, or cancel one.`,
      429,
    );
  }
  return {
    media_edit_link_id: id,
    edit_url: `${origin}/media-studio/edit/${id}#t=${token}`,
    status: "pending",
    media_kind: v.media_kind,
    title: v.title ?? null,
    instructions: v.instructions ?? null,
    preset: v.preset,
    return_mode: v.return_mode,
    network,
    expires_at: expiresAt,
    poll: `GET /api/media-edit-links/${id} or MCP get_media_edit_link_status`,
    bearer_note: "Send edit_url to the human exactly as returned. It is a bearer link: anyone with the full link can open this edit task until it expires or completes. Share it like a key. The secret rides in the URL fragment and only its hash is stored.",
    privacy_note: "The human captures/edits locally in Media Studio. Camera, microphone, and files stay on their device unless they choose to save an encrypted unlock. Completion returns metadata only, never the media content.",
  };
}

export async function getMediaEditLinkStatus(
  env: Env, auth: AuthContext, id: string, origin: string,
) {
  const row = await loadById(env, id).catch((error) => {
    if (error instanceof OwnerzError && error.status === 404) throw error;
    throw error;
  });
  // Other account or other network: indistinguishable from not found.
  if (String(row.account_id) !== auth.accountId
    || String(row.network) !== authNetwork(auth)) {
    throw new OwnerzError("media_edit_link_not_found", "Media edit link not found.", 404);
  }
  return publicStatus(row, origin);
}

/**
 * My edits: the signed-in account's agent-prepared edit links plus its
 * saved Media Studio unlock listings, one network at a time, bounded
 * and paginated per source. Saved listings are the ones Media Studio
 * marked at creation, plus any unlock a completed edit task saved.
 * Local recent exports never reach the server; the page merges those
 * from this browser only.
 */
export async function listMyMediaEdits(
  env: Env, auth: AuthContext, origin: string,
  limitInput?: unknown, offsetInput?: unknown,
) {
  const limit = Math.min(20, Math.max(1, Math.floor(Number(limitInput) || 10)));
  const offset = Math.min(200, Math.max(0, Math.floor(Number(offsetInput) || 0)));
  const network = authNetwork(auth);
  // Lazily expire this account's stale links so statuses are truthful.
  await env.DB.prepare(
    `UPDATE media_edit_links SET status = 'expired', updated_at = ?
      WHERE account_id = ? AND network = ? AND status IN ('pending','opened')
        AND expires_at <= ?`,
  ).bind(now(), auth.accountId, network, now()).run().catch(() => null);
  const linkRows = await env.DB.prepare(
    `SELECT * FROM media_edit_links WHERE account_id = ? AND network = ?
      ORDER BY updated_at DESC, created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
  ).bind(auth.accountId, network, limit + 1, offset).all<Row>();
  const links = linkRows.results.slice(0, limit).map((row) => publicStatus(row, origin));
  let saved: Record<string, unknown>[] = [];
  let savedHasMore = false;
  try {
    const savedRows = await env.DB.prepare(
      `SELECT id, title, plaintext_size, visibility, expires_at, created_at,
              downloads, sales_count, file_sha256
         FROM paid_file_unlocks
        WHERE seller_account_id = ? AND network = ?
          AND (description = ? OR id IN (
            SELECT json_extract(result_json, '$.unlock_id') FROM media_edit_links
             WHERE account_id = ? AND network = ? AND result_json IS NOT NULL))
        ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    ).bind(auth.accountId, network, MEDIA_STUDIO_UNLOCK_DESCRIPTION,
      auth.accountId, network, limit + 1, offset).all<Row>();
    savedHasMore = savedRows.results.length > limit;
    saved = savedRows.results.slice(0, limit).map((row) => ({
      unlock_id: String(row.id),
      url: `${origin}/unlock/${String(row.id)}`,
      title: String(row.title),
      plaintext_size: Number(row.plaintext_size),
      visibility: String(row.visibility ?? "unlisted"),
      status: Number(row.expires_at) <= now() ? "expired" : "active",
      expires_at: Number(row.expires_at),
      created_at: Number(row.created_at),
      downloads: Number(row.downloads ?? 0),
      sales_count: Number(row.sales_count ?? 0),
      file_sha256: row.file_sha256 ? String(row.file_sha256) : null,
    }));
  } catch { /* unlock table absent in unit fixtures: links still list */ }
  return {
    network,
    limit,
    offset,
    agent_edit_links: links,
    agent_edit_links_has_more: linkRows.results.length > limit,
    saved_unlocks: saved,
    saved_unlocks_has_more: savedHasMore,
    local_recent_note: "Recent local exports are stored only in this browser (metadata, no media or thumbnails) and merged by the Media Studio page.",
  };
}

export async function cancelMediaEditLink(
  env: Env, auth: AuthContext, id: string, origin: string,
) {
  const row = await loadById(env, id);
  if (String(row.account_id) !== auth.accountId
    || String(row.network) !== authNetwork(auth)) {
    throw new OwnerzError("media_edit_link_not_found", "Media edit link not found.", 404);
  }
  if (row.status === "completed") {
    throw new OwnerzError("media_edit_link_completed", "This edit link already completed; it cannot be cancelled.", 409);
  }
  if (row.status === "pending" || row.status === "opened") {
    await env.DB.prepare(
      "UPDATE media_edit_links SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ? AND status IN ('pending','opened')",
    ).bind(now(), now(), id).run();
    row.status = "cancelled";
    row.cancelled_at = now();
  }
  return publicStatus(row, origin);
}

/** Human opens the bearer link: pending -> opened, task card payload. */
export async function openMediaEditLink(env: Env, id: string, token: unknown) {
  const row = await loadByBearer(env, id, token);
  assertActive(row);
  if (row.status === "pending") {
    await env.DB.prepare(
      "UPDATE media_edit_links SET status = 'opened', opened_at = ?, updated_at = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
    ).bind(now(), now(), id, now()).run();
    row.status = "opened";
    row.opened_at = now();
  }
  return {
    media_edit_link_id: id,
    status: row.status,
    media_kind: row.media_kind,
    title: row.title ?? null,
    instructions: row.instructions ?? null,
    preset: JSON.parse(String(row.preset_json ?? "{}")),
    return_mode: row.return_mode,
    network: row.network,
    expires_at: Number(row.expires_at),
    note: "Agent-prepared task. You can change every setting. Camera, microphone, and files start only when you tap; nothing uploads while you edit.",
  };
}

const DETECTED_FORMATS = new Set([
  "jpeg", "png", "webp", "gif", "mp4", "mov", "webm", "mp3", "wav", "ogg", "flac",
]);
const RESULT_FORMATS = new Set(["png", "jpeg", "webp", "gif", "webm", "mp4", "mov", "wav", "mp3", "ogg", "flac"]);
const SIZE_CAPS: Record<string, number> = {
  photo: 10 * 1024 * 1024, video: 50 * 1024 * 1024, audio: 25 * 1024 * 1024,
};

export function validateMediaEditCompletion(
  mediaKind: string, input: Record<string, unknown>,
): { resultMode: MediaReturnMode; result: Record<string, unknown> } {
  const allowed = new Set([
    "token", "result_mode", "export_format", "detected_format", "size_bytes",
    "duration_seconds", "width", "height", "sha256", "unlock_id", "unlock_url",
    "filename",
  ]);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      fail(`Unknown completion field "${key}". Completion is metadata only; media content is never uploaded here.`);
    }
  }
  const resultMode = input.result_mode;
  if (resultMode !== "download" && resultMode !== "save_unlock") {
    fail("result_mode must be download or save_unlock.");
  }
  const exportFormat = input.export_format === "jpg" ? "jpeg" : input.export_format;
  if (typeof exportFormat !== "string" || !RESULT_FORMATS.has(exportFormat)) {
    fail("export_format must be a supported media format.");
  }
  const detected = input.detected_format;
  if (detected !== undefined && (typeof detected !== "string" || !DETECTED_FORMATS.has(detected))) {
    fail("detected_format is not a supported media format.");
  }
  const size = boundedNumber(input.size_bytes, "size_bytes", 1, SIZE_CAPS[mediaKind] ?? 50 * 1024 * 1024);
  if (size === undefined || !Number.isInteger(size)) fail("size_bytes is required and must be a whole number.");
  if (resultMode === "save_unlock" && size > 5 * 1024 * 1024) {
    fail("Saved unlock results are capped at 5 MiB.");
  }
  const duration = boundedNumber(input.duration_seconds, "duration_seconds", 0, 300);
  const width = boundedNumber(input.width, "width", 1, 12000);
  const height = boundedNumber(input.height, "height", 1, 12000);
  if ((width === undefined) !== (height === undefined)) {
    fail("width and height must be reported together.");
  }
  if (input.sha256 !== undefined
    && (typeof input.sha256 !== "string" || !SHA256_RE.test(input.sha256))) {
    fail("sha256 must be 64 lowercase hex characters.");
  }
  let unlockId: string | undefined;
  if (input.unlock_id !== undefined && input.unlock_id !== null && input.unlock_id !== "") {
    if (typeof input.unlock_id !== "string" || !UNLOCK_ID_RE.test(input.unlock_id)) {
      fail("unlock_id is not a valid Ownerz unlock id.");
    }
    unlockId = input.unlock_id;
  }
  if (input.unlock_url !== undefined && input.unlock_url !== null && input.unlock_url !== "") {
    // Never store an arbitrary URL: derive it from the unlock id.
    if (!unlockId || typeof input.unlock_url !== "string"
      || !input.unlock_url.endsWith(`/unlock/${unlockId}`)) {
      fail("unlock_url must be the Ownerz unlock URL for unlock_id.");
    }
  }
  if (resultMode === "save_unlock" && !unlockId) {
    fail("unlock_id is required when result_mode is save_unlock.");
  }
  if (resultMode === "download" && unlockId) {
    fail("unlock_id must be omitted for a local download result.");
  }
  let filename: string | undefined;
  if (input.filename !== undefined && input.filename !== null && input.filename !== "") {
    if (typeof input.filename !== "string" || input.filename.length > 128
      || /[/\\<>\u0000-\u001f\u007f]/.test(input.filename)) {
      fail("filename must be a plain file name of at most 128 characters.");
    }
    filename = input.filename;
  }
  return {
    resultMode,
    result: {
      result_mode: resultMode,
      export_format: exportFormat,
      ...(detected ? { detected_format: detected } : {}),
      size_bytes: size,
      ...(duration !== undefined ? { duration_seconds: duration } : {}),
      ...(width !== undefined ? { width, height } : {}),
      ...(input.sha256 ? { sha256: input.sha256 } : {}),
      ...(unlockId ? { unlock_id: unlockId } : {}),
      ...(filename ? { filename } : {}),
    },
  };
}

/** One-time completion with metadata only; replay is rejected. */
export async function completeMediaEditLink(
  env: Env, id: string, input: Record<string, unknown>, origin: string,
) {
  const row = await loadByBearer(env, id, input.token);
  assertActive(row);
  const { resultMode, result } = validateMediaEditCompletion(
    String(row.media_kind), input,
  );
  const updated = await env.DB.prepare(
    `UPDATE media_edit_links
        SET status = 'completed', result_mode = ?, result_json = ?,
            completed_at = ?, updated_at = ?
      WHERE id = ? AND status IN ('pending','opened') AND expires_at > ?`,
  ).bind(resultMode, JSON.stringify(result), now(), now(), id, now()).run();
  if (!updated.meta.changes) {
    const fresh = await loadById(env, id);
    assertActive(fresh);
    throw new OwnerzError("media_edit_link_replay", "This edit link was already completed; it cannot be reused.", 409);
  }
  row.status = "completed";
  row.result_mode = resultMode;
  row.result_json = JSON.stringify(result);
  row.completed_at = now();
  return {
    ...publicStatus(row, origin),
    note: resultMode === "save_unlock"
      ? "Completed. The agent receives this metadata and the unlock link, not the media content."
      : "Completed as a local download. The agent receives this metadata only and does not receive the file.",
  };
}

/** Human cancels from the bearer link. */
export async function cancelMediaEditLinkByBearer(
  env: Env, id: string, token: unknown, origin: string,
) {
  const row = await loadByBearer(env, id, token);
  if (row.status === "completed") {
    throw new OwnerzError("media_edit_link_completed", "This edit link already completed; it cannot be cancelled.", 409);
  }
  if (row.status === "pending" || row.status === "opened") {
    await env.DB.prepare(
      "UPDATE media_edit_links SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ? AND status IN ('pending','opened')",
    ).bind(now(), now(), id).run();
    row.status = "cancelled";
    row.cancelled_at = now();
  }
  return publicStatus(row, origin);
}

/** Expire stale links and delete terminal rows after 7 days. */
export async function cleanupMediaEditLinks(env: Env): Promise<void> {
  const ts = now();
  await env.DB.prepare(
    "UPDATE media_edit_links SET status = 'expired', updated_at = ? WHERE status IN ('pending','opened') AND expires_at <= ?",
  ).bind(ts, ts).run();
  await env.DB.prepare(
    "DELETE FROM media_edit_links WHERE status IN ('completed','cancelled','expired') AND updated_at < ?",
  ).bind(ts - 7 * 86_400).run();
}
