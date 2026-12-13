import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { FilterLabParams } from "./params";

export function buildFilterLabOpenCvScript(params: FilterLabParams): string {
  const header = buildOpenCvScriptHeader("滤波实验室");
  const k = Math.max(1, Math.round(params.radius) * 2 + 1);
  let body: string;
  switch (params.kind) {
    case "box":
      body = `    out = cv2.blur(bgr, (${pyLiteral(k)}, ${pyLiteral(k)})) if ${pyLiteral(k)} > 1 else bgr`;
      break;
    case "gaussian":
      body = `    out = cv2.GaussianBlur(bgr, (${pyLiteral(k)}, ${pyLiteral(k)}), 0) if ${pyLiteral(k)} > 1 else bgr`;
      break;
    case "median":
      body = `    out = cv2.medianBlur(bgr, ${pyLiteral(k)}) if ${pyLiteral(k)} > 1 else bgr`;
      break;
    case "bilateral": {
      const d = Math.max(1, Math.round(params.bilateralRadius) * 2 + 1);
      body = `    out = cv2.bilateralFilter(bgr, d=${pyLiteral(d)}, sigmaColor=${pyLiteral(params.sigmaColor)}, sigmaSpace=${pyLiteral(params.sigmaSpace)})`;
      break;
    }
    case "unsharp":
      body = `    blur = cv2.GaussianBlur(bgr, (${pyLiteral(k)}, ${pyLiteral(k)}), 0) if ${pyLiteral(k)} > 1 else bgr
    amount = ${pyLiteral(params.amount)}
    thr = ${pyLiteral(params.threshold)}
    diff = bgr.astype(np.float32) - blur.astype(np.float32)
    if thr > 0:
        diff = np.where(np.abs(diff) >= thr, diff, 0)
    out = np.clip(bgr.astype(np.float32) + amount * diff, 0, 255).astype(np.uint8)`;
      break;
    default:
      body = "    out = bgr";
  }
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${body}
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote filter -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
