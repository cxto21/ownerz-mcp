// Mirror of node_modules/zod/v4/core/index.js with `locales`
// limited to English. zod's classic entry re-exports this module
// as the `core` namespace, and core/index.js in turn re-exports
// every locale; a namespace re-export defeats tree-shaking, so
// all ~63 locales (~267 KB minified) would ship in the Worker.
// See zod-v4-exports.js for the full rationale. Keep this list in
// sync with core/index.js when zod is upgraded; the export-surface
// comparison in the bundle-slim work fails on drift.
import en from "../node_modules/zod/v4/locales/en.js";

export * from "../node_modules/zod/v4/core/core.js";
export * from "../node_modules/zod/v4/core/parse.js";
export * from "../node_modules/zod/v4/core/errors.js";
export * from "../node_modules/zod/v4/core/schemas.js";
export * from "../node_modules/zod/v4/core/memoizer.js";
export * from "../node_modules/zod/v4/core/checks.js";
export * from "../node_modules/zod/v4/core/versions.js";
export * as util from "../node_modules/zod/v4/core/util.js";
export { toZod } from "../node_modules/zod/v4/core/util.js";
export * as regexes from "../node_modules/zod/v4/core/regexes.js";
export const locales = { en };
export * from "../node_modules/zod/v4/core/registries.js";
export * from "../node_modules/zod/v4/core/doc.js";
export * from "../node_modules/zod/v4/core/compile.js";
export * from "../node_modules/zod/v4/core/api.js";
export * from "../node_modules/zod/v4/core/to-json-schema.js";
export { toJSONSchema } from "../node_modules/zod/v4/core/json-schema-processors.js";
export { JSONSchemaGenerator } from "../node_modules/zod/v4/core/json-schema-generator.js";
export * as JSONSchema from "../node_modules/zod/v4/core/json-schema.js";
