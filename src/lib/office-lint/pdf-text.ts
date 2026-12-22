import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument as PdfLibDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFStream,
  decodePDFRawStream,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";
import { hasEncryptMarker } from "./pdf";

/** Axis-aligned rectangle in visual page coordinates (pt, origin top-left, y grows downward). */
export interface PdfBBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfTextRun {
  text: string;
  bbox: PdfBBox;
}

export interface PdfTextPage {
  page: number;
  runs: PdfTextRun[];
}

export interface PdfAnalyzedRun extends PdfTextRun {
  /** Drawing order inside the content stream (smaller = painted earlier). */
  order: number;
}

export interface PdfPaint {
  bbox: PdfBBox;
  opaque: boolean;
  order: number;
  kind: "fill" | "image";
}

export interface PdfPageAnalysis {
  page: number;
  /** Visual page width/height in points (after rotation). */
  width: number;
  height: number;
  runs: PdfAnalyzedRun[];
  paints: PdfPaint[];
}

/**
 * Area of the union of axis-aligned rectangles. Overlapping rectangles are counted once.
 * Rectangles with non-positive width or height contribute nothing.
 */
export function rectUnionArea(rects: PdfBBox[]): number {
  const valid = rects.filter((rect) => rect.width > 0 && rect.height > 0);
  if (valid.length === 0) return 0;
  const edges = Array.from(new Set(valid.flatMap((rect) => [rect.x, rect.x + rect.width]))).sort(
    (left, right) => left - right,
  );
  let area = 0;
  for (let index = 0; index + 1 < edges.length; index += 1) {
    const left = edges[index];
    const right = edges[index + 1];
    const width = right - left;
    if (width <= 0) continue;
    const spans: Array<[number, number]> = [];
    for (const rect of valid) {
      if (rect.x <= left && rect.x + rect.width >= right) spans.push([rect.y, rect.y + rect.height]);
    }
    if (spans.length === 0) continue;
    spans.sort((first, second) => first[0] - second[0]);
    let coveredHeight = 0;
    let start = spans[0][0];
    let end = spans[0][1];
    for (let spanIndex = 1; spanIndex < spans.length; spanIndex += 1) {
      const [spanStart, spanEnd] = spans[spanIndex];
      if (spanStart > end) {
        coveredHeight += end - start;
        start = spanStart;
        end = spanEnd;
      } else if (spanEnd > end) {
        end = spanEnd;
      }
    }
    coveredHeight += end - start;
    area += width * coveredHeight;
  }
  return area;
}

type Matrix = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];
const MAX_FORM_DEPTH = 8;
const MAX_BFRANGE_SPAN = 65536;
const DEFAULT_FONT_SIZE = 12;
const FONT_ASCENT_RATIO = 0.8;
const OPAQUE_THRESHOLD = 0.99;

function cloneMatrix(matrix: Matrix): Matrix {
  return [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5]];
}

/** Row-vector PDF matrix composition: apply `first`, then `second`. */
function multiply(first: Matrix, second: Matrix): Matrix {
  return [
    first[0] * second[0] + first[1] * second[2],
    first[0] * second[1] + first[1] * second[3],
    first[2] * second[0] + first[3] * second[2],
    first[2] * second[1] + first[3] * second[3],
    first[4] * second[0] + first[5] * second[2] + second[4],
    first[4] * second[1] + first[5] * second[3] + second[5],
  ];
}

function translation(tx: number, ty: number): Matrix {
  return [1, 0, 0, 1, tx, ty];
}

function applyMatrix(matrix: Matrix, x: number, y: number): [number, number] {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

function resolveObject(context: PDFContext, value: PDFObject | undefined): PDFObject | undefined {
  if (value === undefined) return undefined;
  try {
    return context.lookup(value);
  } catch {
    return undefined;
  }
}

function asDict(context: PDFContext, value: PDFObject | undefined): PDFDict | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFDict ? resolved : undefined;
}

function asArray(context: PDFContext, value: PDFObject | undefined): PDFArray | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFArray ? resolved : undefined;
}

function asName(context: PDFContext, value: PDFObject | undefined): string | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFName ? resolved.decodeText() : undefined;
}

function asNumber(context: PDFContext, value: PDFObject | undefined): number | undefined {
  const resolved = resolveObject(context, value);
  if (resolved instanceof PDFNumber) return resolved.asNumber();
  return undefined;
}

function asStream(context: PDFContext, value: PDFObject | undefined): PDFStream | undefined {
  const resolved = resolveObject(context, value);
  return resolved instanceof PDFStream ? resolved : undefined;
}

function decodeStreamContents(stream: PDFStream): Uint8Array | undefined {
  try {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
    if (stream instanceof PDFContentStream) return stream.getUnencodedContents();
  } catch {
    return undefined;
  }
  return undefined;
}

