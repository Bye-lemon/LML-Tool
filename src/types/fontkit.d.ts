/** Narrow adapter for the pinned fontkit 2.0.4 API used by the lab. */
declare module "fontkit" {
  export interface Font {
    type: string;
    familyName: string | null;
    subfamilyName: string | null;
    fullName: string | null;
    postscriptName: string | null;
    version: string | null;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    lineGap: number;
    numGlyphs: number;
    characterSet: number[];
    bbox: { minX: number; minY: number; maxX: number; maxY: number };
    variationAxes: Record<string, { min: number; default: number; max: number }>;
    directory: { tables: Record<string, { length: number; transformLength?: number }> };
    _getTableStream(tag: string): { pos: number; readBuffer(size: number): Uint8Array } | null;
    hasGlyphForCodePoint(codepoint: number): boolean;
    layout(
      text: string,
      features?: Record<string, boolean>,
      script?: string,
      language?: string,
      direction?: string,
    ): {
      glyphs: {
        id: number;
        path: { toSVG(): string };
        bbox: { minX: number; minY: number; maxX: number; maxY: number };
      }[];
      positions: { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[];
    };
  }
  export function create(buffer: Uint8Array): Font | { fonts: Font[] };
}
