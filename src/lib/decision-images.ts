import type { DecisionDraft } from "./decision-lab";

/** Validate before decoding; never alter the user's source image. */
export async function readDecisionImage(
  file: File,
  protocol: "systemone" | "openai",
): Promise<NonNullable<DecisionDraft["images"]>[number]> {
  let source: Blob = file;
  if (protocol === "systemone") {
    if (file.size > 16 * 1024 * 1024) throw new Error(`${file.name}：单张图片不得超过 16 MiB。`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const png = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!png && !jpeg) throw new Error(`${file.name}：仅支持 PNG、JPEG。`);
    source = new Blob([bytes], { type: png ? "image/png" : "image/jpeg" });
    if (png) {
      const view = new DataView(bytes.buffer);
      for (let offset = 8; offset + 12 <= bytes.length; ) {
        const length = view.getUint32(offset);
        if (String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)) === "acTL")
          throw new Error(`${file.name}：不支持动画 PNG。`);
        offset += 12 + length;
      }
    }
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    if (width < 280 || height < 280 || width > 1568 || height > 1568)
      throw new Error(`${file.name}：每边须为 280–1568 像素，当前 ${width} × ${height}。`);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        name: file.name,
        dataUrl: String(reader.result),
        ...(protocol === "systemone" ? { reference: `image_${crypto.randomUUID()}` } : {}),
      });
    reader.onerror = () => reject(new Error(`无法读取图片：${file.name}`));
    reader.onabort = () => reject(new Error(`读取图片已取消：${file.name}`));
    reader.readAsDataURL(source);
  });
}
