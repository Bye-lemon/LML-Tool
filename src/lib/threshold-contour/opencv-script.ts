import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import { normalizeBlockSize, normalizeMorphKernel, type ThresholdContourParams } from "./params";

export function buildThresholdContourOpenCvScript(params: ThresholdContourParams): string {
  const header = buildOpenCvScriptHeader("阈值与轮廓");
  const block = normalizeBlockSize(params.blockSize);
  const kernel = normalizeMorphKernel(params.morphKernel);
  const threshType = params.invert ? "cv2.THRESH_BINARY_INV" : "cv2.THRESH_BINARY";

  let threshBlock: string;
  if (params.mode === "global") {
    threshBlock = `    _, mask = cv2.threshold(gray, ${pyLiteral(params.thresh)}, 255, ${threshType})`;
  } else if (params.mode === "otsu") {
    threshBlock = `    _, mask = cv2.threshold(gray, 0, 255, ${threshType} | cv2.THRESH_OTSU)`;
  } else if (params.mode === "adaptive-mean") {
    threshBlock = `    mask = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, ${threshType}, ${pyLiteral(block)}, ${pyLiteral(params.C)})`;
  } else {
    threshBlock = `    mask = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, ${threshType}, ${pyLiteral(block)}, ${pyLiteral(params.C)})`;
  }

  let morphBlock = "    # morph: none";
  if (params.morph === "open") {
    morphBlock = `    k = cv2.getStructuringElement(cv2.MORPH_RECT, (${pyLiteral(kernel)}, ${pyLiteral(kernel)}))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, k, iterations=${pyLiteral(params.morphIterations)})`;
  } else if (params.morph === "close") {
    morphBlock = `    k = cv2.getStructuringElement(cv2.MORPH_RECT, (${pyLiteral(kernel)}, ${pyLiteral(kernel)}))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, k, iterations=${pyLiteral(params.morphIterations)})`;
  }

  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
${threshBlock}
${morphBlock}
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    min_area = ${pyLiteral(params.minArea)}
    max_area = ${pyLiteral(params.maxArea)}
    kept = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < min_area:
            continue
        if max_area > 0 and area > max_area:
            continue
        kept.append(c)
    overlay = bgr.copy()
    cv2.drawContours(overlay, kept, -1, (0, 255, 0), 2)
    cv2.imwrite(str(OUTPUT_PATH), overlay)
    cv2.imwrite(str(OUTPUT_PATH.with_name(OUTPUT_PATH.stem + "_mask.png")), mask)
    print(f"contours={len(kept)} wrote -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
