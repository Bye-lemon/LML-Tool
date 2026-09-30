import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { loadPdfJs } from "../../src/lib/pdfjs";
import { rasterizePdfPages } from "../../src/lib/look-scanned/load";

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
      const pages = await rasterizePdfPages(bytes, dpi);
      if (pages.length !== 2 || pages[0].imageData.width !== (240 * dpi) / 72) throw new Error("扫描栅格化尺寸不匹配");
      if (!pages[1].imageData.data.some((channel, index) => index % 4 !== 3 && channel < 200))
        throw new Error("扫描栅格化结果为空");
      checks.push({
        scanningDpi: dpi,
        pages: pages.length,
        width: pages[0].imageData.width,
        height: pages[0].imageData.height,
      });
    }
    results.textContent = JSON.stringify(checks, null, 2);
    status.textContent = "通过：两轮真实 Worker 文本、注释、旋转渲染与销毁；两种 DPI 扫描栅格化";
  } catch (error) {
    status.textContent = `失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    button.disabled = false;
  }
});
