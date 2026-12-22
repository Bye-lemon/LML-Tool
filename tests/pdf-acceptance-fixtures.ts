import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFContext,
} from "pdf-lib";

/**
 * Fixture helpers shared by the PDF acceptance tests (AC-01 .. AC-06).
 * Every helper only builds small, valid PDF documents with pdf-lib; it never
 * touches product code.
 */

export const A4_PAGE: [number, number] = [595, 842];

export function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0) & 0xff);
}

export function latin1(bytes: Uint8Array): string {
  let result = "";
  for (let index = 0; index < bytes.length; index += 1) result += String.fromCharCode(bytes[index]);
  return result;
}

export function findByteSequence(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  for (let index = from; index + needle.length <= haystack.length; index += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return index;
  }
  return -1;
}

export function findAsciiSequence(haystack: Uint8Array, needle: string, from = 0): number {
  return findByteSequence(haystack, asciiBytes(needle), from);
}

function findLastAsciiSequence(haystack: Uint8Array, needle: string): number {
  const target = asciiBytes(needle);
  let found = -1;
  let from = 0;
  for (;;) {
    const index = findByteSequence(haystack, target, from);
    if (index < 0) return found;
    found = index;
    from = index + 1;
  }
}

/** Appends one content stream to a page, keeping earlier streams in order. */
export function appendPageContent(
  pdf: PDFDocument,
  pageIndex: number,
  content: string,
  options: { compress?: boolean } = {},
): void {
  const context = pdf.context;
  const bytes = asciiBytes(content);
  const stream = options.compress ? context.flateStream(bytes) : context.stream(bytes, { Length: bytes.length });
  const ref = context.register(stream);
  const page = pdf.getPage(pageIndex);
  const key = PDFName.of("Contents");
  const existing = page.node.get(key);
  if (!existing) {
    page.node.set(key, ref);
    return;
  }
  const resolved = context.lookup(existing);
  if (resolved instanceof PDFArray) {
    resolved.push(ref);
    return;
  }
  page.node.set(key, context.obj([existing, ref]));
}

function resourceDict(pdf: PDFDocument, pageIndex: number, category: string): PDFDict {
  const context = pdf.context;
  const page = pdf.getPage(pageIndex);
  let resources = page.node.Resources();
  if (!resources) {
    resources = context.obj({});
    page.node.set(PDFName.of("Resources"), resources);
  }
  let entries = context.lookupMaybe(resources.get(PDFName.of(category)), PDFDict);
  if (!entries) {
    entries = context.obj({});
    resources.set(PDFName.of(category), entries);
  }
  return entries;
}

export function addFontResource(pdf: PDFDocument, pageIndex: number, key: string, fontRef: PDFRef): void {
  resourceDict(pdf, pageIndex, "Font").set(PDFName.of(key), fontRef);
}

export function addXObjectResource(pdf: PDFDocument, pageIndex: number, key: string, xObjectRef: PDFRef): void {
  resourceDict(pdf, pageIndex, "XObject").set(PDFName.of(key), xObjectRef);
}

/** Simple Type1 font with WinAnsiEncoding: covers ASCII text through simple encoding. */
export function addSimpleFont(pdf: PDFDocument, pageIndex: number, key = "F1"): PDFRef {
  const font = pdf.context.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "Helvetica",
    Encoding: "WinAnsiEncoding",
  });
  const ref = pdf.context.register(font);
  addFontResource(pdf, pageIndex, key, ref);
  return ref;
}

function hex4(value: number): string {
  return value.toString(16).toUpperCase().padStart(4, "0");
}

export function makeToUnicodeCmap(entries: { code: number; unicode: string }[]): string {
  const rows = entries.map((entry) => {
    const unicodeUnits = Array.from(entry.unicode)
      .map((character) => hex4(character.codePointAt(0) ?? 0))
      .join("");
    return `<${hex4(entry.code)}> <${unicodeUnits}>`;
  });
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    `${rows.length} beginbfchar`,
    ...rows,
    "endbfchar",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}

