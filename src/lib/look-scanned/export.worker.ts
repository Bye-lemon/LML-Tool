import { PDFDocument } from "pdf-lib";
import { runScanEffects } from "./pipeline";
import { validateScanParams, type ScanParams } from "./params";

let pdf: PDFDocument | undefined;
self.onmessage = async (
  event: MessageEvent<{
    kind: "page" | "finish";
    pixels: ArrayBuffer;
    width: number;
    height: number;
    widthPt: number;
    heightPt: number;
    params: ScanParams;
    seed: string;
  }>,
) => {
  try {
    const message = event.data;
    if (message.kind === "finish") {
      if (!pdf) throw new Error("没有可导出的页面");
      const bytes = await pdf.save();
      self.postMessage({ bytes: bytes.buffer }, { transfer: [bytes.buffer] });
      pdf = undefined;
      return;
    }
    const error = validateScanParams(message.params);
    if (error) throw new Error(error);
    pdf ??= await PDFDocument.create();
    const source = new ImageData(new Uint8ClampedArray(message.pixels), message.width, message.height);
    const image = runScanEffects(source, message.params, message.seed);
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建后台图像上下文");
    context.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: message.params.jpegQuality / 100 });
    const jpeg = await pdf.embedJpg(await blob.arrayBuffer());
    const page = pdf.addPage([message.widthPt, message.heightPt]);
    page.drawImage(jpeg, { x: 0, y: 0, width: message.widthPt, height: message.heightPt });
    self.postMessage({ completed: true });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
