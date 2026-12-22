// Alias target for "zod/v4" in the Worker bundle. Mirrors
// node_modules/zod/v4/index.js (which re-exports classic/index.js:
// every external export plus the namespace as `z` and default),
// backed by the locale-slimmed export list. See zod-v4-exports.js.
import * as z4 from "./zod-v4-exports.js";

export * from "./zod-v4-exports.js";
export { z4 as z, z4 as default };