/** Registers a Type0 Identity-H font with the given ToUnicode CMap on a page. */
export function registerCidFont(pdf: PDFDocument, pageIndex: number, key: string, cmap: string): PDFRef {
  const context = pdf.context;
  const cmapBytes = asciiBytes(cmap);
  const toUnicodeRef = context.register(context.stream(cmapBytes, { Length: cmapBytes.length }));
  const descriptorRef = context.register(
    context.obj({
      Type: "FontDescriptor",
      FontName: "AcceptanceCID",
      Flags: 4,
      FontBBox: [-1000, -300, 2000, 1000],
      ItalicAngle: 0,
      Ascent: 900,
      Descent: -200,
      CapHeight: 700,
      StemV: 80,
    }),
  );
  const cidFontRef = context.register(
    context.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: "AcceptanceCID",
      CIDSystemInfo: context.obj({
        Registry: PDFString.of("Adobe"),
        Ordering: PDFString.of("Identity"),
        Supplement: 0,
      }),
      FontDescriptor: descriptorRef,
      DW: 1000,
    }),
  );
  const fontRef = context.register(
    context.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: "AcceptanceCID",
      Encoding: "Identity-H",
      DescendantFonts: [cidFontRef],
      ToUnicode: toUnicodeRef,
    }),
  );
  addFontResource(pdf, pageIndex, key, fontRef);
  return fontRef;
}

export interface CidFontFixture {
  ref: PDFRef;
  /** Encodes text into the hex string body of a PDF hex string. */
  encode(text: string): string;
}

/** Type0 Identity-H font whose ToUnicode CMap maps every character of `chars` via bfchar. */
export function addCidFont(pdf: PDFDocument, pageIndex: number, key: string, chars: string): CidFontFixture {
  const unique = Array.from(new Set(Array.from(chars)));
  const codeByChar = new Map<string, number>();
  unique.forEach((character, index) => codeByChar.set(character, index + 1));
  const cmap = makeToUnicodeCmap(unique.map((character, index) => ({ code: index + 1, unicode: character })));
  const ref = registerCidFont(pdf, pageIndex, key, cmap);
  return {
    ref,
    encode(text: string): string {
      return Array.from(text)
        .map((character) => {
          const code = codeByChar.get(character);
          if (code === undefined) throw new Error("测试字体未覆盖字符：" + character);
          return hex4(code);
        })
        .join("");
    },
  };
}

export interface TextLine {
  text: string;
  x?: number;
  y?: number;
  size?: number;
}

/**
 * Adds one or more text lines to a page. ASCII-only text uses a simple WinAnsi font;
 * any other text uses a Type0 identity font with a generated ToUnicode CMap.
 */
export function addTextLines(
  pdf: PDFDocument,
  pageIndex: number,
  lines: TextLine[],
  options: { compress?: boolean; fontKey?: string } = {},
): void {
  const key = options.fontKey ?? "F1";
  const combined = lines.map((line) => line.text).join("");
  const isLatin = Array.from(combined).every((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code >= 32 && code <= 126;
  });
  let render: (text: string) => string;
  if (isLatin) {
    addSimpleFont(pdf, pageIndex, key);
    render = (text) => "(" + text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)") + ")";
  } else {
    const font = addCidFont(pdf, pageIndex, key, combined);
    render = (text) => "<" + font.encode(text) + ">";
  }
  const operators = lines.map((line, index) => {
    const size = line.size ?? 12;
    const x = line.x ?? 72;
    const y = line.y ?? 720 - index * 20;
    return `BT /${key} ${size} Tf ${x} ${y} Td ${render(line.text)} Tj ET`;
  });
  appendPageContent(pdf, pageIndex, operators.join("\n"), { compress: options.compress });
}

/** Adds an ExtGState resource (for example /ca transparency) under its key. */
export function addExtGStateResource(
  pdf: PDFDocument,
  pageIndex: number,
  key: string,
  entries: Record<string, unknown>,
): PDFRef {
  const context = pdf.context;
  const dict = context.obj({ Type: "ExtGState", ...entries } as never);
  const ref = context.register(dict);
  resourceDict(pdf, pageIndex, "ExtGState").set(PDFName.of(key), ref);
  return ref;
}

