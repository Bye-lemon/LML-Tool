import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { CannyParams } from "./params";

export function buildCannyOpenCvScript(params: CannyParams): string {
  const header = buildOpenCvScriptHeader("边缘 Canny");
  const k = Math.max(1, Math.round(params.blurRadius) * 2 + 1);
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    blur_k = ${pyLiteral(k)}
    if blur_k > 1:
        gray = cv2.GaussianBlur(gray, (blur_k, blur_k), 0)
    edges = cv2.Canny(
        gray,
        threshold1=${pyLiteral(params.t1)},
        threshold2=${pyLiteral(params.t2)},
        L2gradient=${pyLiteral(!!params.l2gradient)},
    )
    cv2.imwrite(str(OUTPUT_PATH), edges)
    print(f"wrote edges -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
