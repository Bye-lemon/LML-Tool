import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { ChannelRange3, InRangeSpace } from "./in-range-spaces";

const SPACE_CVT: Record<InRangeSpace, string> = {
  hsv: "cv2.COLOR_BGR2HSV",
  rgb: "cv2.COLOR_BGR2RGB",
  lab: "cv2.COLOR_BGR2LAB",
  ycrcb: "cv2.COLOR_BGR2YCrCb",
};

export function buildInRangeOpenCvScript(space: InRangeSpace, range: ChannelRange3): string {
  const header = buildOpenCvScriptHeader("色彩阈值调试 (inRange)", [
    `Color space: ${space}`,
    "OpenCV H range is 0–180 for HSV.",
  ]);
  const lower = [range.c0min, range.c1min, range.c2min];
  const upper = [range.c0max, range.c1max, range.c2max];
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    converted = cv2.cvtColor(bgr, ${SPACE_CVT[space]})
    lower = np.array(${pyLiteral(lower)}, dtype=np.uint8)
    upper = np.array(${pyLiteral(upper)}, dtype=np.uint8)
    mask = cv2.inRange(converted, lower, upper)
    cv2.imwrite(str(OUTPUT_PATH), mask)
    print(f"wrote mask -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
