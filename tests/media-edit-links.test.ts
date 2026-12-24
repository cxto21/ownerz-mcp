import { describe, expect, it } from "vitest";
import {
  cancelMediaEditLink,
  cancelMediaEditLinkByBearer,
  completeMediaEditLink,
  createMediaEditLink,
  getMediaEditLinkStatus,
  listMyMediaEdits,
  openMediaEditLink,
  validateMediaEditCompletion,
  validateMediaEditLinkInput,
} from "../src/media-edit-links";
import { mediaStudioPage } from "../src/media-studio-page";
import { navbarHtml } from "../src/navbar";
import type { AuthContext, Env } from "../src/types";

const sqliteSpecifier = "node:sqlite";
const fsSpecifier = "node:fs";
const pathSpecifier = "node:path";
const { DatabaseSync } = (await import(sqliteSpecifier)) as any;
const { readFileSync } = (await import(fsSpecifier)) as any;
const { join } = (await import(pathSpecifier)) as any;
declare const process: { cwd(): string };

class FakeStatement {
  private params: unknown[] = [];
  constructor(private db: any, private sql: string) {}
  bind(...params: unknown[]) { this.params = params; return this; }
  async first<T>() { return (this.db.prepare(this.sql).get(...this.params) ?? null) as T | null; }
  async all<T>() { return { results: this.db.prepare(this.sql).all(...this.params) as T[] }; }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(result.changes) } };
  }
}
class FakeD1 {
  constructor(private db: any) {}
  prepare(sql: string) { return new FakeStatement(this.db, sql); }
}

const ORIGIN = "https://ownerz.example";
function makeEnv() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(process.cwd(), "migrations", "0056_media_edit_links.sql"), "utf8"));
  const env = { DB: new FakeD1(db) } as unknown as Env;
  const auth: AuthContext = {
    accountId: "acct_1", apiKeyId: "key_1", walletAddress: "0xabc",
    scopes: ["tools:run"], spendingCapCredits: 1000,
    network: "starknet-sepolia",
  };
  return { env, db, auth };
}
const tokenOf = (url: string) => new URL(url).hash.replace("#t=", "");

