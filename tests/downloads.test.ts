import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { appPage } from "../src/app-page";
import { DOWNLOAD_CLIENT_JS } from "../src/download-client";
// App/channel clients ship as KV assets (/assets/app.js, /assets/channel.js);
// surface assertions cover page HTML plus the client that runs on it.
const APP_CLIENT_JS = readFileSync(new URL("../src/app-client.js", import.meta.url), "utf8");
const CHANNEL_CLIENT_JS = readFileSync(new URL("../src/channel-client.js", import.meta.url), "utf8");

// Ethan's 2026-12-21 suspicion from inside the Ready X in-app browser:
// file downloads may not work there. All three download surfaces used a
// detached anchor + blob: URL + download attribute + programmatic click,
// revoked after 4-5s, which mobile WebViews commonly drop silently.

class FakeElement {
  children: FakeElement[] = [];
  className = "";
  textContent = "";
  href = "";
  download = "";
  target = "";
  rel = "";
  style: Record<string, string> = {};
  clicks = 0;
  listeners: Record<string, (event: any) => void> = {};
  appendChild(child: FakeElement) { this.children.push(child); return child; }
  querySelector(selector: string) {
    return this.children.find((child) => `.${child.className}` === selector) ?? null;
  }
  remove() { this.children = []; }
  addEventListener(type: string, fn: (event: any) => void) { this.listeners[type] = fn; }
  click() { this.clicks += 1; this.listeners.click?.({ preventDefault() {} }); }
  scrollIntoView() {}
}

function loadHelper(userAgent: string, nav: Record<string, unknown> = {}) {
  const revoked: string[] = [];
  let counter = 0;
  const document = {
    body: new FakeElement(),
    createElement: () => new FakeElement(),
  };
  const windowObj: Record<string, unknown> = { open: () => null };
  const factory = new Function(
    "window", "navigator", "document", "URL", "File", "setTimeout",
    `${DOWNLOAD_CLIENT_JS}\nreturn { ownerzSaveBlob, ownerzPrepareDownload, ownerzIsMobileOrInAppBrowser };`,
  );
  const api = factory(
    windowObj,
    { userAgent, ...nav },
    document,
    {
      createObjectURL: () => `blob:ownerz-${++counter}`,
      revokeObjectURL: (url: string) => revoked.push(url),
    },
    class FakeFile { constructor(public parts: unknown[], public name: string, public opts: unknown) {} },
    (fn: () => void) => { fn(); return 0; },
  );
  return { api, document, revoked };
}

describe("file downloads in mobile / in-app browsers", () => {
  it("mobile: leaves a visible Save file link instead of only a programmatic click", () => {
    const { api, revoked } = loadHelper("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Ready");
    const mount = new FakeElement();
    const blob = { type: "application/pdf" };
    const prepared = api.ownerzSaveBlob(blob, "report/final.pdf", mount);
    expect(prepared.mobile).toBe(true);
    expect(prepared.name).toBe("report_final.pdf");
    expect(mount.children).toHaveLength(1);
    const link = mount.children[0];
    expect(link.textContent).toBe("Save file: report_final.pdf");
    expect(link.href).toMatch(/^blob:/);
    expect(link.download).toBe("report_final.pdf");
    expect(link.target).toBe("_blank");
    // No short-timer revoke: the blob stays alive for the tap.
    expect(revoked).toEqual([]);
  });

  it("mobile tap uses the share sheet (Save to Files) when available", async () => {
    const shared: any[] = [];
    const { api } = loadHelper("Mozilla/5.0 (Linux; Android 15) Mobile", {
      canShare: () => true,
      share: async (data: any) => { shared.push(data); },
    });
    const mount = new FakeElement();
    api.ownerzPrepareDownload({ type: "text/plain" }, "notes.txt", mount);
    let prevented = false;
    mount.children[0].listeners.click({ preventDefault: () => { prevented = true; } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(prevented).toBe(true);
    expect(shared).toHaveLength(1);
    expect(shared[0].files[0].name).toBe("notes.txt");
  });

  it("desktop: attached anchor is clicked immediately, link remains as fallback", () => {
    const { api } = loadHelper("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    const mount = new FakeElement();
    const prepared = api.ownerzSaveBlob({ type: "application/json" }, "ownerz-balance.json", mount);
    expect(prepared.mobile).toBe(false);
    expect(mount.children[0].clicks).toBe(1);
  });

  it("all three download surfaces use the shared helper, none fire detached blob clicks", () => {
    for (const file of ["src/app-client.js", "src/paid-file-unlock.ts", "src/channel-client.js"]) {
      const source = readFileSync(file, "utf8");
      if (!file.endsWith("-client.js")) expect(source, file).toContain("DOWNLOAD_CLIENT_JS");
      expect(source, file).toContain("ownerzSaveBlob");
      expect(source, file).not.toMatch(/setTimeout\(\(\) ?=> ?URL\.revokeObjectURL\(a\.href\), ?5000\)/);
    }
    const app = appPage("https://ownerz.example") + APP_CLIENT_JS;
    expect(app).toContain('id="downloadMount"');
    expect(app).toContain("ownerzSaveBlob(blob, download.name");
    // A stale save link must not survive a tool switch / new result.
    expect(app).toContain('$("#downloadMount").innerHTML = "";');
  });

  it("server exports carry Content-Disposition filenames", () => {
    const source = readFileSync("src/index.ts", "utf8");
    expect(source).toContain('attachment; filename="ownerz-evidence-export.json"');
    expect(source).toContain('attachment; filename="ownerz-export-manifest.json"');
  });

  it("paid unlock no longer claims the file downloaded before the user saves it", () => {
    const source = readFileSync("src/paid-file-unlock.ts", "utf8");
    expect(source).not.toContain("Unlocked and downloaded");
    expect(source).toContain("Tap Save file above to save it");
    expect(source).toContain('id="downloadMount"');
  });
});
