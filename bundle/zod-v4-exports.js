// Bundle-size shim for zod's v4 entry point, wired through the
// "alias" map in wrangler.jsonc (Worker bundle only; tests and
// typechecking still use the real package).
//
// Why: @modelcontextprotocol/server does `import * as z from
// "zod/v4"`, and a namespace import defeats tree-shaking, so every
// zod locale ships in the Worker (~267 KB minified) even though
// nothing in this codebase or the bundled MCP SDK reads z.locales
// and zod's own default error messages use the English locale,
// which classic/schemas.js already imports directly.
//
// This file mirrors node_modules/zod/v4/classic/external.js export
// for export, with one change: `locales` contains only `en`
// instead of every locale. If code ever needs another locale,
// import it explicitly from "zod/v4/locales/<name>" (that specifier
// is not aliased) or extend the object below. The guard test in
// tests/bundle-slim.test.ts fails if src/ starts using z.locales.
import en from "../node_modules/zod/v4/locales/en.js";

// Not "../node_modules/zod/v4/core/index.js": that module also
// re-exports every locale as core.locales. See zod-core-exports.js.
export * as core from "./zod-core-exports.js";
export * from "../node_modules/zod/v4/classic/schemas.js";
export * from "../node_modules/zod/v4/classic/checks.js";
export * from "../node_modules/zod/v4/classic/errors.js";
export * from "../node_modules/zod/v4/classic/parse.js";
export * from "../node_modules/zod/v4/classic/compat.js";
export {
  globalRegistry,
  registry,
  config,
  memoizer,
  $output,
  $input,
  $brand,
  clone,
  regexes,
  treeifyError,
  prettifyError,
  formatError,
  flattenError,
  TimePrecision,
  util,
  NEVER,
  INVALID,
  toZod,
  compile,
  withParser,
  ZodCompileAsyncError,
  ZodCompileUnsupportedError,
  getDiscriminatedOption,
} from "./zod-core-exports.js";
export { toJSONSchema } from "../node_modules/zod/v4/core/json-schema-processors.js";
export const fromJSONSchema = () => { throw new Error("fromJSONSchema is not bundled in Ownerz"); };
export { deepPartial } from "../node_modules/zod/v4/classic/deep-partial.js";
// Types and values both, from one module (mirrors upstream).
export { input, output } from "../node_modules/zod/v4/classic/in-out.js";
export const locales = { en };
// iso must be exported from top-level (mirrors upstream).
export {
  ZodISODateTime,
  ZodISODate,
  ZodISOTime,
  ZodISODuration,
} from "../node_modules/zod/v4/classic/iso.js";
export * as iso from "../node_modules/zod/v4/classic/iso.js";
export * as coerce from "../node_modules/zod/v4/classic/coerce.js";
