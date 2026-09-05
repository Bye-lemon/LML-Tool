import { buildAffineMatrix } from "@/lib/affine-warp/matrix";
import { resolveAffineOutput } from "@/lib/affine-warp/warp";
import type { CvOp } from "./ops";

/** A hard bound before allocating an intermediate RGBA buffer (256 MiB). */
export const MAX_VISUAL_PIXELS = 64 * 1024 * 1024;
export const MAX_VISUAL_SIDE = 32768;

export function assertVisualDimensions(width: number, height: number): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_VISUAL_SIDE ||
    height > MAX_VISUAL_SIDE ||
    width * height > MAX_VISUAL_PIXELS
  ) {
    throw new Error(
      `图像尺寸 ${width}×${height} 超出处理上限（单边 ${MAX_VISUAL_SIDE}、总计 ${MAX_VISUAL_PIXELS} 像素）`,
    );
  }
}

export function assertOperationAllocation(image: Pick<ImageData, "width" | "height">, op: CvOp): void {
  assertVisualDimensions(image.width, image.height);
  if (!op.enabled) return;
  let width = image.width;
  let height = image.height;
  if (op.type === "resize") {
    width = op.mode === "scale" ? Math.max(1, Math.round(width * op.scale)) : op.width;
    height = op.mode === "scale" ? Math.max(1, Math.round(height * op.scale)) : op.height;
  } else if (op.type === "reshape") {
    width = op.width;
    height = op.height;
    if (op.mode === "reinterpret" && width * height !== image.width * image.height) {
      throw new Error(`reinterpret 要求宽×高=${image.width * image.height}（当前 ${width * height}）`);
    }
  } else if (op.type === "perspectiveWarp") {
    width = op.outW;
    height = op.outH;
  } else if (op.type === "affineWarp") {
    const output = resolveAffineOutput(op, width, height, buildAffineMatrix(op, width, height));
    width = output.outW;
    height = output.outH;
  } else if (op.type === "crop" && (op.x >= width || op.y >= height)) {
    throw new Error(`裁剪起点 (${op.x}, ${op.y}) 超出当前图像 ${width}×${height}`);
  }
  assertVisualDimensions(width, height);
}