function latin1(bytes: Uint8Array): string {
  let result = "";
  const chunk = 8192;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const end = Math.min(bytes.length, offset + chunk);
    let part = "";
    for (let index = offset; index < end; index += 1) part += String.fromCharCode(bytes[index]);
    result += part;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Tokenizer for PDF content streams
// ---------------------------------------------------------------------------

type ContentToken =
  | { type: "number"; value: number }
  | { type: "string"; value: Uint8Array }
  | { type: "name"; value: string }
  | { type: "array"; value: ContentToken[] }
  | { type: "dict" }
  | { type: "literal" }
  | { type: "operator"; value: string }
  | { type: "close-array" };

function isWhitespaceByte(byte: number): boolean {
  return byte === 0x00 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20;
}

function isDelimiterByte(byte: number): boolean {
  return (
    byte === 0x28 ||
    byte === 0x29 ||
    byte === 0x3c ||
    byte === 0x3e ||
    byte === 0x5b ||
    byte === 0x5d ||
    byte === 0x7b ||
    byte === 0x7d ||
    byte === 0x2f ||
    byte === 0x25
  );
}

function skipWhitespaceAndComments(bytes: Uint8Array, start: number): number {
  let position = start;
  while (position < bytes.length) {
    const byte = bytes[position];
    if (isWhitespaceByte(byte)) {
      position += 1;
      continue;
    }
    if (byte === 0x25) {
      while (position < bytes.length && bytes[position] !== 0x0a && bytes[position] !== 0x0d) position += 1;
      continue;
    }
    break;
  }
  return position;
}

function readLiteralString(bytes: Uint8Array, start: number): { token: ContentToken; position: number } {
  // `start` points just after the opening "(".
  const out: number[] = [];
  let depth = 1;
  let position = start;
  while (position < bytes.length) {
    const byte = bytes[position];
    position += 1;
    if (byte === 0x5c) {
      if (position >= bytes.length) break;
      const escaped = bytes[position];
      position += 1;
      if (escaped === 0x6e) out.push(0x0a);
      else if (escaped === 0x72) out.push(0x0d);
      else if (escaped === 0x74) out.push(0x09);
      else if (escaped === 0x62) out.push(0x08);
      else if (escaped === 0x66) out.push(0x0c);
      else if (escaped === 0x28 || escaped === 0x29 || escaped === 0x5c) out.push(escaped);
      else if (escaped >= 0x30 && escaped <= 0x37) {
        let value = escaped - 0x30;
        for (let count = 0; count < 2 && position < bytes.length; count += 1) {
          const digit = bytes[position];
          if (digit < 0x30 || digit > 0x37) break;
          value = value * 8 + (digit - 0x30);
          position += 1;
        }
        out.push(value & 0xff);
      } else if (escaped === 0x0d) {
        if (bytes[position] === 0x0a) position += 1;
      } else if (escaped === 0x0a) {
        // Line continuation: no output.
      } else {
        out.push(escaped);
      }
      continue;
    }
    if (byte === 0x28) {
      depth += 1;
      out.push(byte);
      continue;
    }
    if (byte === 0x29) {
      depth -= 1;
      if (depth === 0) break;
      out.push(byte);
      continue;
    }
    out.push(byte);
  }
  return { token: { type: "string", value: Uint8Array.from(out) }, position };
}

function readHexString(bytes: Uint8Array, start: number): { token: ContentToken; position: number } {
  // `start` points just after the opening "<".
  let digits = "";
  let position = start;
  while (position < bytes.length && bytes[position] !== 0x3e) {
    const byte = bytes[position];
    position += 1;
    if ((byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66)) {
      digits += String.fromCharCode(byte);
    }
  }
  if (position < bytes.length && bytes[position] === 0x3e) position += 1;
  if (digits.length % 2 === 1) digits += "0";
  const out = new Uint8Array(digits.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = parseInt(digits.slice(index * 2, index * 2 + 2), 16);
  }
  return { token: { type: "string", value: out }, position };
}

function skipDictionary(bytes: Uint8Array, start: number): { token: ContentToken; position: number } {
  // `start` points just after "<<".
  let depth = 1;
  let position = start;
  while (position < bytes.length && depth > 0) {
    const byte = bytes[position];
    if (byte === 0x25) {
      while (position < bytes.length && bytes[position] !== 0x0a && bytes[position] !== 0x0d) position += 1;
      continue;
    }
    if (byte === 0x28) {
      const parsed = readLiteralString(bytes, position + 1);
      position = parsed.position;
      continue;
    }
    if (byte === 0x3c && bytes[position + 1] === 0x3c) {
      depth += 1;
      position += 2;
      continue;
    }
    if (byte === 0x3e && bytes[position + 1] === 0x3e) {
      depth -= 1;
      position += 2;
      continue;
    }
    position += 1;
  }
  return { token: { type: "dict" }, position };
}

function readName(bytes: Uint8Array, start: number): { token: ContentToken; position: number } {
  let position = start;
  let value = "";
  while (position < bytes.length && !isWhitespaceByte(bytes[position]) && !isDelimiterByte(bytes[position])) {
    const byte = bytes[position];
    if (byte === 0x23 && position + 2 < bytes.length) {
      const hex = String.fromCharCode(bytes[position + 1], bytes[position + 2]);
      const decoded = parseInt(hex, 16);
      if (!Number.isNaN(decoded)) {
        value += String.fromCharCode(decoded);
        position += 3;
        continue;
      }
    }
    value += String.fromCharCode(byte);
    position += 1;
  }
  return { token: { type: "name", value }, position };
}

function readToken(bytes: Uint8Array, start: number): { token: ContentToken; position: number } | undefined {
  const position = skipWhitespaceAndComments(bytes, start);
  if (position >= bytes.length) return undefined;
  const byte = bytes[position];

  if (byte === 0x28) return readLiteralString(bytes, position + 1);
  if (byte === 0x3c) {
    if (bytes[position + 1] === 0x3c) return skipDictionary(bytes, position + 2);
    return readHexString(bytes, position + 1);
  }
  if (byte === 0x3e) {
    const step = bytes[position + 1] === 0x3e ? 2 : 1;
    return { token: { type: "literal" }, position: position + step };
  }
  if (byte === 0x5b) {
    let cursor = position + 1;
    let current: { token: ContentToken; position: number } | undefined;
    const items: ContentToken[] = [];
    for (;;) {
      current = readToken(bytes, cursor);
      if (!current) break;
      cursor = current.position;
      if (current.token.type === "close-array") break;
      items.push(current.token);
    }
    return { token: { type: "array", value: items }, position: cursor };
  }
  if (byte === 0x5d) return { token: { type: "close-array" }, position: position + 1 };
  if (byte === 0x7b || byte === 0x7d || byte === 0x29) {
    return { token: { type: "literal" }, position: position + 1 };
  }
  if (byte === 0x2f) return readName(bytes, position + 1);

  let cursor = position;
  while (cursor < bytes.length && !isWhitespaceByte(bytes[cursor]) && !isDelimiterByte(bytes[cursor])) cursor += 1;
  if (cursor === position) return { token: { type: "literal" }, position: position + 1 };
  const word = latin1(bytes.subarray(position, cursor));
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
    return { token: { type: "number", value: Number.parseFloat(word) }, position: cursor };
  }
  if (word === "true" || word === "false" || word === "null") {
    return { token: { type: "literal" }, position: cursor };
  }
  return { token: { type: "operator", value: word }, position: cursor };
}

// ---------------------------------------------------------------------------
// ToUnicode CMap + font decoding
// ---------------------------------------------------------------------------

interface CMapRange {
  length: number;
  low: number;
  high: number;
}

interface ParsedCMap {
  map: Map<number, string>;
  ranges: CMapRange[];
}

function hexToUnicodeString(hex: string): string {
  let result = "";
  for (let index = 0; index + 4 <= hex.length; index += 4) {
    result += String.fromCharCode(parseInt(hex.slice(index, index + 4), 16));
  }
  return result;
}

function incrementUnicode(base: string, offset: number): string {
  if (!base) return "";
  const units: number[] = [];
  for (let index = 0; index < base.length; index += 1) units.push(base.charCodeAt(index));
  units[units.length - 1] += offset;
  return String.fromCharCode(...units);
}

function parseCMap(bytes: Uint8Array): ParsedCMap {
  const text = latin1(bytes);
  const map = new Map<number, string>();
  const ranges: CMapRange[] = [];

  const codeSpaceBlocks = text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g);
  for (const block of codeSpaceBlocks) {
    const body = block[1];
    for (const pair of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const length = Math.max(1, Math.floor(pair[1].length / 2));
      ranges.push({ length, low: parseInt(pair[1], 16), high: parseInt(pair[2], 16) });
    }
  }

  const charBlocks = text.matchAll(/\d+\s+beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of charBlocks) {
    const body = block[1];
    for (const pair of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) {
      map.set(parseInt(pair[1], 16), hexToUnicodeString(pair[2]));
    }
  }

  const rangeBlocks = text.matchAll(/\d+\s+beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of rangeBlocks) {
    const body = block[1];
    const itemPattern = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]*)>|\[([^\]]*)\])/g;
    for (const item of body.matchAll(itemPattern)) {
      const low = parseInt(item[1], 16);
      const high = parseInt(item[2], 16);
      if (!(high >= low)) continue;
      const count = Math.min(high - low + 1, MAX_BFRANGE_SPAN);
      if (item[3] !== undefined) {
        const base = hexToUnicodeString(item[3]);
        for (let offset = 0; offset < count; offset += 1) {
          map.set(low + offset, incrementUnicode(base, offset));
        }
      } else if (item[4] !== undefined) {
        const hexes = item[4].match(/<([0-9A-Fa-f]*)>/g) ?? [];
        for (let offset = 0; offset < count && offset < hexes.length; offset += 1) {
          map.set(low + offset, hexToUnicodeString(hexes[offset].slice(1, -1)));
        }
      }
    }
  }

  return { map, ranges };
}

function readCode(bytes: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let index = 0; index < length && offset + index < bytes.length; index += 1) {
    value = value * 256 + bytes[offset + index];
  }
  return value;
}

function matchCodespace(
  bytes: Uint8Array,
  offset: number,
  ranges: CMapRange[],
): { code: number; length: number } | undefined {
  const lengths = Array.from(new Set(ranges.map((range) => range.length))).sort((left, right) => left - right);
  for (const length of lengths) {
    if (offset + length > bytes.length) continue;
    const code = readCode(bytes, offset, length);
    if (ranges.some((range) => range.length === length && code >= range.low && code <= range.high)) {
      return { code, length };
    }
  }
  return undefined;
}

