import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { AffineWarpParams } from "./params";

/** Same T(center+translation) · R · ShearX · Scale(flip) · T(-center) as matrix.ts. */
export function buildAffineOpenCvBody(
  params: AffineWarpParams,
  input = "bgr",
  output = "warped",
  indent = "    ",
): string {
  const lines = [
    `h, w = ${input}.shape[:2]`,
    "cx, cy = w / 2.0, h / 2.0",
    `angle = np.deg2rad(${pyLiteral(params.rotationDeg)})`,
    `sx = ${pyLiteral(params.scale)} * ${params.flipH ? "-1.0" : "1.0"}`,
    `sy = ${pyLiteral(params.scale)} * ${params.flipV ? "-1.0" : "1.0"}`,
    `shear = ${pyLiteral(params.shearX ?? 0)}`,
    "co, si = np.cos(angle), np.sin(angle)",
    "a, b = co * sx, (co * shear - si) * sy",
    "c, d = si * sx, (si * shear + co) * sy",
    `M = np.array([[a, b, cx + ${pyLiteral(params.translateX)} - a * cx - b * cy],`,
    `              [c, d, cy + ${pyLiteral(params.translateY)} - c * cx - d * cy]], dtype=np.float64)`,
  ];
  if (params.outputMode === "fixed") {
    lines.push(`out_w, out_h = ${pyLiteral(params.outW ?? 0)} or w, ${pyLiteral(params.outH ?? 0)} or h`);
  } else {
    lines.push(
      "corners = np.array([[0, 0, 1], [w, 0, 1], [w, h, 1], [0, h, 1]], dtype=np.float64)",
      "pts = corners @ M.T",
      "min_xy, max_xy = pts.min(axis=0), pts.max(axis=0)",
      "out_w, out_h = (max(1, int(np.ceil(v))) for v in max_xy - min_xy)",
      "M[0, 2] -= min_xy[0]",
      "M[1, 2] -= min_xy[1]",
    );
  }
  lines.push(
    `${output} = cv2.warpAffine(${input}, M, (int(out_w), int(out_h)), flags=${params.interp === "nearest" ? "cv2.INTER_NEAREST" : "cv2.INTER_LINEAR"}, borderMode=cv2.BORDER_CONSTANT, borderValue=${params.opaqueBackground ? "(0, 0, 0, 255)" : "0"})`,
  );
  if (params.opaqueBackground) {
    lines.push(`if ${output}.ndim == 3 and ${output}.shape[2] == 4:`, `    ${output}[:, :, 3] = 255`);
  }
  return lines.map((line) => indent + line).join("\n");
}

export function buildAffineWarpOpenCvScript(params: AffineWarpParams): string {
  const header = buildOpenCvScriptHeader("仿射变换", [
    "Matrix follows the page's image-coordinate rotation, shear and flip convention.",
  ]);
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_UNCHANGED)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${buildAffineOpenCvBody(params)}
    cv2.imwrite(str(OUTPUT_PATH), warped)
    print(f"wrote affine -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
