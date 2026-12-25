// Single source for where a catalog tool opens on the web. Home is the
// canonical catalog: modal tools open there via ?tool=<id>, focused
// workspaces keep their own routes, and /app is only a legacy alias.
import { EVERYDAY_TOOL_IDS } from "./everyday-definitions";

export const MEDIA_TOOL_IDS = [
  "image_filter", "image_crop", "image_resize_compress", "image_convert",
  "image_watermark", "image_blur_region", "audio_effects", "audio_trim",
  "audio_normalize", "audio_convert_wav", "video_trim", "video_mute",
  "video_speed", "video_poster", "video_extract_audio",
  "video_resize_compress",
] as const;

export const FOCUSED_TOOL_ROUTES: Record<string, string> = {
  private_agent: "/agent",
  secret_vault: "/vault",
  project_memory: "/projects",
  trade_room: "/trade",
  media_studio: "/media-studio",
  expiry_center: "/expiring",
  private_channels: "/chats",
  season_1: "/season-1",
  blind_relay: "/blind-relay",
  chinchon_scorekeeper: "/chinchon",
};

export function toolPath(id: string): string {
  const focused = FOCUSED_TOOL_ROUTES[id];
  if (focused) return focused;
  if ((MEDIA_TOOL_IDS as readonly string[]).includes(id)) {
    return `/media-studio?tool=${encodeURIComponent(id)}`;
  }
  if (EVERYDAY_TOOL_IDS.includes(id)) return `/everyday/${encodeURIComponent(id)}`;
  return `/?tool=${encodeURIComponent(id)}#catalog`;
}

export function isModalTool(id: string): boolean {
  return toolPath(id).startsWith("/?tool=");
}