const CP1252_MAP: Record<number, string> = {
  0x80: "\u20AC",
  0x82: "\u201A",
  0x83: "\u0192",
  0x84: "\u201E",
  0x85: "\u2026",
  0x86: "\u2020",
  0x87: "\u2021",
  0x88: "\u02C6",
  0x89: "\u2030",
  0x8a: "\u0160",
  0x8b: "\u2039",
  0x8c: "\u0152",
  0x8e: "\u017D",
  0x91: "\u2018",
  0x92: "\u2019",
  0x93: "\u201C",
  0x94: "\u201D",
  0x95: "\u2022",
  0x96: "\u2013",
  0x97: "\u2014",
  0x98: "\u02DC",
  0x99: "\u2122",
  0x9a: "\u0161",
  0x9b: "\u203A",
  0x9c: "\u0153",
  0x9e: "\u017E",
  0x9f: "\u0178",
};

const MAC_ROMAN_HIGH: string[] = [
  "\u00C4",
  "\u00C5",
  "\u00C7",
  "\u00C9",
  "\u00D1",
  "\u00D6",
  "\u00DC",
  "\u00E1",
  "\u00E0",
  "\u00E2",
  "\u00E4",
  "\u00E3",
  "\u00E5",
  "\u00E7",
  "\u00E9",
  "\u00E8",
  "\u00EA",
  "\u00EB",
  "\u00ED",
  "\u00EC",
  "\u00EE",
  "\u00EF",
  "\u00F1",
  "\u00F3",
  "\u00F2",
  "\u00F4",
  "\u00F6",
  "\u00F5",
  "\u00FA",
  "\u00F9",
  "\u00FB",
  "\u00FC",
  "\u2020",
  "\u00B0",
  "\u00A2",
  "\u00A3",
  "\u00A7",
  "\u2022",
  "\u00B6",
  "\u00DF",
  "\u00AE",
  "\u00A9",
  "\u2122",
  "\u00B4",
  "\u00A8",
  "\u2260",
  "\u00C6",
  "\u00D8",
  "\u221E",
  "\u00B1",
  "\u2264",
  "\u2265",
  "\u00A5",
  "\u00B5",
  "\u2202",
  "\u2211",
  "\u220F",
  "\u03C0",
  "\u222B",
  "\u00AA",
  "\u00BA",
  "\u03A9",
  "\u00E6",
  "\u00F8",
  "\u00BF",
  "\u00A1",
  "\u00AC",
  "\u221A",
  "\u0192",
  "\u2248",
  "\u2206",
  "\u00AB",
  "\u00BB",
  "\u2026",
  "\u00A0",
  "\u00C0",
  "\u00C3",
  "\u00D5",
  "\u0152",
  "\u0153",
  "\u2013",
  "\u2014",
  "\u201C",
  "\u201D",
  "\u2018",
  "\u2019",
  "\u00F7",
  "\u25CA",
  "\u00FF",
  "\u0178",
  "\u2044",
  "\u20AC",
  "\u2039",
  "\u203A",
  "\uFB01",
  "\uFB02",
  "\u2021",
  "\u00B7",
  "\u201A",
  "\u201E",
  "\u2030",
  "\u00C2",
  "\u00CA",
  "\u00C1",
  "\u00CB",
  "\u00C8",
  "\u00CD",
  "\u00CE",
  "\u00CF",
  "\u00CC",
  "\u00D3",
  "\u00D4",
  "",
  "\u00D2",
  "\u00DA",
  "\u00DB",
  "\u00D9",
  "\u0131",
  "\u02C6",
  "\u02DC",
  "\u00AF",
  "\u02D8",
  "\u02D9",
  "\u02DA",
  "\u00B8",
  "\u02DD",
  "\u02DB",
  "\u02C7",
];

const STANDARD_ENCODING_HIGH: Record<number, string> = {
  0xa1: "\u00A1",
  0xa2: "\u00A2",
  0xa3: "\u00A3",
  0xa4: "\u2044",
  0xa5: "\u00A5",
  0xa6: "\u0192",
  0xa7: "\u00A7",
  0xa8: "\u00A4",
  0xa9: "\u0027",
  0xaa: "\u201C",
  0xab: "\u00AB",
  0xac: "\u2039",
  0xad: "\u203A",
  0xae: "\uFB01",
  0xaf: "\uFB02",
  0xb1: "\u2013",
  0xb2: "\u2020",
  0xb3: "\u2021",
  0xb4: "\u00B7",
  0xb6: "\u00B6",
  0xb7: "\u2022",
  0xb8: "\u201A",
  0xb9: "\u201E",
  0xba: "\u201D",
  0xbb: "\u00BB",
  0xbc: "\u2026",
  0xbd: "\u2030",
  0xbf: "\u00BF",
  0xc1: "\u0060",
  0xc2: "\u00B4",
  0xc3: "\u02C6",
  0xc4: "\u02DC",
  0xc5: "\u00AF",
  0xc6: "\u02D8",
  0xc7: "\u02D9",
  0xc8: "\u00A8",
  0xca: "\u02DA",
  0xcb: "\u00B8",
  0xcd: "\u02DD",
  0xce: "\u02DB",
  0xcf: "\u02C7",
  0xd0: "\u2014",
  0xe1: "\u00C6",
  0xe3: "\u00AA",
  0xe8: "\u0141",
  0xe9: "\u00D8",
  0xea: "\u0152",
  0xeb: "\u00BA",
  0xf1: "\u00E6",
  0xf5: "\u0131",
  0xf8: "\u0142",
  0xf9: "\u00F8",
  0xfa: "\u0153",
  0xfb: "\u00DF",
};

const PDF_DOC_ENCODING_LOW: Record<number, string> = {
  0x18: "\u02D8",
  0x19: "\u02C7",
  0x1a: "\u02C6",
  0x1b: "\u02D9",
  0x1c: "\u02DD",
  0x1d: "\u02DB",
  0x1e: "\u02DA",
  0x1f: "\u02DC",
  0x80: "\u2022",
  0x81: "\u2020",
  0x82: "\u2021",
  0x83: "\u2026",
  0x84: "\u2014",
  0x85: "\u2013",
  0x86: "\u0192",
  0x87: "\u2044",
  0x88: "\u2039",
  0x89: "\u203A",
  0x8a: "\u2212",
  0x8b: "\u2030",
  0x8c: "\u201E",
  0x8d: "\u201C",
  0x8e: "\u201D",
  0x8f: "\u2018",
  0x90: "\u2019",
  0x91: "\u201A",
  0x92: "\u2122",
  0x93: "\uFB01",
  0x94: "\uFB02",
  0x95: "\u0141",
  0x96: "\u0152",
  0x97: "\u0160",
  0x98: "\u0178",
  0x99: "\u017D",
  0x9a: "\u0131",
  0x9b: "\u0142",
  0x9c: "\u0153",
  0x9d: "\u0161",
  0x9e: "\u017E",
};

