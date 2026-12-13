import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { ImageReshapeParams } from "./params";

export function buildImageReshapeOpenCvScript(params: ImageReshapeParams): string {
  const header = buildOpenCvScriptHeader("画布重塑", [
    "pad/crop are geometric; reinterpret rewraps buffer when pixel count matches.",
  ]);
  let body: string;
  if (params.mode === "pad") {
    body = `    tw, th = ${pyLiteral(params.width)}, ${pyLiteral(params.height)}
    h, w = bgr.shape[:2]
    out = np.full((th, tw, 3), (${pyLiteral(params.fillB)}, ${pyLiteral(params.fillG)}, ${pyLiteral(params.fillR)}), dtype=np.uint8)
    x0 = max(0, (tw - w) // 2)
    y0 = max(0, (th - h) // 2)
    cw, ch = min(w, tw), min(h, th)
    sx, sy = max(0, (w - tw) // 2), max(0, (h - th) // 2)
    out[y0 : y0 + ch, x0 : x0 + cw] = bgr[sy : sy + ch, sx : sx + cw]`;
  } else if (params.mode === "crop") {
    body = `    tw, th = ${pyLiteral(params.width)}, ${pyLiteral(params.height)}
    h, w = bgr.shape[:2]
    x0 = max(0, (w - tw) // 2)
    y0 = max(0, (h - th) // 2)
    out = bgr[y0 : y0 + min(th, h), x0 : x0 + min(tw, w)]
    if out.shape[0] != th or out.shape[1] != tw:
        canvas = np.zeros((th, tw, 3), dtype=np.uint8)
        canvas[: out.shape[0], : out.shape[1]] = out
        out = canvas`;
  } else {
    body = `    tw, th = ${pyLiteral(params.width)}, ${pyLiteral(params.height)}
    flat = bgr.reshape(-1, 3)
    need = tw * th
    if flat.shape[0] != need:
        raise SystemExit(f"reinterpret requires {need} pixels, got {flat.shape[0]}")
    out = flat.reshape(th, tw, 3)`;
  }
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${body}
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote reshape -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
