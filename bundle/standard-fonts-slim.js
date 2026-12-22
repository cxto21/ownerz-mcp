// Bundle-size shim for @pdf-lib/standard-fonts, wired through the
// "alias" map in wrangler.jsonc (Worker bundle only; tests and
// typechecking still use the real package).
//
// Why: pdf-lib's StandardFontEmbedder imports the whole package,
// whose Font.js statically imports the compressed AFM metrics for
// all 14 standard fonts (~128 KB minified). Ownerz only ever embeds
// Helvetica, Helvetica-Bold, and Courier (text_to_pdf and
// markdown_to_pdf; guarded by tests/bundle-slim.test.ts), so the
// other 11 fonts' metrics are dead weight in the Worker.
//
// Encodings and the FontNames enum are re-exported complete and
// unchanged, so pdf-lib's font-name validation behaves identically.
// Font.load below is upstream's implementation verbatim, limited
// to the three bundled fonts; asking for any other standard font
// throws instead of silently producing a wrong PDF. To bundle
// another font, add its compressed JSON import and map entry here.
import { decompressJson } from "../node_modules/@pdf-lib/standard-fonts/es/utils.js";
import CourierCompressed from "../node_modules/@pdf-lib/standard-fonts/es/Courier.compressed.json";
import HelveticaCompressed from "../node_modules/@pdf-lib/standard-fonts/es/Helvetica.compressed.json";
import HelveticaBoldCompressed from "../node_modules/@pdf-lib/standard-fonts/es/Helvetica-Bold.compressed.json";

export { Encodings } from "../node_modules/@pdf-lib/standard-fonts/es/Encoding.js";

export const FontNames = {
  Courier: "Courier",
  CourierBold: "Courier-Bold",
  CourierOblique: "Courier-Oblique",
  CourierBoldOblique: "Courier-BoldOblique",
  Helvetica: "Helvetica",
  HelveticaBold: "Helvetica-Bold",
  HelveticaOblique: "Helvetica-Oblique",
  HelveticaBoldOblique: "Helvetica-BoldOblique",
  TimesRoman: "Times-Roman",
  TimesRomanBold: "Times-Bold",
  TimesRomanItalic: "Times-Italic",
  TimesRomanBoldItalic: "Times-BoldItalic",
  Symbol: "Symbol",
  ZapfDingbats: "ZapfDingbats",
};

const compressedJsonForFontName = {
  Courier: CourierCompressed,
  Helvetica: HelveticaCompressed,
  "Helvetica-Bold": HelveticaBoldCompressed,
};

const fontCache = {};

export class Font {
  constructor() {
    this.getWidthOfGlyph = (glyphName) => this.CharWidths[glyphName];
    this.getXAxisKerningForPair = (leftGlyphName, rightGlyphName) =>
      (this.KernPairXAmounts[leftGlyphName] || {})[rightGlyphName];
  }

  static load(fontName) {
    const cachedFont = fontCache[fontName];
    if (cachedFont) return cachedFont;
    const compressed = compressedJsonForFontName[fontName];
    if (!compressed) {
      throw new Error(
        `Standard font "${fontName}" is not bundled in the Ownerz Worker ` +
          "(bundle/standard-fonts-slim.js bundles Helvetica, Helvetica-Bold, Courier)",
      );
    }
    const json = decompressJson(compressed);
    const font = Object.assign(new Font(), JSON.parse(json));
    font.CharWidths = font.CharMetrics.reduce((acc, metric) => {
      acc[metric.N] = metric.WX;
      return acc;
    }, {});
    font.KernPairXAmounts = font.KernPairs.reduce((acc, [name1, name2, width]) => {
      if (!acc[name1]) acc[name1] = {};
      acc[name1][name2] = width;
      return acc;
    }, {});
    fontCache[fontName] = font;
    return font;
  }
}