const ASCII_GLYPH_NAMES: Record<string, string> = (() => {
  const names: Record<string, string> = {
    space: " ",
    exclam: "!",
    quotedbl: '"',
    numbersign: "#",
    dollar: "$",
    percent: "%",
    ampersand: "&",
    quotesingle: "'",
    parenleft: "(",
    parenright: ")",
    asterisk: "*",
    plus: "+",
    comma: ",",
    hyphen: "-",
    period: ".",
    slash: "/",
    colon: ":",
    semicolon: ";",
    less: "<",
    equal: "=",
    greater: ">",
    question: "?",
    at: "@",
    bracketleft: "[",
    backslash: "\\",
    bracketright: "]",
    asciicircum: "^",
    underscore: "_",
    grave: "`",
    braceleft: "{",
    bar: "|",
    braceright: "}",
    asciitilde: "~",
  };
  const digits = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  digits.forEach((name, index) => {
    names[name] = String(index);
  });
  for (let code = 0x41; code <= 0x5a; code += 1) names[String.fromCharCode(code)] = String.fromCharCode(code);
  for (let code = 0x61; code <= 0x7a; code += 1) names[String.fromCharCode(code)] = String.fromCharCode(code);
  return names;
})();

const LATIN1_GLYPH_NAMES = [
  "space",
  "exclamdown",
  "cent",
  "sterling",
  "currency",
  "yen",
  "brokenbar",
  "section",
  "dieresis",
  "copyright",
  "ordfeminine",
  "guillemotleft",
  "logicalnot",
  "sfthyphen",
  "registered",
  "macron",
  "degree",
  "plusminus",
  "twosuperior",
  "threesuperior",
  "acute",
  "mu",
  "paragraph",
  "periodcentered",
  "cedilla",
  "onesuperior",
  "ordmasculine",
  "guillemotright",
  "onequarter",
  "onehalf",
  "threequarters",
  "questiondown",
  "Agrave",
  "Aacute",
  "Acircumflex",
  "Atilde",
  "Adieresis",
  "Aring",
  "AE",
  "Ccedilla",
  "Egrave",
  "Eacute",
  "Ecircumflex",
  "Edieresis",
  "Igrave",
  "Iacute",
  "Icircumflex",
  "Idieresis",
  "Eth",
  "Ntilde",
  "Ograve",
  "Oacute",
  "Ocircumflex",
  "Otilde",
  "Odieresis",
  "multiply",
  "Oslash",
  "Ugrave",
  "Uacute",
  "Ucircumflex",
  "Udieresis",
  "Yacute",
  "Thorn",
  "germandbls",
  "agrave",
  "aacute",
  "acircumflex",
  "atilde",
  "adieresis",
  "aring",
  "ae",
  "ccedilla",
  "egrave",
  "eacute",
  "ecircumflex",
  "edieresis",
  "igrave",
  "iacute",
  "icircumflex",
  "idieresis",
  "eth",
  "ntilde",
  "ograve",
  "oacute",
  "ocircumflex",
  "otilde",
  "odieresis",
  "divide",
  "oslash",
  "ugrave",
  "uacute",
  "ucircumflex",
  "udieresis",
  "yacute",
  "thorn",
  "ydieresis",
];

const EXTRA_GLYPH_NAMES: Record<string, string> = {
  quoteleft: "\u2018",
  quoteright: "\u2019",
  quotedblleft: "\u201C",
  quotedblright: "\u201D",
  quotesinglbase: "\u201A",
  quotedblbase: "\u201E",
  guilsinglleft: "\u2039",
  guilsinglright: "\u203A",
  dagger: "\u2020",
  daggerdbl: "\u2021",
  bullet: "\u2022",
  ellipsis: "\u2026",
  perthousand: "\u2030",
  emdash: "\u2014",
  endash: "\u2013",
  florin: "\u0192",
  fraction: "\u2044",
  trademark: "\u2122",
  minus: "\u2212",
  circumflex: "\u02C6",
  tilde: "\u02DC",
  Scaron: "\u0160",
  scaron: "\u0161",
  Zcaron: "\u017D",
  zcaron: "\u017E",
  Ydieresis: "\u0178",
  OE: "\u0152",
  oe: "\u0153",
  Lslash: "\u0141",
  lslash: "\u0142",
  dotlessi: "\u0131",
  Euro: "\u20AC",
  fi: "\uFB01",
  fl: "\uFB02",
  ff: "\uFB00",
  ffi: "\uFB03",
  ffl: "\uFB04",
  breve: "\u02D8",
  caron: "\u02C7",
  dotaccent: "\u02D9",
  hungarumlaut: "\u02DD",
  ogonek: "\u02DB",
  ring: "\u02DA",
  nbspace: "\u00A0",
  nonbreakingspace: "\u00A0",
  sfthyphen: "\u00AD",
  softhyphen: "\u00AD",
};

const GLYPH_NAME_CHARS: Map<string, string> = (() => {
  const map = new Map<string, string>();
  for (const [name, char] of Object.entries(ASCII_GLYPH_NAMES)) map.set(name, char);
  for (const [name, char] of Object.entries(EXTRA_GLYPH_NAMES)) map.set(name, char);
  LATIN1_GLYPH_NAMES.forEach((name, index) => {
    if (name === "space") return;
    map.set(name, String.fromCharCode(0xa0 + index));
  });
  return map;
})();

function glyphNameToChar(rawName: string): string | undefined {
  if (!rawName || rawName === ".notdef") return undefined;
  const direct = GLYPH_NAME_CHARS.get(rawName);
  if (direct !== undefined) return direct;
  const base = rawName.includes(".") ? rawName.slice(0, rawName.indexOf(".")) : rawName;
  if (base !== rawName) {
    const mapped = GLYPH_NAME_CHARS.get(base);
    if (mapped !== undefined) return mapped;
  }
  const uni = /^uni([0-9A-Fa-f]{4,})$/.exec(rawName);
  if (uni && uni[1].length % 4 === 0) {
    let result = "";
    for (let index = 0; index < uni[1].length; index += 4) {
      result += String.fromCharCode(parseInt(uni[1].slice(index, index + 4), 16));
    }
    return result;
  }
  const codePoint = /^u([0-9A-Fa-f]{4,6})$/.exec(rawName);
  if (codePoint) {
    const value = parseInt(codePoint[1], 16);
    if (value <= 0x10ffff) return String.fromCodePoint(value);
  }
  return undefined;
}

function makeAsciiBase(): Map<number, string> {
  const map = new Map<number, string>();
  for (let code = 0x20; code <= 0x7e; code += 1) map.set(code, String.fromCharCode(code));
  return map;
}

const ENCODING_TABLES: Record<string, Map<number, string>> = (() => {
  const winAnsi = makeAsciiBase();
  for (const [code, char] of Object.entries(CP1252_MAP)) winAnsi.set(Number(code), char);
  for (let code = 0xa0; code <= 0xff; code += 1) winAnsi.set(code, String.fromCharCode(code));

  const macRoman = makeAsciiBase();
  MAC_ROMAN_HIGH.forEach((char, index) => {
    if (char) macRoman.set(0x80 + index, char);
  });

  const standard = makeAsciiBase();
  standard.set(0x27, "\u2019");
  standard.set(0x60, "\u2018");
  for (const [code, char] of Object.entries(STANDARD_ENCODING_HIGH)) standard.set(Number(code), char);

  const pdfDoc = makeAsciiBase();
  for (const [code, char] of Object.entries(PDF_DOC_ENCODING_LOW)) pdfDoc.set(Number(code), char);
  pdfDoc.set(0xa0, "\u20AC");
  for (let code = 0xa1; code <= 0xff; code += 1) pdfDoc.set(code, String.fromCharCode(code));

  return {
    StandardEncoding: standard,
    WinAnsiEncoding: winAnsi,
    MacRomanEncoding: macRoman,
    PDFDocEncoding: pdfDoc,
  };
})();

function namedEncodingTable(name: string | undefined): Map<number, string> | undefined {
  if (!name) return undefined;
  return ENCODING_TABLES[name];
}

interface SimpleFontEncoding {
  table: Map<number, string> | undefined;
  differences: Map<number, string | null>;
}

