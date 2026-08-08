import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { ColorLabParams } from "./params";

const SPACE_CVT: Record<string, string> = {
  rgb: "cv2.COLOR_BGR2RGB",
  hsv: "cv2.COLOR_BGR2HSV",
  lab: "cv2.COLOR_BGR2LAB",
  ycrcb: "cv2.COLOR_BGR2YCrCb",
};

export function buildColorLabOpenCvScript(params: ColorLabParams): string {
  const header = buildOpenCvScriptHeader("色彩与光照");
  if (params.viewMode === "space") {
    return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    converted = cv2.cvtColor(bgr, ${SPACE_CVT[params.colorSpace] ?? "cv2.COLOR_BGR2RGB"})
    chans = cv2.split(converted)
    for i, ch in enumerate(chans):
        out = OUTPUT_PATH.with_name(f"{OUTPUT_PATH.stem}_ch{i}{OUTPUT_PATH.suffix}")
        cv2.imwrite(str(out), ch)
        print(f"wrote channel {i} -> {out}")


if __name__ == "__main__":
    main()
`;
  }

  let body = "";
  switch (params.enhance) {
    case "clahe":
      body = `    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=${pyLiteral(params.clahe.clipLimit)}, tileGridSize=(${pyLiteral(params.clahe.tilesX)}, ${pyLiteral(params.clahe.tilesY)}))
    l2 = clahe.apply(l)
    out = cv2.cvtColor(cv2.merge([l2, a, b]), cv2.COLOR_LAB2BGR)`;
      break;
    case "gamma":
      body = `    inv = 1.0 / max(${pyLiteral(params.gamma)}, 1e-6)
    table = np.array([((i / 255.0) ** inv) * 255 for i in range(256)]).astype("uint8")
    out = cv2.LUT(bgr, table)`;
      break;
    case "brightness":
      body = `    out = cv2.convertScaleAbs(bgr, alpha=${pyLiteral(params.contrast)}, beta=${pyLiteral(params.brightness)})`;
      break;
    case "histEqualize":
      body = `    ycrcb = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    y, cr, cb = cv2.split(ycrcb)
    y2 = cv2.equalizeHist(y)
    out = cv2.cvtColor(cv2.merge([y2, cr, cb]), cv2.COLOR_YCrCb2BGR)`;
      break;
    case "histStretch":
      body = `    ycrcb = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb)
    y, cr, cb = cv2.split(ycrcb)
    lo = np.percentile(y, ${pyLiteral(params.histStretch.lowPercentile)})
    hi = np.percentile(y, ${pyLiteral(params.histStretch.highPercentile)})
    y2 = np.clip((y.astype(np.float32) - lo) * (255.0 / max(hi - lo, 1e-6)), 0, 255).astype(np.uint8)
    out = cv2.cvtColor(cv2.merge([y2, cr, cb]), cv2.COLOR_YCrCb2BGR)`;
      break;
    default:
      body = "    out = bgr";
  }

  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${body}
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote enhance -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
