import { loadPdfJs } from "@/lib/pdfjs";
import { cloneImageData } from "./effects";

export interface ScanPage {
  imageData: ImageData;
  widthPt: number;
  heightPt: number;
  label: string;
}

export type ScanSourceKind = "pdf" | "images";

export interface ScanDocument {
  kind: ScanSourceKind;
  /** Original PDF bytes when kind === "pdf"; used to re-rasterize on DPI change. */
  pdfBytes?: Uint8Array;
  /** Decoded image pages (pixel-native) when kind === "images". */
  imagePages?: ImageData[];
  /** Content bytes used for default seed (PDF file or first image / concatenated lengths). */
  seedBytes: Uint8Array;
  baseName: string;
}

function pixelsToPoints(px: number, dpi: number): number {
  return (px * 72) / dpi;
}

function getCanvasContext(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建 Canvas 上下文");
  return { canvas, ctx };
}

export async function rasterizePdfPages(bytes: Uint8Array, dpi: number): Promise<ScanPage[]> {
  const pdfjs = await loadPdfJs();
  // pdf.js may transfer/detach the buffer — pass a copy.
  const data = bytes.slice();
  const doc = await pdfjs.getDocument({ data }).promise;
  const scale = dpi / 72;
  const pages: ScanPage[] = [];

  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale });
    const pt = page.getViewport({ scale: 1 });
    const w = Math.floor(viewport.width);
    const h = Math.floor(viewport.height);
    const { canvas, ctx } = getCanvasContext(w, h);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const imageData = ctx.getImageData(0, 0, w, h);
    pages.push({
      imageData,
      widthPt: pt.width,
      heightPt: pt.height,
      label: `第 ${i} 页`,
    });
  }
  return pages;
}

export async function decodeImageBytes(bytes: Uint8Array, label: string, dpi: number): Promise<ScanPage> {
  const blob = new Blob([Uint8Array.from(bytes)]);
  const bitmap = await createImageBitmap(blob);
  try {
    const { ctx } = getCanvasContext(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return {
      imageData,
      widthPt: pixelsToPoints(bitmap.width, dpi),
      heightPt: pixelsToPoints(bitmap.height, dpi),
      label,
    };
  } finally {
    bitmap.close();
  }
}

export async function buildPagesFromDocument(doc: ScanDocument, dpi: number): Promise<ScanPage[]> {
  if (doc.kind === "pdf") {
    if (!doc.pdfBytes) throw new Error("缺少 PDF 数据");
    return rasterizePdfPages(doc.pdfBytes, dpi);
  }
  const imgs = doc.imagePages ?? [];
  return imgs.map((img, i) => ({
    imageData: cloneImageData(img),
    widthPt: pixelsToPoints(img.width, dpi),
    heightPt: pixelsToPoints(img.height, dpi),
    label: `图片 ${i + 1}`,
  }));
}

export function createPdfDocument(bytes: Uint8Array, baseName: string): ScanDocument {
  return {
    kind: "pdf",
    pdfBytes: bytes.slice(),
    seedBytes: bytes.slice(),
    baseName: baseName.replace(/\.pdf$/i, "") || "document",
  };
}

export async function createImagesDocument(
  items: Array<{ bytes: Uint8Array; name: string }>,
  dpi: number,
): Promise<{ doc: ScanDocument; pages: ScanPage[] }> {
  if (items.length === 0) throw new Error("未选择图片");
  const pages: ScanPage[] = [];
  const imagePages: ImageData[] = [];
  const seedChunks: number[] = [];
  for (const item of items) {
    const page = await decodeImageBytes(item.bytes, item.name || `图片 ${pages.length + 1}`, dpi);
    pages.push(page);
    imagePages.push(cloneImageData(page.imageData));
    seedChunks.push(item.bytes.length, item.bytes[0] ?? 0, item.bytes[item.bytes.length - 1] ?? 0);
  }
  // Compact seed material from all images (length + edge bytes).
  const seedBytes = new Uint8Array(seedChunks.length + items.reduce((n, it) => n + Math.min(64, it.bytes.length), 0));
  let offset = 0;
  for (const v of seedChunks) seedBytes[offset++] = v & 0xff;
  for (const item of items) {
    const n = Math.min(64, item.bytes.length);
    seedBytes.set(item.bytes.subarray(0, n), offset);
    offset += n;
  }
  const first = items[0]!.name.replace(/\.(png|jpe?g|webp)$/i, "");
  const doc: ScanDocument = {
    kind: "images",
    imagePages,
    seedBytes,
    baseName: items.length === 1 ? first || "image" : `${first || "images"}-scan`,
  };
  return { doc, pages };
}

export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const;
export const PDF_EXTENSIONS = ["pdf"] as const;

export function classifyFileName(name: string): "pdf" | "image" | "unknown" {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "pdf";
  if (/\.(png|jpe?g|webp)$/i.test(lower)) return "image";
  return "unknown";
}