/** Adds a simple Type1 font using an arbitrary named /Encoding (predefined or unknown). */
export function addSimpleFontWithEncoding(
  pdf: PDFDocument,
  pageIndex: number,
  key: string,
  encodingName: string,
): PDFRef {
  const font = pdf.context.obj({
    Type: "Font",
    Subtype: "Type1",
    BaseFont: "Helvetica",
    Encoding: encodingName,
  });
  const ref = pdf.context.register(font);
  addFontResource(pdf, pageIndex, key, ref);
  return ref;
}

/** Adds a simple Type1 font whose /Encoding carries a /Differences array. */
export function addDifferencesFont(
  pdf: PDFDocument,
  pageIndex: number,
  key: string,
  differences: Array<{ code: number; glyph: string }>,
): PDFRef {
  const context = pdf.context;
  const encoding = context.obj({ Type: "Encoding", BaseEncoding: "WinAnsiEncoding" });
  const array = context.obj([]) as PDFArray;
  for (const entry of differences) {
    array.push(PDFNumber.of(entry.code));
    array.push(PDFName.of(entry.glyph));
  }
  encoding.set(PDFName.of("Differences"), array);
  const font = context.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" });
  font.set(PDFName.of("Encoding"), context.register(encoding));
  const ref = context.register(font);
  addFontResource(pdf, pageIndex, key, ref);
  return ref;
}

/** Adds a 2x2 black DeviceGray image, optionally carrying an /SMask so it is not opaque. */
export function addBlackImage(
  pdf: PDFDocument,
  pageIndex: number,
  key: string,
  options: { withSMask?: boolean } = {},
): PDFRef {
  const context = pdf.context;
  const image = context.stream(new Uint8Array([0, 0, 0, 0]), {
    Type: "XObject",
    Subtype: "Image",
    Width: 2,
    Height: 2,
    ColorSpace: "DeviceGray",
    BitsPerComponent: 8,
  });
  if (options.withSMask) {
    const smask = context.stream(new Uint8Array([0, 0, 0, 0]), {
      Type: "XObject",
      Subtype: "Image",
      Width: 2,
      Height: 2,
      ColorSpace: "DeviceGray",
      BitsPerComponent: 8,
    });
    image.dict.set(PDFName.of("SMask"), context.register(smask));
  }
  const ref = context.register(image);
  addXObjectResource(pdf, pageIndex, key, ref);
  return ref;
}

/** Appends one annotation dictionary to the page's /Annots array. */
export function addAnnotation(pdf: PDFDocument, pageIndex: number, dictionary: Record<string, unknown>): PDFRef {
  const context = pdf.context;
  const ref = context.register(context.obj(dictionary as never));
  const page = pdf.getPage(pageIndex);
  const key = PDFName.of("Annots");
  let annots = page.node.Annots();
  if (!annots) {
    annots = context.obj([]);
    page.node.set(key, annots);
  }
  annots.push(ref);
  return ref;
}

function decodeStream(stream: PDFStream): string | undefined {
  try {
    if (stream instanceof PDFRawStream) return latin1(decodePDFRawStream(stream).decode());
    if (stream instanceof PDFContentStream) return latin1(stream.getUnencodedContents());
  } catch {
    return undefined;
  }
  return undefined;
}

/** Decoded text (binary-safe latin1) of a page's own /Contents streams. */
export function pageContentText(pdf: PDFDocument, pageIndex: number): string {
  const context = pdf.context;
  const contents = pdf.getPage(pageIndex).node.Contents();
  if (!contents) return "";
  const parts: string[] = [];
  const add = (value: unknown) => {
    const stream = context.lookupMaybe(value as PDFRef | PDFStream, PDFStream);
    if (!stream) return;
    const text = decodeStream(stream);
    if (text !== undefined) parts.push(text);
  };
  if (contents instanceof PDFArray) {
    for (let index = 0; index < contents.size(); index += 1) add(contents.get(index));
  } else {
    add(contents);
  }
  return parts.join("\n");
}

