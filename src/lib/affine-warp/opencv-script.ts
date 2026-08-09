import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { AffineWarpParams } from "./params";

/** Runnable OpenCV script using page field names (rotationDeg / translateX|Y). */
export function buildAffineWarpOpenCvScript(params: AffineWarpParams): string {
  const header = buildOpenCvScriptHeader("仿射变换", [
    "Rotation is counterclockwise around image center.",
    `outputMode=${params.outputMode ?? "fit"}`,
  ]);
  const shearX = params.shearX ?? 0;
  const mode = params.outputMode ?? "fit";
  const outW = params.outW ?? 0;
  const outH = params.outH ?? 0;
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    h, w = bgr.shape[:2]
    cx, cy = w / 2.0, h / 2.0
    angle = ${pyLiteral(params.rotationDeg)}
    scale = ${pyLiteral(params.scale)}
    tx, ty = ${pyLiteral(params.translateX)}, ${pyLiteral(params.translateY)}
    flip_h, flip_v = ${pyLiteral(params.flipH)}, ${pyLiteral(params.flipV)}
    shear_x = ${pyLiteral(shearX)}

    M = cv2.getRotationMatrix2D((cx, cy), angle, scale)
    # apply shear around center: x' += shear * (y - cy)
    if abs(shear_x) > 1e-9:
        S = np.array([[1.0, shear_x, -shear_x * cy], [0.0, 1.0, 0.0]], dtype=np.float64)
        M3 = np.vstack([M, [0.0, 0.0, 1.0]]) @ np.vstack([S, [0.0, 0.0, 1.0]])
        M = M3[:2]
    M[0, 2] += tx
    M[1, 2] += ty

    src = bgr
    if flip_h or flip_v:
        code = -1 if flip_h and flip_v else (1 if flip_h else 0)
        src = cv2.flip(src, code)

    mode = ${pyLiteral(mode)}
    if mode == "fixed":
        out_w, out_h = ${pyLiteral(outW || 0)}, ${pyLiteral(outH || 0)}
        if out_w <= 0 or out_h <= 0:
            out_w, out_h = w, h
        warped = cv2.warpAffine(src, M, (int(out_w), int(out_h)), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    else:
        corners = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)
        ones = np.ones((4, 1), dtype=np.float32)
        pts = np.hstack([corners, ones]) @ M.T
        min_xy = pts.min(axis=0)
        max_xy = pts.max(axis=0)
        out_w = int(np.ceil(max_xy[0] - min_xy[0]))
        out_h = int(np.ceil(max_xy[1] - min_xy[1]))
        M_fit = M.copy()
        M_fit[0, 2] -= min_xy[0]
        M_fit[1, 2] -= min_xy[1]
        warped = cv2.warpAffine(src, M_fit, (max(1, out_w), max(1, out_h)), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)

    cv2.imwrite(str(OUTPUT_PATH), warped)
    print(f"wrote affine -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
