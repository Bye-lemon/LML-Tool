function getCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建 Canvas 上下文");
  return { canvas, ctx };
}

export function imageDataToCanvas(img: ImageData): HTMLCanvasElement {
  const { canvas, ctx } = getCanvas(img.width, img.height);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error("图片编码失败"));
        else resolve(blob);
      },
      type,
      quality,
    );
  });
}

export async function imageDataToJpegBytes(img: ImageData, quality: number): Promise<Uint8Array> {
  const canvas = imageDataToCanvas(img);
  const q = Math.min(1, Math.max(0.01, quality / 100));
  const blob = await canvasToBlob(canvas, "image/jpeg", q);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function imageDataToPngBytes(img: ImageData): Promise<Uint8Array> {
  const canvas = imageDataToCanvas(img);
  const blob = await canvasToBlob(canvas, "image/png");
  return new Uint8Array(await blob.arrayBuffer());
}
