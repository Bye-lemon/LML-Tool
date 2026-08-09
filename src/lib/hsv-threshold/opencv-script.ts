import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { HsvRange } from "./hsv";

export function buildHsvThresholdOpenCvScript(range: HsvRange): string {
  const header = buildOpenCvScriptHeader("HSV 阈值调试 (inRange)", [
    "OpenCV H range is 0–180 for HSV.",
  ]);
  const lower = [range.hmin, range.smin, range.vmin];
  const upper = [range.hmax, range.smax, range.vmax];
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    lower = np.array(${pyLiteral(lower)}, dtype=np.uint8)
    upper = np.array(${pyLiteral(upper)}, dtype=np.uint8)
    mask = cv2.inRange(hsv, lower, upper)
    cv2.imwrite(str(OUTPUT_PATH), mask)
    print(f"wrote mask -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
