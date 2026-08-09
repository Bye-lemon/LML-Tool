import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { Point } from "./params";

export function buildPerspectiveWarpOpenCvScript(points: Point[], outW: number, outH: number): string {
  const header = buildOpenCvScriptHeader("透视矫正", ["Point order: TL, TR, BR, BL (image pixel coords)"]);
  const src = points.map((p) => [Math.round(p.x), Math.round(p.y)]);
  const dst = [
    [0, 0],
    [outW - 1, 0],
    [outW - 1, outH - 1],
    [0, outH - 1],
  ];
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    src = np.array(${pyLiteral(src)}, dtype=np.float32)
    dst = np.array(${pyLiteral(dst)}, dtype=np.float32)
    M = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(bgr, M, (${pyLiteral(outW)}, ${pyLiteral(outH)}))
    cv2.imwrite(str(OUTPUT_PATH), warped)
    print(f"wrote warped -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
