/** Narrow adapter for the pinned fontkit 3.0.0 API used by the lab. */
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

/** Aggregation-free entry: the lab registers only the formats and shapers it needs. */
declare module "fontkit/core" {
  export function create(buffer: Uint8Array): import("fontkit").Font | { fonts: import("fontkit").Font[] };
  export function registerFormat(format: { probe(buffer: Uint8Array): boolean }): void;
  export function registerShaper(shaper: { scripts: readonly string[] }): void;
}

declare module "fontkit/formats/TTFFont" {
  export const TTFFont: { probe(buffer: Uint8Array): boolean };
}

declare module "fontkit/formats/WOFFFont" {
  export const WOFFFont: { probe(buffer: Uint8Array): boolean };
}

declare module "fontkit/formats/WOFF2Font" {
  export const WOFF2Font: { probe(buffer: Uint8Array): boolean };
}

declare module "fontkit/formats/TrueTypeCollection" {
  export const TrueTypeCollection: { probe(buffer: Uint8Array): boolean };
}

/** Korean belongs to the lab's CJK slot, so keep its shaper; other scripts fall back to the default. */
declare module "fontkit/shapers/HangulShaper" {
  export const HangulShaper: { scripts: readonly string[] };
}
