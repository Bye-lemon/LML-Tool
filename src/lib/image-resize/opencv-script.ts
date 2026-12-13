import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { ImageResizeParams } from "./params";

export function buildImageResizeOpenCvScript(params: ImageResizeParams): string {
  const header = buildOpenCvScriptHeader("图像缩放");
  const interp = params.interp === "nearest" ? "cv2.INTER_NEAREST" : "cv2.INTER_LINEAR";
  let body: string;
  if (params.mode === "scale") {
    body = `    out = cv2.resize(bgr, None, fx=${pyLiteral(params.scale)}, fy=${pyLiteral(params.scale)}, interpolation=${interp})`;
  } else if (params.keepAspect) {
    body = `    tw, th = ${pyLiteral(params.width)}, ${pyLiteral(params.height)}
    h, w = bgr.shape[:2]
    scale = min(tw / w, th / h)
    nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
    resized = cv2.resize(bgr, (nw, nh), interpolation=${interp})
    out = np.zeros((th, tw, 3), dtype=np.uint8)
    x0 = (tw - nw) // 2
    y0 = (th - nh) // 2
    out[y0 : y0 + nh, x0 : x0 + nw] = resized`;
  } else {
    body = `    out = cv2.resize(bgr, (${pyLiteral(params.width)}, ${pyLiteral(params.height)}), interpolation=${interp})`;
  }
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${body}
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote resize -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
