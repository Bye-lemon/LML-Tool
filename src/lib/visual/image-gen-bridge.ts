import { stageVisualImage } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { bytesToBase64, imageDataToPngBytes } from "./image-io";
import type { VisualAsset } from "./workspace";

/** Binary foreground means edit; provider masks encode editable pixels as transparent. */
export function visualAssetToEditMask(asset: Pick<VisualAsset, "image" | "kind">): ImageData {
  const output = new ImageData(new Uint8ClampedArray(asset.image.data), asset.image.width, asset.image.height);
  for (let index = 0; index < output.data.length; index += 4) {
    if (asset.kind === "binary-mask") output.data[index + 3] = output.data[index] >= 128 ? 0 : 255;
    output.data[index] = output.data[index + 1] = output.data[index + 2] = 0;
  }
  return output;
}
export async function stageVisualAsset(asset: VisualAsset, mask = false) {
  if (!isTauriRuntime()) throw new Error("生成编辑的文件输入需要在桌面应用中使用");
  const image = mask ? visualAssetToEditMask(asset) : asset.image;
  return stageVisualImage(bytesToBase64(await imageDataToPngBytes(image)));
}
