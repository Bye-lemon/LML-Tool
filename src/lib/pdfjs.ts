type PdfJsModule = typeof import("pdfjs-dist");

export const MAX_PDF_INPUT_BYTES = 64 * 1024 * 1024;
export const MAX_PDF_INDEXED_PAGES = 1000;
export const MAX_PDF_INDEXED_ANNOTATIONS = 20_000;
export const MAX_PDF_ANNOTATION_TEXT_CHARS = 8_192;

export function validatePdfInputSize(size: number): void {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_PDF_INPUT_BYTES) {
    throw new Error("PDF 文件超过 64 MiB 上限");
  }
}

let pdfModulePromise: Promise<PdfJsModule> | null = null;

export async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfModulePromise) {
    pdfModulePromise = import("pdfjs-dist").then((mod) => {
      if (!mod.GlobalWorkerOptions.workerSrc) {
        mod.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.mjs", import.meta.url).href;
      }
      return mod;
    });
  }
  return pdfModulePromise;
}

export type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
