import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { TemplateMatchMethod } from "./params";

const METHOD_CV: Record<TemplateMatchMethod, string> = {
  sqdiff_normed: "cv2.TM_SQDIFF_NORMED",
  ccorr_normed: "cv2.TM_CCORR_NORMED",
  ccoeff_normed: "cv2.TM_CCOEFF_NORMED",
};

export function buildTemplateMatchOpenCvScript(method: TemplateMatchMethod, multiscale: boolean): string {
  const header = buildOpenCvScriptHeader("模板匹配", [
    "Set HAYSTACK_PATH and TEMPLATE_PATH.",
    multiscale ? "Multiscale: 0.5–1.5 step 0.1" : "Single scale",
  ]);
  return `${header}HAYSTACK_PATH = Path("haystack.png")
TEMPLATE_PATH = Path("template.png")
METHOD = ${METHOD_CV[method]}
MULTISCALE = ${pyLiteral(multiscale)}


def match_once(hay: np.ndarray, templ: np.ndarray):
    res = cv2.matchTemplate(hay, templ, METHOD)
    min_val, max_val, min_loc, max_loc = cv2.minMaxLoc(res)
    if METHOD in (cv2.TM_SQDIFF, cv2.TM_SQDIFF_NORMED):
        return min_loc, min_val, res
    return max_loc, max_val, res


def main() -> None:
    hay = cv2.imread(str(HAYSTACK_PATH), cv2.IMREAD_COLOR)
    templ = cv2.imread(str(TEMPLATE_PATH), cv2.IMREAD_COLOR)
    if hay is None or templ is None:
        raise SystemExit("failed to read haystack/template")
    best_loc, best_score, best_scale = (0, 0), None, 1.0
    scales = [round(x * 0.1, 1) for x in range(5, 16)] if MULTISCALE else [1.0]
    for s in scales:
        tw = max(1, int(templ.shape[1] * s))
        th = max(1, int(templ.shape[0] * s))
        if tw > hay.shape[1] or th > hay.shape[0]:
            continue
        t = templ if s == 1.0 else cv2.resize(templ, (tw, th), interpolation=cv2.INTER_AREA)
        loc, score, _ = match_once(hay, t)
        if best_score is None or (
            (METHOD in (cv2.TM_SQDIFF, cv2.TM_SQDIFF_NORMED) and score < best_score)
            or (METHOD not in (cv2.TM_SQDIFF, cv2.TM_SQDIFF_NORMED) and score > best_score)
        ):
            best_loc, best_score, best_scale = loc, score, s
    out = hay.copy()
    tw = max(1, int(templ.shape[1] * best_scale))
    th = max(1, int(templ.shape[0] * best_scale))
    cv2.rectangle(out, best_loc, (best_loc[0] + tw, best_loc[1] + th), (0, 255, 0), 2)
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"best={best_loc} score={best_score} scale={best_scale} -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
