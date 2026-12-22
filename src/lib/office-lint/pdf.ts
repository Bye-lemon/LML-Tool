import {
  PDFDict,
  PDFDocument as PdfLibDocument,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFString,
  type PDFContext,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import type { OfficeDocument } from "./types";

/** Info dictionary keys that can leak authorship or client names. `Title` is intentionally preserved. */
const METADATA_FIELDS = ["Author", "Creator", "Subject", "Keywords"] as const;
const XMP_METADATA_KEY = "Metadata";

const ENCRYPT_MARKER = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74];
const TRAILER_SCAN_BYTES = 4096;
const PAGE_MODE_KEY = "PageMode";
const OUTLINES_KEY = "Outlines";
const FIRST_KEY = "First";

export type PdfMetadataField = (typeof METADATA_FIELDS)[number];

export interface PdfMetadataEntry {
  field: PdfMetadataField;
  value: string;
}

function isPdfWhitespaceOrDelimiter(byte: number): boolean {
  return (
    byte === 0x00 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0c ||
    byte === 0x0d ||
    byte === 0x20 ||
    byte === 0x25 ||
    byte === 0x28 ||
    byte === 0x29 ||
    byte === 0x2f ||
    byte === 0x3c ||
    byte === 0x3e ||
    byte === 0x5b ||
    byte === 0x5d ||
    byte === 0x7b ||
    byte === 0x7d
  );
}

/**
 * True when the trailer region of `bytes` carries an `/Encrypt` entry.
 *
 * Only the last few KiB are scanned, because the encryption dictionary key always lives in the
 * trailer (or the xref stream dictionary). This avoids false positives from page content that
 * happens to contain the literal text `/Encrypt`.
 */