function defaultSimpleEncodingName(subtype: string | undefined, baseFont: string | undefined): string | undefined {
  const fontName = baseFont?.includes("+") ? baseFont.slice(baseFont.indexOf("+") + 1) : baseFont;
  if (fontName === "Symbol" || fontName === "ZapfDingbats") return undefined;
  if (subtype === "TrueType") return "WinAnsiEncoding";
  return "StandardEncoding";
}

function parseSimpleFontEncoding(
  context: PDFContext,
  fontDict: PDFDict,
  subtype: string | undefined,
  baseFont: string | undefined,
): SimpleFontEncoding {
  const differences = new Map<number, string | null>();
  const entry = resolveObject(context, fontDict.get(PDFName.of("Encoding")));
  let baseName: string | undefined;
  if (entry instanceof PDFName) {
    baseName = entry.decodeText();
  } else if (entry instanceof PDFDict) {
    baseName = asName(context, entry.get(PDFName.of("BaseEncoding"))) ?? defaultSimpleEncodingName(subtype, baseFont);
    const array = asArray(context, entry.get(PDFName.of("Differences")));
    if (array) {
      let code = 0;
      for (let index = 0; index < array.size(); index += 1) {
        const item = resolveObject(context, array.get(index));
        if (item instanceof PDFNumber) {
          code = item.asNumber();
        } else if (item instanceof PDFName) {
          differences.set(code, glyphNameToChar(item.decodeText()) ?? null);
          code += 1;
        }
      }
    }
  } else {
    baseName = defaultSimpleEncodingName(subtype, baseFont);
  }
  return { table: namedEncodingTable(baseName), differences };
}

interface DecodedGlyph {
  char: string | undefined;
  width: number;
}

interface FontDecoder {
  decode(bytes: Uint8Array): DecodedGlyph[];
}

function createFontDecoder(context: PDFContext, fontDict: PDFDict): FontDecoder {
  const subtype = asName(context, fontDict.get(PDFName.of("Subtype")));
  const isType0 = subtype === "Type0";
  const toUnicodeStream = asStream(context, fontDict.get(PDFName.of("ToUnicode")));
  let cmap: ParsedCMap | undefined;
  if (toUnicodeStream) {
    const bytes = decodeStreamContents(toUnicodeStream);
    if (bytes) cmap = parseCMap(bytes);
  }
  const simpleEncoding = isType0
    ? undefined
    : parseSimpleFontEncoding(context, fontDict, subtype, asName(context, fontDict.get(PDFName.of("BaseFont"))));
  const simpleByteChar = (byte: number): string | undefined => {
    if (!simpleEncoding) return undefined;
    if (simpleEncoding.differences.has(byte)) return simpleEncoding.differences.get(byte) ?? undefined;
    return simpleEncoding.table?.get(byte);
  };

  let firstChar = 0;
  let simpleWidthValues: number[] = [];
  if (!isType0) {
    firstChar = asNumber(context, fontDict.get(PDFName.of("FirstChar"))) ?? 0;
    const widthsArray = asArray(context, fontDict.get(PDFName.of("Widths")));
    if (widthsArray) {
      simpleWidthValues = [];
      for (let index = 0; index < widthsArray.size(); index += 1) {
        simpleWidthValues.push(asNumber(context, widthsArray.get(index)) ?? 500);
      }
    }
  }

  let defaultCidWidth = 1000;
  const cidWidths = new Map<number, number>();
  if (isType0) {
    const descendants = asArray(context, fontDict.get(PDFName.of("DescendantFonts")));
    const descendant = descendants ? asDict(context, descendants.get(0)) : undefined;
    if (descendant) {
      defaultCidWidth = asNumber(context, descendant.get(PDFName.of("DW"))) ?? 1000;
      const wArray = asArray(context, descendant.get(PDFName.of("W")));
      if (wArray) {
        let index = 0;
        while (index + 1 < wArray.size()) {
          const first = asNumber(context, wArray.get(index));
          if (first === undefined) break;
          const second = resolveObject(context, wArray.get(index + 1));
          if (second instanceof PDFArray) {
            for (let offset = 0; offset < second.size() && offset < MAX_BFRANGE_SPAN; offset += 1) {
              cidWidths.set(first + offset, asNumber(context, second.get(offset)) ?? defaultCidWidth);
            }
            index += 2;
          } else if (index + 2 < wArray.size()) {
            const last = asNumber(context, wArray.get(index + 1));
            const width = asNumber(context, wArray.get(index + 2));
            if (last === undefined || width === undefined) break;
            const count = Math.min(Math.max(0, last - first + 1), MAX_BFRANGE_SPAN);
            for (let offset = 0; offset < count; offset += 1) cidWidths.set(first + offset, width);
            index += 3;
          } else {
            break;
          }
        }
      }
    }
  }

  const widthForCode = (code: number): number => {
    if (isType0) return (cidWidths.get(code) ?? defaultCidWidth) / 1000;
    const offset = code - firstChar;
    if (offset >= 0 && offset < simpleWidthValues.length) return simpleWidthValues[offset] / 1000;
    return 0.5;
  };

  const ranges = cmap?.ranges ?? [];
  return {
    decode(bytes: Uint8Array): DecodedGlyph[] {
      const glyphs: DecodedGlyph[] = [];
      let offset = 0;
      while (offset < bytes.length) {
        let code: number;
        let codeLength = isType0 ? 2 : 1;
        if (ranges.length > 0) {
          const matched = matchCodespace(bytes, offset, ranges);
          if (matched) {
            code = matched.code;
            codeLength = matched.length;
          } else {
            codeLength = Math.min(codeLength, bytes.length - offset);
            code = readCode(bytes, offset, codeLength);
          }
        } else {
          codeLength = Math.min(codeLength, bytes.length - offset);
          code = readCode(bytes, offset, codeLength);
        }
        if (codeLength <= 0) break;
        let char: string | undefined;
        if (cmap) {
          char = cmap.map.get(code);
        } else if (!isType0) {
          char = simpleByteChar(bytes[offset]);
        }
        glyphs.push({ char, width: widthForCode(code) });
        offset += codeLength;
      }
      return glyphs;
    },
  };
}

// ---------------------------------------------------------------------------
// Content stream interpreter
// ---------------------------------------------------------------------------

interface PathSubpath {
  points: Array<[number, number]>;
  matrix: Matrix;
  closed: boolean;
  complex: boolean;
}

interface GraphicsState {
  ctm: Matrix;
  fillAlpha: number;
  strokeAlpha: number;
  softMask: boolean;
  fontName: string | undefined;
  fontSize: number;
  charSpacing: number;
  wordSpacing: number;
  horizontalScale: number;
  leading: number;
  textMatrix: Matrix;
  textLineMatrix: Matrix;
  path: PathSubpath[];
}

function cloneState(state: GraphicsState): GraphicsState {
  return {
    ...state,
    ctm: cloneMatrix(state.ctm),
    textMatrix: cloneMatrix(state.textMatrix),
    textLineMatrix: cloneMatrix(state.textLineMatrix),
    path: state.path.map((subpath) => ({
      points: subpath.points.map(([x, y]) => [x, y] as [number, number]),
      matrix: cloneMatrix(subpath.matrix),
      closed: subpath.closed,
      complex: subpath.complex,
    })),
  };
}

function createState(): GraphicsState {
  return {
    ctm: cloneMatrix(IDENTITY_MATRIX),
    fillAlpha: 1,
    strokeAlpha: 1,
    softMask: false,
    fontName: undefined,
    fontSize: DEFAULT_FONT_SIZE,
    charSpacing: 0,
    wordSpacing: 0,
    horizontalScale: 1,
    leading: 0,
    textMatrix: cloneMatrix(IDENTITY_MATRIX),
    textLineMatrix: cloneMatrix(IDENTITY_MATRIX),
    path: [],
  };
}

