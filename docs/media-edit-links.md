# Media edit links

An agent cannot access a human's camera, microphone, or files. When a
human asks an agent to prepare a photo, video, or audio edit, the agent
creates one unique Ownerz link and the human edits locally in Media
Studio.

## Flow

1. Agent calls MCP `create_media_edit_link` (or HTTP
   `POST /api/media-edit-links`, authenticated, `tools:run` scope) with
   `media_kind` (`photo`, `video`, or `audio`), optional plain-text
   `title`/`instructions`, allowlisted `preset` settings (filter including `retro_tv`, `background_blur`, and `scene_studio`/`scene_neon_room`/`scene_beach`/`scene_forest`/`scene_space`/`scene_office`, bounded `effect_intensity`, `background_blur`, and subject ellipse percentages, trim,
   mute/volume, speed, export format, retention days, photo
   rotate/flip/resize/crop, audio gain/fades/reverse/normalize, video
   poster/audio extraction), `return_mode` (`download` or
   `save_unlock`), and optional `expires_in_seconds` (default 3600,
   max 86400) and `idempotency_key`.
2. Ownerz returns `edit_url` once:
   `/media-studio/edit/<id>#t=<secret>`. The secret rides in the URL
   fragment, so it is not sent on page load or as a Referer; only its
   SHA-512 hash is stored. It is a bearer link: share it like a key.
   With an idempotency key, a replay returns the same link id and
   status but cannot re-show the bearer URL.
3. The human opens the link, sees the agent-prepared task card with
   presets applied, and can change every setting or cancel. Camera,
   microphone, and files start only on explicit tap; nothing uploads
   while editing.
4. Downloading completes as `completed_local_download`; saving an
   encrypted unlock completes as `completed_saved_unlock`. Completion
   is one-time and reports metadata only: export/detected format,
   size, duration/dimensions, SHA-256, filename, and the unlock id
   when saved. Media content never reaches Ownerz or the agent
   through this flow, and a local download never sends the file to
   the agent.
5. The agent polls MCP `get_media_edit_link_status` (or HTTP
   `GET /api/media-edit-links/<id>`) and may cancel with
   `cancel_media_edit_link`. Links are bound to the creating account
   and network; other accounts/networks see not found.

## Limits

- Max 10 pending/opened links per account and network; create and
  bearer endpoints are rate limited.
- No URLs, HTML, redirects, or callbacks in title/instructions or
  presets; unknown fields and out-of-range values are rejected.
- Expired, cancelled, and completed links cannot be reused. Terminal
  rows are deleted after 7 days.

## My edits

Media Studio is a sidebar/workspace entry (including the mobile
drawer); the top navbar is unchanged. The My edits section lists, for
the signed-in account on the selected network, paginated 10 at a time:

- agent-prepared edit links with status and completion metadata;
- saved Media Studio unlock listings (marked
  `Created in Ownerz Media Studio` at save time, plus any unlock a
  completed edit task saved), via `GET /api/media-edits`;
- recent local exports from this browser only: metadata (name, type,
  size, SHA-256, unlock link when saved), capped at 20, removable per
  item or cleared at once. No media or thumbnails are stored or
  uploaded for the local list.

## Individual media tools

Catalog cards and SEO routes for image_filter, image_crop, image_resize_compress, image_convert, image_watermark, image_blur_region (manual region, no face detection), audio_effects, audio_trim, audio_normalize, audio_convert_wav, video_trim, video_mute, video_speed, video_poster, video_extract_audio, video_resize_compress open the shared Media Studio
engine at `/media-studio?tool=<id>` with a focused preset; there are no
duplicated editors. Agent edit-link presets accept the matching
`operation` values plus `quality`, `watermark_text`, blur-region
percents, `video_width`, and `video_bitrate_kbps`, all allowlisted and
kind-checked. Metadata removal without re-encoding is the existing
`clean_metadata` tool, linked from My edits; it is not duplicated.
