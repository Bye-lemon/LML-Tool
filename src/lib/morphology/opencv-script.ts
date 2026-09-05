import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { MorphologyParams, MorphOp, MorphShape } from "./params";

function morphShapeConst(shape: MorphShape): string {
  switch (shape) {
    case "ellipse":
      return "cv2.MORPH_ELLIPSE";
    case "cross":
      return "cv2.MORPH_CROSS";
    default:
      return "cv2.MORPH_RECT";
  }
}

function morphOpConst(op: MorphOp): string {
  switch (op) {
    case "erode":
      return "cv2.MORPH_ERODE";
    case "dilate":
      return "cv2.MORPH_DILATE";
    case "open":
      return "cv2.MORPH_OPEN";
    case "close":
      return "cv2.MORPH_CLOSE";
    case "gradient":
      return "cv2.MORPH_GRADIENT";
    case "tophat":
      return "cv2.MORPH_TOPHAT";
    case "blackhat":
      return "cv2.MORPH_BLACKHAT";
    default:
      return "cv2.MORPH_OPEN";
  }
}

export function buildMorphologyOpenCvScript(params: MorphologyParams): string {
  const header = buildOpenCvScriptHeader("形态学实验室");
  const k = Math.max(1, Math.round(params.kernelSize));
  const shape = morphShapeConst(params.shape);
  const op = morphOpConst(params.op);
  const binaryPrep = params.binary
    ? `    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    _, work = cv2.threshold(gray, ${pyLiteral(params.binaryThreshold)}, 255, cv2.THRESH_BINARY)`
    : `    work = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)`;
  const apply =
    params.op === "erode"
      ? `    out = cv2.erode(work, kernel, iterations=${pyLiteral(params.iterations)}, borderType=cv2.BORDER_CONSTANT, borderValue=0)`
      : params.op === "dilate"
        ? `    out = cv2.dilate(work, kernel, iterations=${pyLiteral(params.iterations)}, borderType=cv2.BORDER_CONSTANT, borderValue=0)`
        : `    out = cv2.morphologyEx(work, ${op}, kernel, iterations=${pyLiteral(params.iterations)}, borderType=cv2.BORDER_CONSTANT, borderValue=0)`;
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${binaryPrep}
    kernel = cv2.getStructuringElement(${shape}, (${pyLiteral(k)}, ${pyLiteral(k)}))
${apply}
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote morph -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