function samePoint(left: [number, number], right: [number, number]): boolean {
  return Math.abs(left[0] - right[0]) < 1e-6 && Math.abs(left[1] - right[1]) < 1e-6;
}

function isAxisAlignedRectangle(points: Array<[number, number]>): boolean {
  if (points.length !== 4) return false;
  const epsilon = 1e-6;
  for (let index = 0; index < 4; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % 4];
    const dx = Math.abs(next[0] - current[0]);
    const dy = Math.abs(next[1] - current[1]);
    if (dx < epsilon && dy < epsilon) return false;
    if (dx > epsilon && dy > epsilon) return false;
  }
  const width = Math.max(...points.map((point) => point[0])) - Math.min(...points.map((point) => point[0]));
  const height = Math.max(...points.map((point) => point[1])) - Math.min(...points.map((point) => point[1]));
  return width > epsilon && height > epsilon;
}

interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

class PageInterpreter {
  readonly runs: PdfAnalyzedRun[] = [];
  readonly paints: PdfPaint[] = [];
  private readonly fonts = new Map<PDFDict, FontDecoder>();
  private order = 0;

  constructor(
    private readonly context: PDFContext,
    private readonly box: PageBox,
    private readonly rotation: number,
  ) {}

  private nextOrder(): number {
    return this.order++;
  }

  private toVisual(x: number, y: number): [number, number] {
    const { x: bx, y: by, width, height } = this.box;
    if (this.rotation === 90) return [y - by, x - bx];
    if (this.rotation === 180) return [bx + width - x, y - by];
    if (this.rotation === 270) return [by + height - y, bx + width - x];
    return [x - bx, by + height - y];
  }