/** Decoded text of a page's content plus every Form XObject reachable from its resources. */
export function pageGraphicsText(pdf: PDFDocument, pageIndex: number): string {
  const context = pdf.context;
  const parts: string[] = [pageContentText(pdf, pageIndex)];
  const seen = new Set<PDFStream>();
  const visitResources = (resources: PDFDict | undefined, depth: number) => {
    if (!resources || depth > 6) return;
    const xObjects = context.lookupMaybe(resources.get(PDFName.of("XObject")), PDFDict);
    if (!xObjects) return;
    for (const [, value] of xObjects.entries()) {
      const stream = context.lookupMaybe(value, PDFStream);
      if (!stream || seen.has(stream)) continue;
      seen.add(stream);
      const subtype = context.lookupMaybe(stream.dict.get(PDFName.of("Subtype")), PDFName)?.decodeText();
      if (subtype !== "Form") continue;
      const text = decodeStream(stream);
      if (text !== undefined) parts.push(text);
      visitResources(context.lookupMaybe(stream.dict.get(PDFName.of("Resources")), PDFDict), depth + 1);
    }
  };
  visitResources(pdf.getPage(pageIndex).node.Resources(), 0);
  return parts.join("\n");
}

/** True when any stream object in the document decodes to text containing `needle`. */
export function documentContainsDecodedStreamText(pdf: PDFDocument, needle: string): boolean {
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFStream)) continue;
    if (object instanceof PDFRawStream || object instanceof PDFContentStream) {
      const text = decodeStream(object);
      if (text !== undefined && text.includes(needle)) return true;
    }
  }
  return false;
}

/** Injects an /Encrypt marker into the classic trailer, producing a minimal encrypted-looking sample. */
export function markEncrypted(bytes: Uint8Array): Uint8Array {
  const trailerIndex = findLastAsciiSequence(bytes, "trailer");
  if (trailerIndex < 0) throw new Error("未找到经典 trailer，无法构造加密样例");
  const dictionaryIndex = findAsciiSequence(bytes, "<<", trailerIndex);
  if (dictionaryIndex < 0) throw new Error("未找到 trailer 字典");
  const insertion = asciiBytes("/Encrypt << /Filter /Standard /V 1 /R 2 >> ");
  const insertAt = dictionaryIndex + 2;
  const patched = new Uint8Array(bytes.length + insertion.length);
  patched.set(bytes.subarray(0, insertAt), 0);
  patched.set(insertion, insertAt);
  patched.set(bytes.subarray(insertAt), insertAt + insertion.length);
  return patched;
}

// ---------------------------------------------------------------------------
// Page /Contents geometry readers (PDF user space, origin bottom-left)
// ---------------------------------------------------------------------------

type Matrix = [number, number, number, number, number, number];
const IDENTITY_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

function combineMatrices(first: Matrix, second: Matrix): Matrix {
  return [
    first[0] * second[0] + first[1] * second[2],
    first[0] * second[1] + first[1] * second[3],
    first[2] * second[0] + first[3] * second[2],
    first[2] * second[1] + first[3] * second[3],
    first[4] * second[0] + first[5] * second[2] + second[4],
    first[4] * second[1] + first[5] * second[3] + second[5],
  ];
}