export function hasEncryptMarker(bytes: Uint8Array): boolean {
  const start = Math.max(0, bytes.length - TRAILER_SCAN_BYTES);
  for (let index = start; index + ENCRYPT_MARKER.length <= bytes.length; index += 1) {
    let matched = true;
    for (let offset = 0; offset < ENCRYPT_MARKER.length; offset += 1) {
      if (bytes[index + offset] !== ENCRYPT_MARKER[offset]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    const next = bytes[index + ENCRYPT_MARKER.length];
    if (next === undefined || isPdfWhitespaceOrDelimiter(next)) return true;
  }
  return false;
}

function decodeTextValue(value: PDFObject | undefined): string {
  if (value instanceof PDFString || value instanceof PDFHexString) return value.decodeText().trim();
  if (value instanceof PDFName) return value.decodeText().trim();
  return "";
}

/**
 * PDF document model backed by pdf-lib.
 *
 * PDFs are not OPC packages, so there is no `package` field. Rule modules use the low-level
 * accessors here (info dictionary, outlines, page resources) together with pdf-lib's PDFDict /
 * PDFArray / PDFName primitives.
 */
export class PdfDocument implements OfficeDocument {
  readonly kind = "pdf" as const;
  readonly document: PdfLibDocument;
  /** The bytes this document was opened from; empty for documents constructed in memory. */
  readonly bytes: Uint8Array;

  constructor(document: PdfLibDocument, bytes: Uint8Array = new Uint8Array(0)) {
    this.document = document;
    this.bytes = bytes;
  }

  static async open(bytes: Uint8Array): Promise<PdfDocument> {
    const document = await PdfLibDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return new PdfDocument(document, bytes);
  }

  async save(): Promise<Uint8Array> {
    // pdf-lib does not implement decryption, so re-serializing an encrypted document would produce
    // a corrupt copy. Returning the untouched input keeps "check only" honest for encrypted files.
    if (this.hasEncryptDictionary()) return this.bytes;
    return this.document.save();
  }

  get context(): PDFContext {
    return this.document.context;
  }

  /** Document catalog, resolved as a plain dictionary so rules can read optional entries. */
  get catalog(): PDFDict {
    return this.document.catalog;
  }

  get pageCount(): number {
    return this.document.getPageCount();
  }

  get pages(): PDFPage[] {
    return this.document.getPages();
  }

  /**
   * True when the file is encrypted. Rules must neither decrypt it nor rewrite it: pdf-lib does not
   * implement decryption, so saving such a document would produce a corrupt copy.
   */
  get encrypted(): boolean {
    return this.hasEncryptDictionary() || hasEncryptMarker(this.bytes);
  }

  /** Info dictionary without creating one when the PDF has no document properties. */
  infoDict(): PDFDict | undefined {
    return this.resolveDict(this.document.context.trailerInfo.Info);
  }

  /** Non-empty identifying Info entries (Author / Creator / Subject / Keywords). */
  metadataEntries(): PdfMetadataEntry[] {
    const info = this.infoDict();
    if (!info) return [];
    const entries: PdfMetadataEntry[] = [];
    for (const field of METADATA_FIELDS) {
      const value = decodeTextValue(info.get(PDFName.of(field)));
      if (value) entries.push({ field, value });
    }
    return entries;
  }

  /** Removes identifying Info entries and reports which ones actually changed. */
  clearMetadata(): PdfMetadataField[] {
    const info = this.infoDict();
    if (!info) return [];
    const cleared: PdfMetadataField[] = [];
    for (const field of METADATA_FIELDS) {
      const key = PDFName.of(field);
      if (!decodeTextValue(info.get(key))) continue;
      info.delete(key);
      cleared.push(field);
    }
    return cleared;
  }

  /** Catalog `/Metadata` entry (an XMP metadata stream) when present. */
  xmpMetadata(): PDFObject | undefined {
    return this.catalog.get(PDFName.of(XMP_METADATA_KEY));
  }

  /**
   * Removes the catalog `/Metadata` reference and the XMP stream object itself.
   * pdf-lib serializes every indirect object it knows about, so deleting only the catalog entry would
   * leave the XMP package bytes in the saved file. Returns true only when the catalog entry existed.
   */
  clearXmpMetadata(): boolean {
    const key = PDFName.of(XMP_METADATA_KEY);
    const value = this.catalog.get(key);
    if (value === undefined) return false;
    this.catalog.delete(key);
    const context = this.document.context;
    if (value instanceof PDFRef) {
      context.delete(value);
    } else {
      const resolved = context.lookup(value);
      const ref = resolved === undefined ? undefined : context.getObjectRef(resolved);
      if (ref) context.delete(ref);
    }
    return true;
  }

  /** Catalog `/Outlines` dictionary, when present. */
  outlines(): PDFDict | undefined {
    return this.resolveDict(this.catalog.get(PDFName.of(OUTLINES_KEY)));
  }

  /** True when the outline tree contains at least one top-level bookmark. */
  hasBookmarks(): boolean {
    const outlines = this.outlines();
    if (!outlines) return false;
    return this.resolveDict(outlines.get(PDFName.of(FIRST_KEY))) !== undefined;
  }

  /** Current catalog `/PageMode` (for example `UseOutlines` or `UseThumbs`). */
  pageMode(): string | undefined {
    return this.resolveName(this.catalog.get(PDFName.of(PAGE_MODE_KEY)));
  }

  /** Sets catalog `/PageMode`; returns true only when the value actually changed. */
  setPageMode(mode: string): boolean {
    if (this.pageMode() === mode) return false;
    this.catalog.set(PDFName.of(PAGE_MODE_KEY), PDFName.of(mode));
    return true;
  }

  /**
   * Resources of a page, following the page-tree inheritance chain when the leaf has none
   * (pdf-lib's `PDFPageLeaf.Resources()` walks `/Parent`).
   */
  pageResources(index: number): PDFDict | undefined {
    if (index < 0 || index >= this.document.getPageCount()) return undefined;
    try {
      return this.document.getPage(index).node.Resources();
    } catch {
      return undefined;
    }
  }

  /** True when the trailer carries an `/Encrypt` dictionary that pdf-lib can resolve. */
  private hasEncryptDictionary(): boolean {
    if (this.document.isEncrypted) return true;
    const encrypt = this.document.context.trailerInfo.Encrypt;
    if (encrypt === undefined) return false;
    return this.document.context.lookup(encrypt) !== undefined;
  }

  private resolveDict(value: PDFObject | undefined): PDFDict | undefined {
    if (!value) return undefined;
    const resolved = this.document.context.lookup(value);
    return resolved instanceof PDFDict ? resolved : undefined;
  }

  private resolveName(value: PDFObject | undefined): string | undefined {
    if (!value) return undefined;
    const resolved = this.document.context.lookup(value);
    return resolved instanceof PDFName ? resolved.decodeText() : undefined;
  }
}
