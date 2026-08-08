import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { CvOp, CvPipeline } from "./ops";

function emitOp(op: CvOp, indent: string): string {
  switch (op.type) {
    case "crop":
      return `${indent}img = img[${pyLiteral(op.y)}:${pyLiteral(op.y + op.height)}, ${pyLiteral(op.x)}:${pyLiteral(op.x + op.width)}]`;
    case "grayscale":
      return `${indent}img = cv2.cvtColor(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)`;
    case "equalize":
      return `${indent}ycrcb = cv2.cvtColor(img, cv2.COLOR_BGR2YCrCb)\n${indent}y, cr, cb = cv2.split(ycrcb)\n${indent}y = cv2.equalizeHist(y)\n${indent}img = cv2.cvtColor(cv2.merge([y, cr, cb]), cv2.COLOR_YCrCb2BGR)`;
    case "blur": {
      const k = Math.max(1, Math.round(op.radius) * 2 + 1);
      return `${indent}img = cv2.blur(img, (${pyLiteral(k)}, ${pyLiteral(k)}))`;
    }
    case "hsvInRange":
      return `${indent}hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)\n${indent}mask = cv2.inRange(hsv, np.array([${pyLiteral(op.range.hmin)}, ${pyLiteral(op.range.smin)}, ${pyLiteral(op.range.vmin)}], np.uint8), np.array([${pyLiteral(op.range.hmax)}, ${pyLiteral(op.range.smax)}, ${pyLiteral(op.range.vmax)}], np.uint8))\n${indent}img = cv2.cvtColor(mask, cv2.COLOR_GRAY2BGR)`;
    case "morphOpen":
      return `${indent}k = cv2.getStructuringElement(cv2.MORPH_RECT, (${pyLiteral(op.kernel)}, ${pyLiteral(op.kernel)}))\n${indent}img = cv2.morphologyEx(img, cv2.MORPH_OPEN, k, iterations=${pyLiteral(op.iterations)})`;
    case "morphClose":
      return `${indent}k = cv2.getStructuringElement(cv2.MORPH_RECT, (${pyLiteral(op.kernel)}, ${pyLiteral(op.kernel)}))\n${indent}img = cv2.morphologyEx(img, cv2.MORPH_CLOSE, k, iterations=${pyLiteral(op.iterations)})`;
    case "distanceTransform":
      return `${indent}gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${indent}_, binmask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)\n${indent}dist = cv2.distanceTransform(binmask, cv2.DIST_L2, 5)\n${indent}img = cv2.cvtColor(cv2.normalize(dist, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8), cv2.COLOR_GRAY2BGR)`;
    case "clahe":
      return `${indent}lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)\n${indent}l, a, b = cv2.split(lab)\n${indent}clahe = cv2.createCLAHE(clipLimit=${pyLiteral(op.clipLimit)}, tileGridSize=(${pyLiteral(op.tilesX)}, ${pyLiteral(op.tilesY)}))\n${indent}img = cv2.cvtColor(cv2.merge([clahe.apply(l), a, b]), cv2.COLOR_LAB2BGR)`;
    case "gamma":
      return `${indent}inv = 1.0 / max(${pyLiteral(op.gamma)}, 1e-6)\n${indent}table = np.array([((i / 255.0) ** inv) * 255 for i in range(256)]).astype("uint8")\n${indent}img = cv2.LUT(img, table)`;
    case "canny": {
      const k = Math.max(1, Math.round(op.blurRadius) * 2 + 1);
      return `${indent}gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${indent}if ${pyLiteral(k)} > 1:\n${indent}    gray = cv2.GaussianBlur(gray, (${pyLiteral(k)}, ${pyLiteral(k)}), 0)\n${indent}edges = cv2.Canny(gray, ${pyLiteral(op.t1)}, ${pyLiteral(op.t2)}, L2gradient=${pyLiteral(!!op.l2gradient)})\n${indent}img = cv2.cvtColor(edges, cv2.COLOR_GRAY2BGR)`;
    }
    case "threshold": {
      const ttype = op.invert ? "cv2.THRESH_BINARY_INV" : "cv2.THRESH_BINARY";
      if (op.mode === "global") {
        return `${indent}gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${indent}_, m = cv2.threshold(gray, ${pyLiteral(op.thresh)}, 255, ${ttype})\n${indent}img = cv2.cvtColor(m, cv2.COLOR_GRAY2BGR)`;
      }
      if (op.mode === "otsu") {
        return `${indent}gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${indent}_, m = cv2.threshold(gray, 0, 255, ${ttype} | cv2.THRESH_OTSU)\n${indent}img = cv2.cvtColor(m, cv2.COLOR_GRAY2BGR)`;
      }
      const adaptive = op.mode === "adaptive-mean" ? "cv2.ADAPTIVE_THRESH_MEAN_C" : "cv2.ADAPTIVE_THRESH_GAUSSIAN_C";
      return `${indent}gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${indent}m = cv2.adaptiveThreshold(gray, 255, ${adaptive}, ${ttype}, ${pyLiteral(op.blockSize)}, ${pyLiteral(op.C)})\n${indent}img = cv2.cvtColor(m, cv2.COLOR_GRAY2BGR)`;
    }
    case "perspectiveWarp": {
      const src = op.points.map((p) => [Math.round(p.x), Math.round(p.y)]);
      const dst = [
        [0, 0],
        [op.outW - 1, 0],
        [op.outW - 1, op.outH - 1],
        [0, op.outH - 1],
      ];
      return `${indent}src = np.array(${pyLiteral(src)}, dtype=np.float32)\n${indent}dst = np.array(${pyLiteral(dst)}, dtype=np.float32)\n${indent}M = cv2.getPerspectiveTransform(src, dst)\n${indent}img = cv2.warpPerspective(img, M, (${pyLiteral(op.outW)}, ${pyLiteral(op.outH)}))`;
    }
    default:
      return `${indent}# unsupported op`;
  }
}

export function buildCvBenchOpenCvScript(pipeline: CvPipeline): string {
  const header = buildOpenCvScriptHeader("图像调试台", ["Ops run in listed order; disabled ops are skipped."]);
  const enabled = pipeline.ops.filter((o) => o.enabled);
  const body =
    enabled.length === 0
      ? "    # (no enabled ops)"
      : enabled.map((op, i) => `    # ${i + 1}. ${op.type}\n${emitOp(op, "    ")}`).join("\n");
  return `${header}def main() -> None:
    img = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
${body}
    cv2.imwrite(str(OUTPUT_PATH), img)
    print(f"wrote pipeline result -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
