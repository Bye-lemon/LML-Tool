import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { HsvRange } from "./hsv";

export function buildHsvThresholdOpenCvScript(range: HsvRange): string {
  const header = buildOpenCvScriptHeader("HSV 阈值调试 (inRange)", ["OpenCV H range is 0–180 for HSV."]);
  const lower = [range.hmin, range.smin, range.vmin];
  const upper = [range.hmax, range.smax, range.vmax];
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    lower = np.array(${pyLiteral(lower)}, dtype=np.uint8)
    upper = np.array(${pyLiteral(upper)}, dtype=np.uint8)
    if int(lower[0]) <= int(upper[0]):
        mask = cv2.inRange(hsv, lower, upper)
    else:
        high = np.array([180, upper[1], upper[2]], dtype=np.uint8)
        low = np.array([0, lower[1], lower[2]], dtype=np.uint8)
        mask = cv2.bitwise_or(cv2.inRange(hsv, lower, high), cv2.inRange(hsv, low, upper))
    cv2.imwrite(str(OUTPUT_PATH), mask)
    print(f"wrote mask -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
