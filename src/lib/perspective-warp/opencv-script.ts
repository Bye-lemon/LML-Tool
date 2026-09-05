import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import { destinationQuad, type PerspectiveWarpParams, type Point } from "./params";
import type { GeometrySampling } from "@/lib/visual/geometry-sampling";

export function buildPerspectiveOpenCvBody(
  params: PerspectiveWarpParams,
  input = "bgr",
  output = "warped",
  indent = "    ",
): string {
  const src = params.points.map((p) => [p.x, p.y]);
  const dst = destinationQuad(params.outW, params.outH).map((p) => [p.x, p.y]);
  const lines = [
    `src = np.array(${pyLiteral(src)}, dtype=np.float32)`,
    `dst = np.array(${pyLiteral(dst)}, dtype=np.float32)`,
    "M = cv2.getPerspectiveTransform(src, dst)",
    `${output} = cv2.warpPerspective(${input}, M, (${pyLiteral(params.outW)}, ${pyLiteral(params.outH)}), flags=${params.interp === "nearest" ? "cv2.INTER_NEAREST" : "cv2.INTER_LINEAR"}, borderMode=cv2.BORDER_CONSTANT, borderValue=${params.opaqueBackground ? "(0, 0, 0, 255)" : "0"})`,
  ];
  if (params.opaqueBackground) {
    lines.push(`if ${output}.ndim == 3 and ${output}.shape[2] == 4:`, `    ${output}[:, :, 3] = 255`);
  }
  return lines.map((line) => indent + line).join("\n");
}

export function buildPerspectiveWarpOpenCvScript(
  points: Point[],
  outW: number,
  outH: number,
  sampling: GeometrySampling = {},
): string {
  const header = buildOpenCvScriptHeader("透视矫正", ["Point order: TL, TR, BR, BL (image pixel coords)"]);
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_UNCHANGED)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${buildPerspectiveOpenCvBody({ points, outW, outH, ...sampling })}
    cv2.imwrite(str(OUTPUT_PATH), warped)
    print(f"wrote warped -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