describe("media edit link validation", () => {
  it("accepts allowlisted presets per kind", () => {
    expect(validateMediaEditLinkInput({
      media_kind: "video", title: "Trim the intro",
      instructions: "Keep the first ten seconds, mono filter.",
      preset: { filter: "mono", trim_start_seconds: 0, trim_end_seconds: 10, mute: true, speed: 1.5, export_format: "webm", retention_days: 7 },
      return_mode: "save_unlock",
    })).toMatchObject({ media_kind: "video", return_mode: "save_unlock", expires_in_seconds: 3600 });
    expect(validateMediaEditLinkInput({
      media_kind: "photo", preset: { filter: "vivid", rotate_degrees: 90, export_format: "jpg" },
    }).preset.export_format).toBe("jpeg");
    expect(validateMediaEditLinkInput({
      media_kind: "audio", preset: { gain: 1.2, fade_in_seconds: 1, reverse: true, export_format: "wav" },
    }).media_kind).toBe("audio");
    expect(validateMediaEditLinkInput({
      media_kind: "photo",
      preset: { operation: "watermark", watermark_text: "Ownerz", quality: 80 },
    }).preset.operation).toBe("watermark");
    expect(validateMediaEditLinkInput({
      media_kind: "photo",
      preset: { operation: "blur_region", blur_x_percent: 30, blur_y_percent: 20,
        blur_width_percent: 40, blur_height_percent: 40 },
    }).preset.blur_width_percent).toBe(40);
    expect(validateMediaEditLinkInput({
      media_kind: "video",
      preset: { operation: "resize_compress", video_width: 854, video_bitrate_kbps: 2500 },
    }).preset.video_width).toBe(854);
    expect(validateMediaEditLinkInput({
      media_kind: "photo",
      preset: { filter: "scene_neon_room", effect_intensity: 80, background_blur: 12,
        subject_x_percent: 50, subject_y_percent: 48, subject_width_percent: 46,
        subject_height_percent: 78, subject_feather_percent: 18 },
    }).preset.filter).toBe("scene_neon_room");
    expect(validateMediaEditLinkInput({
      media_kind: "video", preset: { filter: "retro_tv", effect_intensity: 65 },
    }).preset.effect_intensity).toBe(65);
    expect(() => validateMediaEditLinkInput({
      media_kind: "audio", preset: { filter: "background_blur" },
    })).toThrow();
    expect(() => validateMediaEditLinkInput({
      media_kind: "photo", preset: { filter: "scene_beach", subject_width_percent: 2 },
    })).toThrow(/between 10 and 100/);
    expect(() => validateMediaEditLinkInput({
      media_kind: "photo", preset: { operation: "blur_region",
        blur_x_percent: 80, blur_width_percent: 40 },
    })).toThrow(/inside the image/);
    expect(() => validateMediaEditLinkInput({
      media_kind: "audio", preset: { operation: "watermark", watermark_text: "x" },
    })).toThrow();
  });

  it("rejects URLs, HTML, callbacks, unknown ops, and out-of-range values", () => {
    const bad: Record<string, unknown>[] = [
      { media_kind: "video", instructions: "Send it to https://evil.example/hook" },
      { media_kind: "video", title: "<script>alert(1)</script>" },
      { media_kind: "video", callback_url: "https://evil.example" },
      { media_kind: "video", redirect: "/elsewhere" },
      { media_kind: "video", preset: { filter: "url(https://evil.example)" } },
      { media_kind: "video", preset: { operation: "delete_everything" } },
      { media_kind: "video", preset: { speed: 3 } },
      { media_kind: "video", preset: { trim_start_seconds: 10, trim_end_seconds: 5 } },
      { media_kind: "photo", preset: { mute: true } },
      { media_kind: "audio", preset: { filter: "mono" } },
      { media_kind: "video", preset: { export_format: "mp4" } },
      { media_kind: "video", expires_in_seconds: 90_000 },
      { media_kind: "video", expires_in_seconds: 60 },
      { media_kind: "document" },
      { media_kind: "video", return_mode: "upload_to_agent" },
    ];
    for (const input of bad) {
      expect(() => validateMediaEditLinkInput(input), JSON.stringify(input)).toThrow();
    }
  });

  it("completion is metadata only and bounded", () => {
    expect(validateMediaEditCompletion("video", {
      result_mode: "download", export_format: "webm", detected_format: "webm",
      size_bytes: 1234, duration_seconds: 9.5, width: 1920, height: 1080,
      sha256: "a".repeat(64), filename: "ownerz-video-edited.webm",
    }).result).toMatchObject({ size_bytes: 1234 });
    expect(() => validateMediaEditCompletion("video", {
      result_mode: "download", export_format: "webm", size_bytes: 10,
      content_base64: "AAAA",
    })).toThrow(/metadata only/);
    expect(() => validateMediaEditCompletion("video", {
      result_mode: "save_unlock", export_format: "webm", size_bytes: 10,
    })).toThrow(/unlock_id is required/);
    expect(() => validateMediaEditCompletion("video", {
      result_mode: "save_unlock", export_format: "webm", size_bytes: 10,
      unlock_id: "unlock_abc12345", unlock_url: "https://evil.example/unlock/unlock_abc12345",
    })).not.toThrow(); // suffix matches; server derives the real URL from the id
    expect(() => validateMediaEditCompletion("video", {
      result_mode: "save_unlock", export_format: "webm", size_bytes: 10,
      unlock_id: "unlock_abc12345", unlock_url: "https://evil.example/elsewhere",
    })).toThrow(/unlock_url/);
    expect(() => validateMediaEditCompletion("photo", {
      result_mode: "download", export_format: "png", size_bytes: 11 * 1024 * 1024,
    })).toThrow();
  });
});