  private visualBBox(points: Array<[number, number]>): PdfBBox {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [x, y] of points) {
      const [vx, vy] = this.toVisual(x, y);
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
    }
    return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
  }

  private resourceDict(resources: PDFDict | undefined, category: string): PDFDict | undefined {
    if (!resources) return undefined;
    return asDict(this.context, resources.get(PDFName.of(category)));
  }

  private fontDecoder(fontDict: PDFDict): FontDecoder {
    let decoder = this.fonts.get(fontDict);
    if (!decoder) {
      decoder = createFontDecoder(this.context, fontDict);
      this.fonts.set(fontDict, decoder);
    }
    return decoder;
  }

  private resolveFont(resources: PDFDict | undefined, name: string | undefined): PDFDict | undefined {
    if (!name) return undefined;
    const fonts = this.resourceDict(resources, "Font");
    if (!fonts) return undefined;
    return asDict(this.context, fonts.get(PDFName.of(name)));
  }

  processContents(contents: PDFStream | PDFArray | undefined): void {
    if (!contents) return;
    const state = createState();
    const resources = this.pageResources;
    if (contents instanceof PDFStream) {
      const bytes = decodeStreamContents(contents);
      if (bytes) this.processStream(bytes, resources, state, 0);
      return;
    }
    for (let index = 0; index < contents.size(); index += 1) {
      const stream = asStream(this.context, contents.get(index));
      if (!stream) continue;
      const bytes = decodeStreamContents(stream);
      if (bytes) this.processStream(bytes, resources, state, 0);
    }
  }

  pageResources: PDFDict | undefined;

  private processStream(bytes: Uint8Array, resources: PDFDict | undefined, state: GraphicsState, depth: number): void {
    let position = 0;
    const operands: ContentToken[] = [];
    for (;;) {
      const next = readToken(bytes, position);
      if (!next) break;
      position = next.position;
      const token = next.token;
      if (token.type === "close-array") continue;
      if (token.type === "operator") {
        if (token.value === "BI") {
          operands.length = 0;
          position = this.processInlineImage(bytes, position, state);
          continue;
        }
        this.execute(token.value, operands, resources, state, depth);
        operands.length = 0;
      } else {
        operands.push(token);
      }
    }
  }

  private processInlineImage(bytes: Uint8Array, start: number, state: GraphicsState): number {
    let position = start;
    let imageMask = false;
    let foundId = false;
    for (;;) {
      const next = readToken(bytes, position);
      if (!next) break;
      position = next.position;
      const token = next.token;
      if (token.type === "operator" && token.value === "ID") {
        foundId = true;
        break;
      }
      if (token.type === "name" && token.value === "IM") imageMask = true;
    }
    if (!foundId) return bytes.length;
    if (position < bytes.length && isWhitespaceByte(bytes[position])) position += 1;
    let end = bytes.length;
    for (let cursor = position; cursor + 2 <= bytes.length; cursor += 1) {
      if (bytes[cursor] !== 0x45 || bytes[cursor + 1] !== 0x49) continue;
      const beforeWhitespace = cursor > 0 && isWhitespaceByte(bytes[cursor - 1]);
      const afterEnd = cursor + 2 >= bytes.length || isWhitespaceByte(bytes[cursor + 2]);
      if (beforeWhitespace && afterEnd) {
        end = cursor + 2;
        break;
      }
    }
    const corners: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const bbox = this.visualBBox(corners.map(([x, y]) => applyMatrix(state.ctm, x, y)));
    if (bbox.width > 0 && bbox.height > 0) {
      this.paints.push({
        bbox,
        opaque: state.fillAlpha >= OPAQUE_THRESHOLD && !state.softMask && !imageMask,
        order: this.nextOrder(),
        kind: "image",
      });
    }
    return end;
  }

  private showText(items: ContentToken[], state: GraphicsState, resources: PDFDict | undefined): void {
    const fontDict = this.resolveFont(resources, state.fontName);
    if (!fontDict) return;
    let decoder: FontDecoder;
    try {
      decoder = this.fontDecoder(fontDict);
    } catch {
      return;
    }
    const startMatrix = cloneMatrix(state.textMatrix);
    let text = "";
    let totalAdvance = 0;
    for (const item of items) {
      if (item.type === "number") {
        const adjustment = (-item.value / 1000) * state.fontSize * state.horizontalScale;
        state.textMatrix = multiply(translation(adjustment, 0), state.textMatrix);
        totalAdvance += adjustment;
        continue;
      }
      if (item.type !== "string") continue;
      let glyphs: DecodedGlyph[];
      try {
        glyphs = decoder.decode(item.value);
      } catch {
        continue;
      }
      for (const glyph of glyphs) {
        if (glyph.char !== undefined) text += glyph.char;
        const isSpace = glyph.char === " ";
        const advance =
          (glyph.width * state.fontSize + state.charSpacing + (isSpace ? state.wordSpacing : 0)) *
          state.horizontalScale;
        state.textMatrix = multiply(translation(advance, 0), state.textMatrix);
        totalAdvance += advance;
      }
    }
    if (text.trim().length === 0) return;
    const fontSize = state.fontSize > 0 ? state.fontSize : DEFAULT_FONT_SIZE;
    const height = fontSize * FONT_ASCENT_RATIO;
    const combined = multiply(startMatrix, state.ctm);
    const corners: Array<[number, number]> = [
      [0, 0],
      [totalAdvance, 0],
      [totalAdvance, height],
      [0, height],
    ];
    const userPoints: Array<[number, number]> = corners.map(([x, y]) => applyMatrix(combined, x, y));
    const bbox = this.visualBBox(userPoints);
    this.runs.push({ text, bbox, order: this.nextOrder() });
  }

  private nextLine(state: GraphicsState): void {
    state.textLineMatrix = multiply(translation(0, -state.leading), state.textLineMatrix);
    state.textMatrix = cloneMatrix(state.textLineMatrix);
  }

  private emitPathFills(state: GraphicsState): void {
    const opaque = state.fillAlpha >= OPAQUE_THRESHOLD && !state.softMask;
    for (const subpath of state.path) {
      if (subpath.complex) continue;
      let points = subpath.points;
      if (points.length === 5 && samePoint(points[0], points[4])) points = points.slice(0, 4);
      if (!isAxisAlignedRectangle(points)) continue;
      const transformed = points.map(([x, y]) => applyMatrix(subpath.matrix, x, y));
      const bbox = this.visualBBox(transformed);
      if (bbox.width <= 0 || bbox.height <= 0) continue;
      this.paints.push({ bbox, opaque, order: this.nextOrder(), kind: "fill" });
    }
    state.path = [];
  }

  private execute(
    operator: string,
    operands: ContentToken[],
    resources: PDFDict | undefined,
    state: GraphicsState,
    depth: number,
  ): void {
    const numbers = (count: number): number[] | undefined => {
      if (operands.length < count) return undefined;
      const start = operands.length - count;
      const values: number[] = [];
      for (let index = start; index < operands.length; index += 1) {
        const token = operands[index];
        if (token.type !== "number") return undefined;
        values.push(token.value);
      }
      return values;
    };
    const lastString = (): Uint8Array | undefined => {
      const token = operands[operands.length - 1];
      return token && token.type === "string" ? token.value : undefined;
    };
    const lastName = (): string | undefined => {
      const token = operands[operands.length - 1];
      return token && token.type === "name" ? token.value : undefined;
    };

    switch (operator) {
      case "q":
        this.stateStack.push(cloneState(state));
        return;
      case "Q": {
        const restored = this.stateStack.pop();
        if (restored) Object.assign(state, restored);
        return;
      }
      case "cm": {
        const values = numbers(6);
        if (values) state.ctm = multiply(values as Matrix, state.ctm);
        return;
      }
      case "gs": {
        const name = lastName();
        if (!name) return;
        const extGStates = this.resourceDict(resources, "ExtGState");
        const ext = extGStates ? asDict(this.context, extGStates.get(PDFName.of(name))) : undefined;
        if (!ext) return;
        const fillAlpha = asNumber(this.context, ext.get(PDFName.of("ca")));
        if (fillAlpha !== undefined) state.fillAlpha = Math.max(0, Math.min(1, fillAlpha));
        const strokeAlpha = asNumber(this.context, ext.get(PDFName.of("CA")));
        if (strokeAlpha !== undefined) state.strokeAlpha = Math.max(0, Math.min(1, strokeAlpha));
        const softMask = resolveObject(this.context, ext.get(PDFName.of("SMask")));
        if (softMask !== undefined) {
          const isNone = softMask instanceof PDFName && softMask.decodeText() === "None";
          state.softMask = !isNone;
        }
        return;
      }
      case "m": {
        const values = numbers(2);
        if (!values) return;
        state.path.push({
          points: [[values[0], values[1]]],
          matrix: cloneMatrix(state.ctm),
          closed: false,
          complex: false,
        });
        return;
      }
      case "l": {
        const values = numbers(2);
        if (!values) return;
        if (state.path.length === 0) {
          state.path.push({
            points: [[values[0], values[1]]],
            matrix: cloneMatrix(state.ctm),
            closed: false,
            complex: false,
          });
          return;
        }
        state.path[state.path.length - 1].points.push([values[0], values[1]]);
        return;
      }
      case "h": {
        const last = state.path[state.path.length - 1];
        if (last) last.closed = true;
        return;
      }
      case "c":
      case "v":
      case "y": {
        const last = state.path[state.path.length - 1];
        if (last) last.complex = true;
        return;
      }
      case "re": {
        const values = numbers(4);
        if (!values) return;
        const [x, y, width, height] = values;
        state.path.push({
          points: [
            [x, y],
            [x + width, y],
            [x + width, y + height],
            [x, y + height],
          ],
          matrix: cloneMatrix(state.ctm),
          closed: true,
          complex: false,
        });
        return;
      }
      case "f":
      case "F":
      case "f*":
      case "B":
      case "B*":
      case "b":
      case "b*":
        this.emitPathFills(state);
        return;
      case "S":
      case "s":
      case "n":
        state.path = [];
        return;
      case "Do": {
        const name = lastName();
        if (!name || depth >= MAX_FORM_DEPTH) return;
        const xObjects = this.resourceDict(resources, "XObject");
        const xObject = xObjects ? asStream(this.context, xObjects.get(PDFName.of(name))) : undefined;
        if (!xObject) return;
        const subtype = asName(this.context, xObject.dict.get(PDFName.of("Subtype")));
        if (subtype === "Image") {
          const corners: Array<[number, number]> = [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ];
          const bbox = this.visualBBox(corners.map(([x, y]) => applyMatrix(state.ctm, x, y)));
          if (bbox.width <= 0 || bbox.height <= 0) return;
          const smask = resolveObject(this.context, xObject.dict.get(PDFName.of("SMask")));
          const hasSoftMask = smask !== undefined && !(smask instanceof PDFName && smask.decodeText() === "None");
          const hasMask = resolveObject(this.context, xObject.dict.get(PDFName.of("Mask"))) !== undefined;
          this.paints.push({
            bbox,
            opaque: state.fillAlpha >= OPAQUE_THRESHOLD && !state.softMask && !hasSoftMask && !hasMask,
            order: this.nextOrder(),
            kind: "image",
          });
          return;
        }
        if (subtype !== "Form") return;
        const formBytes = decodeStreamContents(xObject);
        if (!formBytes) return;
        const matrixArray = asArray(this.context, xObject.dict.get(PDFName.of("Matrix")));
        let formMatrix: Matrix = cloneMatrix(IDENTITY_MATRIX);
        if (matrixArray && matrixArray.size() >= 6) {
          const values: number[] = [];
          for (let index = 0; index < 6; index += 1) {
            const value = asNumber(this.context, matrixArray.get(index));
            if (value === undefined) break;
            values.push(value);
          }
          if (values.length === 6) formMatrix = values as Matrix;
        }
        const formResources = asDict(this.context, xObject.dict.get(PDFName.of("Resources"))) ?? resources;
        const childState = cloneState(state);
        childState.ctm = multiply(formMatrix, state.ctm);
        childState.path = [];
        this.processStream(formBytes, formResources, childState, depth + 1);
        return;
      }
      case "BT":
        state.textMatrix = cloneMatrix(IDENTITY_MATRIX);
        state.textLineMatrix = cloneMatrix(IDENTITY_MATRIX);
        return;
      case "Tf": {
        if (operands.length < 2) return;
        const nameToken = operands[operands.length - 2];
        const sizeToken = operands[operands.length - 1];
        if (nameToken.type !== "name" || sizeToken.type !== "number") return;
        state.fontName = nameToken.value;
        state.fontSize = sizeToken.value;
        return;
      }
      case "TL": {
        const values = numbers(1);
        if (values) state.leading = values[0];
        return;
      }
      case "Tc": {
        const values = numbers(1);
        if (values) state.charSpacing = values[0];
        return;
      }
      case "Tw": {
        const values = numbers(1);
        if (values) state.wordSpacing = values[0];
        return;
      }
      case "Tz": {
        const values = numbers(1);
        if (values) state.horizontalScale = values[0] / 100;
        return;
      }
      case "Ts":
        return;
      case "Td":
      case "TD": {
        const values = numbers(2);
        if (!values) return;
        if (operator === "TD") state.leading = -values[1];
        state.textLineMatrix = multiply(translation(values[0], values[1]), state.textLineMatrix);
        state.textMatrix = cloneMatrix(state.textLineMatrix);
        return;
      }
      case "Tm": {
        const values = numbers(6);
        if (!values) return;
        state.textMatrix = values as Matrix;
        state.textLineMatrix = cloneMatrix(state.textMatrix);
        return;
      }
      case "T*":
        this.nextLine(state);
        return;
      case "Tj": {
        const value = lastString();
        if (value) this.showText([{ type: "string", value }], state, resources);
        return;
      }
      case "TJ": {
        const token = operands[operands.length - 1];
        if (token && token.type === "array") this.showText(token.value, state, resources);
        return;
      }
      case "'": {
        this.nextLine(state);
        const value = lastString();
        if (value) this.showText([{ type: "string", value }], state, resources);
        return;
      }
      case '"': {
        if (operands.length < 3) return;
        const wordToken = operands[operands.length - 3];
        const charToken = operands[operands.length - 2];
        const stringToken = operands[operands.length - 1];
        if (wordToken.type !== "number" || charToken.type !== "number" || stringToken.type !== "string") return;
        state.wordSpacing = wordToken.value;
        state.charSpacing = charToken.value;
        this.nextLine(state);
        this.showText([{ type: "string", value: stringToken.value }], state, resources);
        return;
      }
      default:
        return;
    }
  }

  private readonly stateStack: GraphicsState[] = [];
}

