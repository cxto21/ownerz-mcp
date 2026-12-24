import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The Worker entrypoint exports a Durable Object class built on
// cloudflare:workers, which does not exist under Node. Alias it to a
// minimal stub so tests can import src/index.ts and src/blind-relay-do.ts.
export default defineConfig({
  test: {
    // Package tests use node:test and run via npm run test:packages.
    exclude: ["**/node_modules/**", "packages/**"],
  },
  resolve: {
    alias: {
      "cloudflare:workers": fileURLToPath(
        new URL("./tests/stubs/cloudflare-workers.ts", import.meta.url),
      ),
    },
  },
});