describe("media edit link flow", () => {
  it("create -> open -> complete download, metadata only, replay rejected", async () => {
    const { env, db, auth } = makeEnv();
    const created: any = await createMediaEditLink(env, auth, {
      media_kind: "video", title: "Trim intro",
      preset: { filter: "mono", trim_end_seconds: 10 },
      idempotency_key: "edit-1",
    }, ORIGIN);
    expect(created.edit_url).toMatch(/^https:\/\/ownerz\.example\/media-studio\/edit\/medit_[A-Za-z0-9_-]+#t=[A-Za-z0-9_-]{32,}$/);
    expect(created.status).toBe("pending");
    // Only the hash is stored, never the bearer token.
    const row = db.prepare("SELECT token_hash FROM media_edit_links WHERE id = ?")
      .get(created.media_edit_link_id);
    expect(row.token_hash).toHaveLength(128);
    expect(row.token_hash).not.toContain(tokenOf(created.edit_url));

    // Idempotent replay: same id, bearer URL not re-shown.
    const replay: any = await createMediaEditLink(env, auth, {
      media_kind: "video", title: "Trim intro",
      preset: { filter: "mono", trim_end_seconds: 10 },
      idempotency_key: "edit-1",
    }, ORIGIN);
    expect(replay.media_edit_link_id).toBe(created.media_edit_link_id);
    expect(replay.edit_url).toBeNull();
    await expect(createMediaEditLink(env, auth, {
      media_kind: "audio", idempotency_key: "edit-1",
    }, ORIGIN)).rejects.toThrow(/different input/);

    const token = tokenOf(created.edit_url);
    await expect(openMediaEditLink(env, created.media_edit_link_id, "wrong-token-wrong-token-wrong-token"))
      .rejects.toThrow(/not found/);
    const opened: any = await openMediaEditLink(env, created.media_edit_link_id, token);
    expect(opened).toMatchObject({ status: "opened", media_kind: "video", title: "Trim intro" });
    expect(opened.preset).toEqual({ filter: "mono", trim_end_seconds: 10 });

    const done: any = await completeMediaEditLink(env, created.media_edit_link_id, {
      token, result_mode: "download", export_format: "webm",
      detected_format: "webm", size_bytes: 2048, duration_seconds: 10,
      width: 1280, height: 720, sha256: "b".repeat(64),
      filename: "ownerz-video-edited.webm",
    }, ORIGIN);
    expect(done.status).toBe("completed");
    expect(done.completion).toBe("completed_local_download");
    expect(done.result.unlock_url).toBeUndefined();
    expect(done.note).toMatch(/does not receive the file/);

    await expect(completeMediaEditLink(env, created.media_edit_link_id, {
      token, result_mode: "download", export_format: "webm", size_bytes: 1,
    }, ORIGIN)).rejects.toThrow(/already completed/);
    await expect(openMediaEditLink(env, created.media_edit_link_id, token))
      .rejects.toThrow(/already completed/);

    const status: any = await getMediaEditLinkStatus(env, auth, created.media_edit_link_id, ORIGIN);
    expect(status).toMatchObject({ status: "completed", completion: "completed_local_download" });
    expect(JSON.stringify(status)).not.toContain(token);
  });

  it("save_unlock completion returns the derived unlock URL", async () => {
    const { env, auth } = makeEnv();
    const created: any = await createMediaEditLink(env, auth, {
      media_kind: "photo", return_mode: "save_unlock",
      preset: { filter: "vivid", retention_days: 7 },
    }, ORIGIN);
    const done: any = await completeMediaEditLink(env, created.media_edit_link_id, {
      token: tokenOf(created.edit_url), result_mode: "save_unlock",
      export_format: "jpeg", detected_format: "jpeg", size_bytes: 4096,
      width: 800, height: 600, unlock_id: "unlock_0123456789abcdef",
    }, ORIGIN);
    expect(done.completion).toBe("completed_saved_unlock");
    expect(done.result.unlock_url).toBe(`${ORIGIN}/unlock/unlock_0123456789abcdef`);
  });

  it("other account and other network cannot poll or cancel", async () => {
    const { env, auth } = makeEnv();
    const created: any = await createMediaEditLink(env, auth, { media_kind: "audio" }, ORIGIN);
    const other: AuthContext = { ...auth, accountId: "acct_2" };
    const otherNet: AuthContext = { ...auth, network: "starknet-mainnet" };
    await expect(getMediaEditLinkStatus(env, other, created.media_edit_link_id, ORIGIN))
      .rejects.toThrow(/not found/);
    await expect(getMediaEditLinkStatus(env, otherNet, created.media_edit_link_id, ORIGIN))
      .rejects.toThrow(/not found/);
    await expect(cancelMediaEditLink(env, other, created.media_edit_link_id, ORIGIN))
      .rejects.toThrow(/not found/);
    await expect(cancelMediaEditLink(env, otherNet, created.media_edit_link_id, ORIGIN))
      .rejects.toThrow(/not found/);
    const cancelled: any = await cancelMediaEditLink(env, auth, created.media_edit_link_id, ORIGIN);
    expect(cancelled.status).toBe("cancelled");
    await expect(openMediaEditLink(env, created.media_edit_link_id, tokenOf(created.edit_url)))
      .rejects.toThrow(/cancelled/);
  });

  it("human can cancel by bearer; expiry blocks open and complete", async () => {
    const { env, db, auth } = makeEnv();
    const a: any = await createMediaEditLink(env, auth, { media_kind: "photo" }, ORIGIN);
    const cancelled: any = await cancelMediaEditLinkByBearer(
      env, a.media_edit_link_id, tokenOf(a.edit_url), ORIGIN);
    expect(cancelled.status).toBe("cancelled");

    const b: any = await createMediaEditLink(env, auth, {
      media_kind: "photo", expires_in_seconds: 300,
    }, ORIGIN);
    db.prepare("UPDATE media_edit_links SET expires_at = ? WHERE id = ?")
      .run(Math.floor(Date.now() / 1000) - 1, b.media_edit_link_id);
    await expect(openMediaEditLink(env, b.media_edit_link_id, tokenOf(b.edit_url)))
      .rejects.toThrow(/expired/);
    const status: any = await getMediaEditLinkStatus(env, auth, b.media_edit_link_id, ORIGIN);
    expect(status.status).toBe("expired");
  });

  it("caps pending links per account and network", async () => {
    const { env, auth } = makeEnv();
    for (let i = 0; i < 10; i++) {
      await createMediaEditLink(env, auth, { media_kind: "audio", title: `Take ${i}` }, ORIGIN);
    }
    await expect(createMediaEditLink(env, auth, { media_kind: "audio" }, ORIGIN))
      .rejects.toThrow(/Too many pending/);
    // A different network has its own budget.
    const mainnet: AuthContext = { ...auth, network: "starknet-mainnet" };
    const created: any = await createMediaEditLink(env, mainnet, { media_kind: "audio" }, ORIGIN);
    expect(created.network).toBe("starknet-mainnet");
  });

  it("edit page shows the task card and bearer/privacy copy, noindex shell", () => {
    const html = mediaStudioPage() + readFileSync(join(process.cwd(), "src", "media-studio-client.js"), "utf8");
    expect(html).toContain("Agent-prepared edit task");
    expect(html).toContain("bearer link: share it like a key");
    expect(html).toContain("cannot see your camera, microphone, or file");
    expect(html).toContain("metadata");
    expect(html).toContain("/api/media-edit-links/");
    expect(html).toContain("noindex");
    // Presets are applied client-side; capture stays tap-gated.
    expect(html).toContain("applyEditPreset");
    expect(html).toContain("Camera/mic only when you tap");
  });

  it("my edits lists own links and saved media unlocks, isolated and paginated", async () => {
    const { env, db, auth } = makeEnv();
    db.exec(`CREATE TABLE paid_file_unlocks (
      id TEXT PRIMARY KEY, seller_account_id TEXT, title TEXT, description TEXT,
      plaintext_size INTEGER, visibility TEXT, expires_at INTEGER,
      created_at INTEGER, downloads INTEGER, sales_count INTEGER,
      file_sha256 TEXT, network TEXT)`);
    const future = Math.floor(Date.now() / 1000) + 86400;
    const insert = db.prepare(
      "INSERT INTO paid_file_unlocks VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
    insert.run("unlock_media1", "acct_1", "My clip", "Created in Ownerz Media Studio",
      2048, "listed", future, 100, 2, 1, "a".repeat(64), "starknet-sepolia");
    insert.run("unlock_other", "acct_2", "Not mine", "Created in Ownerz Media Studio",
      2048, "listed", future, 101, 0, 0, null, "starknet-sepolia");
    insert.run("unlock_mainnet", "acct_1", "Wrong network", "Created in Ownerz Media Studio",
      2048, "listed", future, 102, 0, 0, null, "starknet-mainnet");
    insert.run("unlock_plain", "acct_1", "Plain file", null,
      2048, "unlisted", future, 103, 0, 0, null, "starknet-sepolia");
    for (let i = 0; i < 3; i++) {
      await createMediaEditLink(env, auth,
        { media_kind: "photo", title: `Task ${i}` }, ORIGIN);
    }
    const other: AuthContext = { ...auth, accountId: "acct_2" };
    await createMediaEditLink(env, other, { media_kind: "photo", title: "Theirs" }, ORIGIN);
    const page1: any = await listMyMediaEdits(env, auth, ORIGIN, 2, 0);
    expect(page1.agent_edit_links).toHaveLength(2);
    expect(page1.agent_edit_links_has_more).toBe(true);
    expect(page1.saved_unlocks.map((x: any) => x.unlock_id)).toEqual(["unlock_media1"]);
    expect(page1.saved_unlocks[0].url).toBe(`${ORIGIN}/unlock/unlock_media1`);
    const page2: any = await listMyMediaEdits(env, auth, ORIGIN, 2, 2);
    expect(page2.agent_edit_links).toHaveLength(1);
    expect(page2.agent_edit_links[0].title).toBe("Task 0");
  });

  it("media studio stays out of the sidebar and my edits is on the page", () => {
    const nav = navbarHtml("/media-studio");
    const sidebar = nav.slice(nav.indexOf('class="ownerz-sidebar"'), nav.indexOf("ownerz-bottomnav"));
    expect(sidebar).not.toContain('href="/media-studio"');
    expect(sidebar).not.toContain(">Media Studio</a>");
    const html = mediaStudioPage() + readFileSync(join(process.cwd(), "src", "media-studio-client.js"), "utf8");
    expect(html).toContain("My edits");
    expect(html).toContain("Agent-prepared tasks");
    expect(html).toContain("Saved unlocks");
    expect(html).toContain("Recent on this device");
    expect(html).toContain("ownerz_media_recent_v1");
    expect(html).toContain("Clear local recents");
    expect(html).toContain("/api/media-edits");
    expect(html).toContain("no media, no thumbnails");
  });
});
