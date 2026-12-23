// Bundle-size shim: Ownerz never embeds PNGs into PDFs (no embedPng
// call in src/), so pdf-lib's UPNG decoder is stubbed out of the
// Worker bundle. Guarded by tests/bundle-slim.test.ts.
const unavailable = () => { throw new Error("PNG embedding is not bundled in Ownerz"); };
export default { decode: unavailable, toRGBA8: unavailable, encode: unavailable };
