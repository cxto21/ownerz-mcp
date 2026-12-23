import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The Worker bundle aliases zod/zod-v4 and @pdf-lib/standard-fonts
// to the slim shims in bundle/ (see wrangler.jsonc) to stay under
// the deploy size limit. The shims deliberately omit every zod
// locale except English and every standard font except Helvetica,
// Helvetica-Bold, and Courier. These guards fail loudly if src/
// starts depending on something the shims do not bundle, instead
// of letting the deployed Worker break at runtime while tests
// (which use the real packages) stay green.

function srcFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    if (entry.isDirectory()) return srcFiles(url);
    return entry.name.endsWith(".ts") ? [url] : [];
  });
}

const sources = srcFiles(new URL("../src/", import.meta.url)).map((url) => ({
  path: url.pathname,
  text: readFileSync(url, "utf8"),
}));

describe("bundle-slim aliases", () => {
  it("only embeds standard fonts bundled by bundle/standard-fonts-slim.js", () => {
    const bundled = new Set(["Helvetica", "HelveticaBold", "Courier"]);
    for (const { path, text } of sources) {
      for (const match of text.matchAll(/StandardFonts\.([A-Za-z]+)/g)) {
        expect(bundled.has(match[1]), `${path} uses StandardFonts.${match[1]}`).toBe(true);
      }
      // A raw font-name string passed to embedFont would bypass the
      // enum check above and hit the shim's not-bundled error.
      expect(text, path).not.toMatch(/embedFont\(\s*["'`]/);
      expect(text, path).not.toContain("embedStandardFont");
    }
  });

  it("never reads zod locales, which the bundle shim omits except English", () => {
    for (const { path, text } of sources) {
      expect(text, path).not.toMatch(/\.locales\b/);
      expect(text, path).not.toMatch(/from\s+["']zod\/v4\/locales\/(?!en["'])/);
      expect(text, path).not.toMatch(/from\s+["']zod\/locales/);
    }
  });

  it("never embeds PNGs or converts JSON Schema back to zod (stubbed in bundle)", () => {
    for (const { path, text } of sources) {
      expect(text, path).not.toContain("embedPng");
      expect(text, path).not.toContain("fromJSONSchema");
    }
  });

  it("keeps the alias map in both wrangler configs", () => {
    for (const name of ["wrangler.jsonc", "wrangler.example.jsonc"]) {
      const config = readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
      expect(config, name).toContain('"zod/v4": "./bundle/zod-v4-slim.js"');
      expect(config, name).toContain('"zod": "./bundle/zod-slim.js"');
      expect(config, name).toContain(
        '"@pdf-lib/standard-fonts": "./bundle/standard-fonts-slim.js"',
      );
      expect(config, name).toContain('"@pdf-lib/upng": "./bundle/upng-slim.js"');
    }
  });
});