function applyMatrixPoint(matrix: Matrix, x: number, y: number): [number, number] {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

interface ParsedToken {
  kind: "number" | "name" | "operator" | "other";
  value?: number;
  text?: string;
}

function tokenizePageContent(content: string): ParsedToken[] {
  const tokens: ParsedToken[] = [];
  let index = 0;
  const isWhitespace = (character: string) =>
    character === " " ||
    character === "\n" ||
    character === "\r" ||
    character === "\t" ||
    character === "\f" ||
    character === "\0";
  const isDelimiter = (character: string) => "()<>[]{}/%".includes(character);
  while (index < content.length) {
    const character = content[index];
    if (isWhitespace(character)) {
      index += 1;
      continue;
    }
    if (character === "%") {
      while (index < content.length && content[index] !== "\n" && content[index] !== "\r") index += 1;
      continue;
    }
    if (character === "(") {
      let depth = 1;
      index += 1;
      while (index < content.length && depth > 0) {
        const current = content[index];
        if (current === "\\") {
          index += 2;
          continue;
        }
        if (current === "(") depth += 1;
        else if (current === ")") depth -= 1;
        index += 1;
      }
      tokens.push({ kind: "other" });
      continue;
    }
    if (character === "<") {
      if (content[index + 1] === "<") {
        let depth = 1;
        index += 2;
        while (index < content.length && depth > 0) {
          if (content[index] === "<" && content[index + 1] === "<") {
            depth += 1;
            index += 2;
            continue;
          }
          if (content[index] === ">" && content[index + 1] === ">") {
            depth -= 1;
            index += 2;
            continue;
          }
          index += 1;
        }
      } else {
        index += 1;
        while (index < content.length && content[index] !== ">") index += 1;
        if (index < content.length) index += 1;
      }
      tokens.push({ kind: "other" });
      continue;
    }
    if (character === "[") {
      let depth = 1;
      index += 1;
      while (index < content.length && depth > 0) {
        if (content[index] === "[") depth += 1;
        else if (content[index] === "]") depth -= 1;
        index += 1;
      }
      tokens.push({ kind: "other" });
      continue;
    }
    if (character === "/") {
      index += 1;
      let name = "";
      while (index < content.length && !isWhitespace(content[index]) && !isDelimiter(content[index])) {
        name += content[index];
        index += 1;
      }
      tokens.push({ kind: "name", text: name });
      continue;
    }
    if (isDelimiter(character)) {
      index += 1;
      continue;
    }
    let word = "";
    while (index < content.length && !isWhitespace(content[index]) && !isDelimiter(content[index])) {
      word += content[index];
      index += 1;
    }
    if (word.length === 0) {
      index += 1;
      continue;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      tokens.push({ kind: "number", value: Number.parseFloat(word) });
    } else if (word === "true" || word === "false" || word === "null") {
      tokens.push({ kind: "other" });
    } else {
      tokens.push({ kind: "operator", text: word });
    }
  }
  return tokens;
}

function lookupDictionary(context: PDFContext, value: unknown): PDFDict | undefined {
  if (value === undefined) return undefined;
  try {
    const resolved = context.lookup(value as never);
    return resolved instanceof PDFDict ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function lookupStream(context: PDFContext, value: unknown): PDFStream | undefined {
  if (value === undefined) return undefined;
  try {
    const resolved = context.lookup(value as never);
    return resolved instanceof PDFStream ? resolved : undefined;
  } catch {
    return undefined;
  }
}

function readNumberArray(context: PDFContext, array: PDFArray | undefined, limit: number): number[] | undefined {
  if (!array) return undefined;
  const values: number[] = [];
  for (let index = 0; index < array.size() && index < limit; index += 1) {
    const resolved = context.lookup(array.get(index));
    if (!(resolved instanceof PDFNumber)) return undefined;
    values.push(resolved.asNumber());
  }
  return values.length === limit ? values : undefined;
}

function readDictNumber(context: PDFContext, dict: PDFDict, key: string): number | undefined {
  const resolved = context.lookup(dict.get(PDFName.of(key)));
  return resolved instanceof PDFNumber ? resolved.asNumber() : undefined;
}

export interface ContentPaint {
  kind: "fill" | "stroke";
  /** Bounding box in PDF user space after the current transformation matrix (origin bottom-left). */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Fill or stroke colour components as written to the content stream. */
  color: number[];
  /** Alpha of the active graphics state (from /ExtGState ca or CA). */
  alpha: number;
}

export interface ContentXObjectPlacement {
  name: string;
  /** XObject /BBox transformed by the XObject /Matrix and the current page CTM. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  streamText: string | undefined;
  /** Current page CTM at the Do operator. */
  ctm: Matrix;
  /** XObject /Matrix (identity when absent). */
  matrix: Matrix;
  fillAlpha: number;
  strokeAlpha: number;
}

interface GraphicsState {
  ctm: Matrix;
  fillColor: number[];
  strokeColor: number[];
  fillAlpha: number;
  strokeAlpha: number;
}

function cloneGraphicsState(state: GraphicsState): GraphicsState {
  return {
    ctm: [...state.ctm] as Matrix,
    fillColor: [...state.fillColor],
    strokeColor: [...state.strokeColor],
    fillAlpha: state.fillAlpha,
    strokeAlpha: state.strokeAlpha,
  };
}

function interpretPageGraphics(
  pdf: PDFDocument,
  pageIndex: number,
): { paints: ContentPaint[]; placements: ContentXObjectPlacement[] } {
  const context = pdf.context;
  const page = pdf.getPage(pageIndex);
  const resources = page.node.Resources();
  const paints: ContentPaint[] = [];
  const placements: ContentXObjectPlacement[] = [];
  let state: GraphicsState = {
    ctm: [...IDENTITY_MATRIX] as Matrix,
    fillColor: [0],
    strokeColor: [0],
    fillAlpha: 1,
    strokeAlpha: 1,
  };
  const stack: GraphicsState[] = [];
  const pathPoints: Array<[number, number]> = [];
  const tokens = tokenizePageContent(pageContentText(pdf, pageIndex));
  let operands: ParsedToken[] = [];

  const numbers = (count: number): number[] | undefined => {
    if (operands.length < count) return undefined;
    const values: number[] = [];
    for (const operand of operands.slice(operands.length - count)) {
      if (operand.kind !== "number" || operand.value === undefined) return undefined;
      values.push(operand.value);
    }
    return values;
  };
  const lastName = (): string | undefined => {
    const last = operands[operands.length - 1];
    return last && last.kind === "name" ? last.text : undefined;
  };
  const addTransformedPoint = (x: number, y: number) => {
    pathPoints.push(applyMatrixPoint(state.ctm, x, y));
  };
  const consumePath = () => {
    if (pathPoints.length === 0) return undefined;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [x, y] of pathPoints) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    pathPoints.length = 0;
    return { minX, minY, maxX, maxY };
  };

  for (const token of tokens) {
    if (token.kind !== "operator") {
      operands.push(token);
      continue;
    }
    const operator = token.text ?? "";
    switch (operator) {
      case "q":
        stack.push(cloneGraphicsState(state));
        break;
      case "Q": {
        const restored = stack.pop();
        if (restored) state = restored;
        break;
      }
      case "cm": {
        const values = numbers(6);
        if (values) state.ctm = combineMatrices(values as Matrix, state.ctm);
        break;
      }
      case "gs": {
        const name = lastName();
        if (name) {
          const extGStates = resources ? lookupDictionary(context, resources.get(PDFName.of("ExtGState"))) : undefined;
          const ext = extGStates ? lookupDictionary(context, extGStates.get(PDFName.of(name))) : undefined;
          if (ext) {
            const ca = readDictNumber(context, ext, "ca");
            const CA = readDictNumber(context, ext, "CA");
            if (ca !== undefined) state.fillAlpha = Math.max(0, Math.min(1, ca));
            if (CA !== undefined) state.strokeAlpha = Math.max(0, Math.min(1, CA));
          }
        }
        break;
      }
      case "g":
      case "G": {
        const values = numbers(1);
        if (values) {
          if (operator === "g") state.fillColor = [values[0]];
          else state.strokeColor = [values[0]];
        }
        break;
      }
      case "rg":
      case "RG": {
        const values = numbers(3);
        if (values) {
          if (operator === "rg") state.fillColor = [...values];
          else state.strokeColor = [...values];
        }
        break;
      }
      case "k":
      case "K": {
        const values = numbers(4);
        if (values) {
          if (operator === "k") state.fillColor = [...values];
          else state.strokeColor = [...values];
        }
        break;
      }
      case "re": {
        const values = numbers(4);
        if (values) {
          const [x, y, width, height] = values;
          addTransformedPoint(x, y);
          addTransformedPoint(x + width, y);
          addTransformedPoint(x + width, y + height);
          addTransformedPoint(x, y + height);
        }
        break;
      }
      case "m":
      case "l": {
        const values = numbers(2);
        if (values) addTransformedPoint(values[0], values[1]);
        break;
      }
      case "c": {
        const values = numbers(6);
        if (values) {
          addTransformedPoint(values[0], values[1]);
          addTransformedPoint(values[2], values[3]);
          addTransformedPoint(values[4], values[5]);
        }
        break;
      }
      case "v":
      case "y": {
        const values = numbers(4);
        if (values) {
          addTransformedPoint(values[0], values[1]);
          addTransformedPoint(values[2], values[3]);
        }
        break;
      }
      case "h":
      case "n":
        if (operator === "n") pathPoints.length = 0;
        break;
      case "f":
      case "F":
      case "f*": {
        const bbox = consumePath();
        if (bbox) paints.push({ kind: "fill", ...bbox, color: [...state.fillColor], alpha: state.fillAlpha });
        break;
      }
      case "S":
      case "s": {
        const bbox = consumePath();
        if (bbox) paints.push({ kind: "stroke", ...bbox, color: [...state.strokeColor], alpha: state.strokeAlpha });
        break;
      }
      case "B":
      case "B*":
      case "b":
      case "b*": {
        const bbox = consumePath();
        if (bbox) {
          paints.push({ kind: "fill", ...bbox, color: [...state.fillColor], alpha: state.fillAlpha });
          paints.push({ kind: "stroke", ...bbox, color: [...state.strokeColor], alpha: state.strokeAlpha });
        }
        break;
      }
      case "Do": {
        const name = lastName();
        const xObjects = resources ? lookupDictionary(context, resources.get(PDFName.of("XObject"))) : undefined;
        const xObject = name && xObjects ? lookupStream(context, xObjects.get(PDFName.of(name))) : undefined;
        if (name && xObject) {
          const bboxArray = context.lookup(xObject.dict.get(PDFName.of("BBox")));
          const bbox = readNumberArray(context, bboxArray instanceof PDFArray ? bboxArray : undefined, 4) ?? [
            0, 0, 1, 1,
          ];
          const matrixArray = context.lookup(xObject.dict.get(PDFName.of("Matrix")));
          const matrix =
            (readNumberArray(context, matrixArray instanceof PDFArray ? matrixArray : undefined, 6) as
              Matrix | undefined) ?? ([...IDENTITY_MATRIX] as Matrix);
          const corners: Array<[number, number]> = [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[1]],
            [bbox[2], bbox[3]],
            [bbox[0], bbox[3]],
          ];
          let minX = Number.POSITIVE_INFINITY;
          let minY = Number.POSITIVE_INFINITY;
          let maxX = Number.NEGATIVE_INFINITY;
          let maxY = Number.NEGATIVE_INFINITY;
          for (const [x, y] of corners) {
            const [mx, my] = applyMatrixPoint(matrix, x, y);
            const [px, py] = applyMatrixPoint(state.ctm, mx, my);
            if (px < minX) minX = px;
            if (py < minY) minY = py;
            if (px > maxX) maxX = px;
            if (py > maxY) maxY = py;
          }
          placements.push({
            name,
            minX,
            minY,
            maxX,
            maxY,
            streamText: decodeStream(xObject),
            ctm: [...state.ctm] as Matrix,
            matrix,
            fillAlpha: state.fillAlpha,
            strokeAlpha: state.strokeAlpha,
          });
        }
        break;
      }
      default:
        break;
    }
    operands = [];
  }
  return { paints, placements };
}

/** Painted shapes produced by the page's own /Contents streams (no Form XObjects). */
export function pageContentPaints(pdf: PDFDocument, pageIndex: number): ContentPaint[] {
  return interpretPageGraphics(pdf, pageIndex).paints;
}

/** Do calls in the page's own /Contents streams with their effective placement in PDF user space. */
export function pageContentXObjectPlacements(pdf: PDFDocument, pageIndex: number): ContentXObjectPlacement[] {
  return interpretPageGraphics(pdf, pageIndex).placements;
}
