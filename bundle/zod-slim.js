// Alias target for "zod" in the Worker bundle. Mirrors
// node_modules/zod/index.js (every v4 classic external export plus
// the namespace as `z` and default), backed by the locale-slimmed
// export list. See zod-v4-exports.js.
import * as z from "./zod-v4-exports.js";

export * from "./zod-v4-exports.js";
export { z, z as default };
