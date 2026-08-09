import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { HoughParams } from "./params";

export function buildHoughDetectOpenCvScript(params: HoughParams): string {
  const header = buildOpenCvScriptHeader("Hough 线/圆检测");
  const k = Math.max(1, Math.round(params.blurRadius) * 2 + 1);
  const detect =
    params.mode === "lines"
      ? `    lines = cv2.HoughLinesP(
        edges,
        rho=${pyLiteral(params.rho)},
        theta=np.deg2rad(${pyLiteral(params.theta)}),
        threshold=${pyLiteral(params.threshold)},
        minLineLength=20,
        maxLineGap=10,
    )
    if lines is not None:
        for i, line in enumerate(lines[: ${pyLiteral(params.maxLines)}]):
            x1, y1, x2, y2 = line[0]
            cv2.line(overlay, (x1, y1), (x2, y2), (0, 255, 0), 2)
        print("lines", min(len(lines), ${pyLiteral(params.maxLines)}))
    else:
        print("lines", 0)`
      : `    max_r = ${pyLiteral(params.maxRadius)}
    if max_r <= 0:
        max_r = min(gray.shape[:2]) // 2
    circles = cv2.HoughCircles(
        gray,
        cv2.HOUGH_GRADIENT,
        dp=${pyLiteral(params.dp)},
        minDist=${pyLiteral(params.minDist)},
        param1=${pyLiteral(params.param1)},
        param2=${pyLiteral(params.param2)},
        minRadius=${pyLiteral(params.minRadius)},
        maxRadius=int(max_r),
    )
    if circles is not None:
        circles = np.round(circles[0, :]).astype(int)
        for i, (x, y, r) in enumerate(circles[: ${pyLiteral(params.maxCircles)}]):
            cv2.circle(overlay, (x, y), r, (0, 255, 0), 2)
            cv2.circle(overlay, (x, y), 2, (0, 0, 255), -1)
        print("circles", min(len(circles), ${pyLiteral(params.maxCircles)}))
    else:
        print("circles", 0)`;

  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    max_side = ${pyLiteral(params.maxSide)}
    h0, w0 = bgr.shape[:2]
    scale = 1.0
    if max(h0, w0) > max_side:
        scale = max_side / float(max(h0, w0))
        bgr = cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    blur_k = ${pyLiteral(k)}
    if blur_k > 1:
        gray = cv2.GaussianBlur(gray, (blur_k, blur_k), 0)
    edges = cv2.Canny(gray, ${pyLiteral(params.t1)}, ${pyLiteral(params.t2)})
    overlay = bgr.copy()
${detect}
    cv2.imwrite(str(OUTPUT_PATH), overlay)
    print(f"wrote overlay -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