function normalizeRotation(angle: number): number {
  const normalized = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
  return normalized;
}

function sortReadingOrder(runs: PdfAnalyzedRun[], pageWidth: number): PdfAnalyzedRun[] {
  if (runs.length <= 1) return runs;
  return sortCluster(runs, pageWidth);
}

function sortCluster(runs: PdfAnalyzedRun[], pageWidth: number): PdfAnalyzedRun[] {
  if (runs.length <= 1) return runs;
  const byX = [...runs].sort((left, right) => left.bbox.x - right.bbox.x);
  let bestGap = 0;
  let splitIndex = -1;
  let maxRight = byX[0].bbox.x + byX[0].bbox.width;
  for (let index = 1; index < byX.length; index += 1) {
    const gap = byX[index].bbox.x - maxRight;
    if (gap > bestGap) {
      bestGap = gap;
      splitIndex = index;
    }
    maxRight = Math.max(maxRight, byX[index].bbox.x + byX[index].bbox.width);
  }
  const threshold = Math.max(20, pageWidth * 0.15);
  if (splitIndex > 0 && bestGap > threshold) {
    const left = byX.slice(0, splitIndex);
    const right = byX.slice(splitIndex);
    return [...sortCluster(left, pageWidth), ...sortCluster(right, pageWidth)];
  }
  return [...runs].sort((left, right) => {
    const deltaY = left.bbox.y - right.bbox.y;
    if (Math.abs(deltaY) > 2) return deltaY;
    return left.bbox.x - right.bbox.x;
  });
}

function analyzePage(document: PdfLibDocument, index: number): PdfPageAnalysis {
  const page = document.getPage(index);
  const mediaBox = page.getMediaBox();
  let cropBox: { x: number; y: number; width: number; height: number };
  try {
    cropBox = page.getCropBox();
  } catch {
    cropBox = mediaBox;
  }
  const left = Math.max(mediaBox.x, cropBox.x);
  const bottom = Math.max(mediaBox.y, cropBox.y);
  const right = Math.min(mediaBox.x + mediaBox.width, cropBox.x + cropBox.width);
  const top = Math.min(mediaBox.y + mediaBox.height, cropBox.y + cropBox.height);
  const visibleBox: PageBox =
    right - left > 0 && top - bottom > 0
      ? { x: left, y: bottom, width: right - left, height: top - bottom }
      : { x: mediaBox.x, y: mediaBox.y, width: mediaBox.width, height: mediaBox.height };
  const rotation = normalizeRotation(page.getRotation().angle);
  const box: PageBox = visibleBox;
  const visualWidth = rotation === 90 || rotation === 270 ? box.height : box.width;
  const visualHeight = rotation === 90 || rotation === 270 ? box.width : box.height;
  const interpreter = new PageInterpreter(document.context, box, rotation);
  try {
    interpreter.pageResources = page.node.Resources();
    interpreter.processContents(page.node.Contents());
  } catch {
    // A damaged page or content stream yields no runs for this page only.
  }
  return {
    page: index + 1,
    width: visualWidth,
    height: visualHeight,
    runs: sortReadingOrder(interpreter.runs, visualWidth),
    paints: interpreter.paints,
  };
}

const analysisCache = new WeakMap<Uint8Array, Promise<PdfPageAnalysis[]>>();

async function analyzePdfPagesUncached(bytes: Uint8Array): Promise<PdfPageAnalysis[]> {
  if (bytes.length === 0) return [];
  let document: PdfLibDocument;
  try {
    document = await PdfLibDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    return [];
  }
  if (document.isEncrypted || hasEncryptMarker(bytes)) return [];
  const pageCount = document.getPageCount();
  const pages: PdfPageAnalysis[] = [];
  for (let index = 0; index < pageCount; index += 1) {
    try {
      pages.push(analyzePage(document, index));
    } catch {
      pages.push({ page: index + 1, width: 0, height: 0, runs: [], paints: [] });
    }
  }
  return pages;
}

/** Per-page text runs and paint events in visual coordinates. Results are cached per byte array. */
export function analyzePdfPages(bytes: Uint8Array): Promise<PdfPageAnalysis[]> {
  const cached = analysisCache.get(bytes);
  if (cached) return cached;
  const pending = analyzePdfPagesUncached(bytes).catch(() => []);
  analysisCache.set(bytes, pending);
  return pending;
}

export interface PdfPageText {
  /** All runs concatenated in reading order (keywords may span runs, including across lines). */
  flat: string;
  /** Reading-order text that keeps line and column boundaries as newlines. */
  lines: string;
}

function runsShareLine(previous: PdfTextRun, current: PdfTextRun): boolean {
  const referenceHeight = Math.max(previous.bbox.height, current.bbox.height, 1);
  const previousCenter = previous.bbox.y + previous.bbox.height / 2;
  const currentCenter = current.bbox.y + current.bbox.height / 2;
  if (Math.abs(previousCenter - currentCenter) > Math.max(2, referenceHeight * 0.5)) return false;
  const gap = current.bbox.x - (previous.bbox.x + previous.bbox.width);
  if (gap < -Math.max(2, referenceHeight * 0.5)) return false;
  if (gap > Math.max(12, referenceHeight * 2)) return false;
  return true;
}

/**
 * Build both page texts the PDF content rules share: a flat reading-order string for rules that
 * may match across runs, and a line-aware string that never joins adjacent lines or columns.
 */
export function buildPdfPageText(page: PdfTextPage): PdfPageText {
  const flat = page.runs.map((run) => run.text).join("");
  if (page.runs.length === 0) return { flat: "", lines: "" };
  let lines = page.runs[0].text;
  for (let index = 1; index < page.runs.length; index += 1) {
    const previous = page.runs[index - 1];
    const current = page.runs[index];
    lines += runsShareLine(previous, current) ? current.text : "\n" + current.text;
  }
  return { flat, lines };
}

/**
 * Extract per-page text runs with visual-direction bboxes (pt, origin top-left, y down).
 * Encrypted PDFs are skipped, and a failure on one page or font never blocks other pages.
 */
export async function extractPdfText(bytes: Uint8Array): Promise<PdfTextPage[]> {
  const pages = await analyzePdfPages(bytes);
  return pages.map((page) => ({
    page: page.page,
    runs: page.runs.map((run) => ({ text: run.text, bbox: { ...run.bbox } })),
  }));
}
