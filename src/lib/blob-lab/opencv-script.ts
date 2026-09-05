import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { BlobLabParams } from "./params";

export function buildBlobLabOpenCvScript(params: BlobLabParams): string {
  const header = buildOpenCvScriptHeader("Blob 连通域");
  const threshType = params.invert ? "cv2.THRESH_BINARY_INV" : "cv2.THRESH_BINARY";
  const threshBlock =
    params.mode === "otsu"
      ? `    _, mask = cv2.threshold(gray, 0, 255, ${threshType} | cv2.THRESH_OTSU)`
      : `    _, mask = cv2.threshold(gray, ${pyLiteral(params.thresh)}, 255, ${threshType})`;
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
${threshBlock}
    n, labels, stats, centroids = cv2.connectedComponentsWithStats(mask, connectivity=4)
    min_area = ${pyLiteral(params.minArea)}
    max_area = ${pyLiteral(params.maxArea)}
    min_circ = ${pyLiteral(params.minCircularity)}
    max_circ = ${pyLiteral(params.maxCircularity)}
    overlay = bgr.copy()
    kept = 0
    for i in range(1, n):
        area = int(stats[i, cv2.CC_STAT_AREA])
        if area < min_area:
            continue
        if max_area > 0 and area > max_area:
            continue
        x, y, w, h = (int(stats[i, cv2.CC_STAT_LEFT]), int(stats[i, cv2.CC_STAT_TOP]),
                      int(stats[i, cv2.CC_STAT_WIDTH]), int(stats[i, cv2.CC_STAT_HEIGHT]))
        comp = (labels == i).astype(np.uint8) * 255
        # The page reports 4-neighbour boundary pixels, not polygon arc length.
        cross = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3))
        interior = cv2.erode(comp, cross, borderType=cv2.BORDER_CONSTANT, borderValue=0)
        peri = float(np.count_nonzero((comp > 0) & (interior == 0)))
        circ = min(1.0, 4.0 * np.pi * area / (peri * peri)) if peri > 0 else 0.0
        if circ < min_circ or circ > max_circ:
            continue
        kept += 1
        cv2.rectangle(overlay, (x, y), (x + w, y + h), (0, 255, 0), 2)
        cx, cy = centroids[i]
        cv2.circle(overlay, (int(cx), int(cy)), 2, (0, 0, 255), -1)
    cv2.imwrite(str(OUTPUT_PATH), overlay)
    print(f"blobs={kept} wrote -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
