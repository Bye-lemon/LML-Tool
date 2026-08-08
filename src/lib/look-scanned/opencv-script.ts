import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { ScanParams } from "./params";

export function buildLookScannedOpenCvScript(params: ScanParams): string {
  const header = buildOpenCvScriptHeader("扫描件效果（近似）", [
    "Approximate reproduction of the desktop Canvas pipeline — not 1:1.",
    "Uses rotate / grayscale / paper tone / noise / blur / JPEG re-encode.",
  ]);
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    # Optional downscale hint from DPI (display density metaphor)
    dpi = ${pyLiteral(params.dpi)}
    scale = min(1.0, dpi / 300.0)
    if scale < 0.999:
        bgr = cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)

    skew = ${pyLiteral(params.skew)}
    if abs(skew) > 1e-3:
        h, w = bgr.shape[:2]
        M = cv2.getRotationMatrix2D((w / 2, h / 2), skew, 1.0)
        bgr = cv2.warpAffine(bgr, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

    if ${pyLiteral(params.grayscale)}:
        bgr = cv2.cvtColor(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)

    paper = ${pyLiteral(params.paperTone)}
    if paper > 0:
        warm = np.full_like(bgr, (220, 230, 245))  # warm paper in BGR-ish
        bgr = cv2.addWeighted(bgr, 1.0 - paper * 0.35, warm, paper * 0.35, 0)

    noise = ${pyLiteral(params.noise)}
    if noise > 0:
        n = np.random.normal(0, noise * 25.0, bgr.shape).astype(np.float32)
        bgr = np.clip(bgr.astype(np.float32) + n, 0, 255).astype(np.uint8)

    blur = ${pyLiteral(params.blur)}
    if blur > 0:
        k = max(1, int(round(blur * 2)) * 2 + 1)
        bgr = cv2.GaussianBlur(bgr, (k, k), blur)

    shadow = ${pyLiteral(params.edgeShadow)}
    if shadow > 0:
        h, w = bgr.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w]
        edge = np.minimum.reduce([xx, yy, w - 1 - xx, h - 1 - yy]).astype(np.float32)
        falloff = np.clip(1.0 - (edge / max(min(w, h) * 0.08, 1.0)), 0, 1) * shadow
        bgr = (bgr.astype(np.float32) * (1.0 - falloff[..., None])).astype(np.uint8)

    quality = ${pyLiteral(params.jpegQuality)}
    ok, enc = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        raise SystemExit("jpeg encode failed")
    out = cv2.imdecode(enc, cv2.IMREAD_COLOR)
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote approx scanned look -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
