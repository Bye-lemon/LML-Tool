import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { loadPdfJs } from "../../src/lib/pdfjs";
import { createPdfDocument } from "../../src/lib/look-scanned/load";
import { openScanPageSource } from "../../src/lib/look-scanned/page-source";

const button = document.querySelector<HTMLButtonElement>("#run")!;
const status = document.querySelector<HTMLElement>("#status")!;
const results = document.querySelector<HTMLElement>("#results")!;
const canvas = document.querySelector<HTMLCanvasElement>("#preview")!;

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "正在运行";
  results.textContent = "";
  try {
    const fixture = await PDFDocument.create();
    const font = await fixture.embedFont(StandardFonts.Helvetica);
    for (let index = 1; index <= 2; index++) {
      const page = fixture.addPage([240, 320]);
      page.drawText(`PDF.js smoke page ${index}`, { x: 20, y: 270, size: 14, font });
      if (index === 2) {
        const annotation = fixture.context.obj({
          Type: "Annot",
          Subtype: "Text",
          Rect: [20, 220, 40, 240],
          Contents: PDFString.of("Worker annotation"),
          T: PDFString.of("Migration"),
        });
        page.node.set(PDFName.of("Annots"), fixture.context.obj([fixture.context.register(annotation)]));
      }
    }
    const bytes = await fixture.save();
    const pdf = await loadPdfJs();
    const checks: unknown[] = [];
    for (let round = 1; round <= 2; round++) {
      // Supplying a real Worker port makes a fake-worker fallback impossible in this smoke check.
      const port = new Worker(pdf.GlobalWorkerOptions.workerSrc, { type: "module" });
      const worker = pdf.PDFWorker.create({ port });
      const task = pdf.getDocument({ data: bytes.slice(), worker });
      try {
        const document = await task.promise;
        if (document.numPages !== 2) throw new Error("页数不匹配");
        const page = await document.getPage(2);
        const text = await page.getTextContent();
        if (!text.items.some((item) => "str" in item && item.str.includes("PDF.js smoke page 2")))
          throw new Error("第二页文本不匹配");
        const annotations = await page.getAnnotations();
        if (annotations[0]?.contentsObj?.str !== "Worker annotation") throw new Error("注释读取失败");
        const viewport = page.getViewport({ scale: 1.2, rotation: 90 });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvas, viewport }).promise;
        const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
        if (!pixels.some((channel, index) => index % 4 !== 3 && channel < 200)) throw new Error("渲染结果为空");
        checks.push({
          round,
          pages: document.numPages,
          text: "page 2",
          annotations: annotations.length,
          width: canvas.width,
          height: canvas.height,
        });
      } finally {
        await task.destroy();
        await worker.destroy();
        port.terminate();
      }
    }
    for (const dpi of [72, 144]) {
      const signal = new AbortController().signal;
      const source = await openScanPageSource(createPdfDocument(bytes, "smoke.pdf"), dpi, signal);
      try {
        const first = await source.get(0, signal),
          second = await source.get(1, signal);
        if (source.count !== 2 || first.imageData.width !== (240 * dpi) / 72) throw new Error("扫描栅格化尺寸不匹配");
        if (!second.imageData.data.some((channel, index) => index % 4 !== 3 && channel < 200))
          throw new Error("扫描栅格化结果为空");
        checks.push({
          scanningDpi: dpi,
          pages: source.count,
          width: first.imageData.width,
          height: first.imageData.height,
          cachedPages: source.cachedPages,
        });
      } finally {
        await source.dispose();
      }
    }
    const large = await PDFDocument.create();
    for (let index = 0; index < 20; index++) large.addPage([595, 842]);
    const scan = await openScanPageSource(
      createPdfDocument(await large.save(), "twenty-pages.pdf"),
      300,
      new AbortController().signal,
    );
    let peakCachedPages = 0,
      peakPreviewPixels = 0;
    try {
      for (let index = 0; index < scan.count; index++) {
        const page = await scan.get(index, new AbortController().signal, true);
        peakCachedPages = Math.max(peakCachedPages, scan.cachedPages);
        peakPreviewPixels = Math.max(peakPreviewPixels, page.imageData.width * page.imageData.height);
      }
      if (peakCachedPages > 2 || peakPreviewPixels > 1000000) throw new Error("扫描预览超过缓存或像素预算");
      checks.push({ traversalPages: scan.count, peakCachedPages, peakPreviewPixels });
    } finally {
      await scan.dispose();
    }
    results.textContent = JSON.stringify(checks, null, 2);
    status.textContent = "通过：两轮真实 Worker 文本、注释、旋转渲染与销毁；两种 DPI 扫描栅格化；20 页预览缓存上限";
  } catch (error) {
    status.textContent = `失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    button.disabled = false;
  }
});
