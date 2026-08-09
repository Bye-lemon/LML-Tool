import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { CvOp, CvPipeline } from "./ops";

function morphShapeConst(shape: string): string {
  switch (shape) {
    case "ellipse":
      return "cv2.MORPH_ELLIPSE";
    case "cross":
      return "cv2.MORPH_CROSS";
    default:
      return "cv2.MORPH_RECT";
  }
}

function morphOpConst(op: string): string {
  switch (op) {
    case "erode":
      return "cv2.MORPH_ERODE";
    case "dilate":
      return "cv2.MORPH_DILATE";
    case "open":
      return "cv2.MORPH_OPEN";
    case "close":
      return "cv2.MORPH_CLOSE";
    case "gradient":
      return "cv2.MORPH_GRADIENT";
    case "tophat":
      return "cv2.MORPH_TOPHAT";
    case "blackhat":
      return "cv2.MORPH_BLACKHAT";
    default:
      return "cv2.MORPH_OPEN";
  }
}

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
    case "morphology": {
      const k = Math.max(1, Math.round(op.kernelSize));
      const shape = morphShapeConst(op.shape);
      const mop = morphOpConst(op.morph);
      const prep = op.binary
        ? `${indent}gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)\n${indent}_, work = cv2.threshold(gray, ${pyLiteral(op.binaryThreshold)}, 255, cv2.THRESH_BINARY)`
        : `${indent}work = img`;
      const apply =
        op.morph === "erode"
          ? `${indent}out = cv2.erode(work, k, iterations=${pyLiteral(op.iterations)})`
          : op.morph === "dilate"
            ? `${indent}out = cv2.dilate(work, k, iterations=${pyLiteral(op.iterations)})`
            : `${indent}out = cv2.morphologyEx(work, ${mop}, k, iterations=${pyLiteral(op.iterations)})`;
      return `${prep}\n${indent}k = cv2.getStructuringElement(${shape}, (${pyLiteral(k)}, ${pyLiteral(k)}))\n${apply}\n${indent}img = cv2.cvtColor(out, cv2.COLOR_GRAY2BGR) if len(out.shape) == 2 else out`;
    }
    case "filter": {
      const k = Math.max(1, Math.round(op.radius) * 2 + 1);
      switch (op.kind) {
        case "box":
          return `${indent}img = cv2.blur(img, (${pyLiteral(k)}, ${pyLiteral(k)})) if ${pyLiteral(k)} > 1 else img`;
        case "gaussian":
          return `${indent}img = cv2.GaussianBlur(img, (${pyLiteral(k)}, ${pyLiteral(k)}), 0) if ${pyLiteral(k)} > 1 else img`;
        case "median":
          return `${indent}img = cv2.medianBlur(img, ${pyLiteral(k)}) if ${pyLiteral(k)} > 1 else img`;
        case "bilateral": {
          const d = Math.max(1, Math.round(op.bilateralRadius) * 2 + 1);
          return `${indent}img = cv2.bilateralFilter(img, d=${pyLiteral(d)}, sigmaColor=${pyLiteral(op.sigmaColor)}, sigmaSpace=${pyLiteral(op.sigmaSpace)})`;
        }
        case "unsharp":
          return `${indent}blur = cv2.GaussianBlur(img, (${pyLiteral(k)}, ${pyLiteral(k)}), 0) if ${pyLiteral(k)} > 1 else img\n${indent}diff = img.astype(np.float32) - blur.astype(np.float32)\n${indent}if ${pyLiteral(op.threshold)} > 0:\n${indent}    diff = np.where(np.abs(diff) >= ${pyLiteral(op.threshold)}, diff, 0)\n${indent}img = np.clip(img.astype(np.float32) + ${pyLiteral(op.amount)} * diff, 0, 255).astype(np.uint8)`;
        default:
          return `${indent}# unknown filter`;
      }
    }
    case "affineWarp": {
      return `${indent}h, w = img.shape[:2]\n${indent}cx, cy = w / 2.0, h / 2.0\n${indent}M = cv2.getRotationMatrix2D((cx, cy), ${pyLiteral(op.rotationDeg)}, ${pyLiteral(op.scale)})\n${indent}M[0, 2] += ${pyLiteral(op.translateX)}\n${indent}M[1, 2] += ${pyLiteral(op.translateY)}\n${indent}src = img\n${indent}if ${pyLiteral(op.flipH)} or ${pyLiteral(op.flipV)}:\n${indent}    code = -1 if ${pyLiteral(op.flipH)} and ${pyLiteral(op.flipV)} else (1 if ${pyLiteral(op.flipH)} else 0)\n${indent}    src = cv2.flip(src, code)\n${indent}if ${pyLiteral(op.outputMode)} == "fixed":\n${indent}    img = cv2.warpAffine(src, M, (${pyLiteral(op.outW)}, ${pyLiteral(op.outH)}))\n${indent}else:\n${indent}    corners = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)\n${indent}    pts = np.hstack([corners, np.ones((4, 1), np.float32)]) @ M.T\n${indent}    min_xy, max_xy = pts.min(0), pts.max(0)\n${indent}    Mf = M.copy(); Mf[0, 2] -= min_xy[0]; Mf[1, 2] -= min_xy[1]\n${indent}    img = cv2.warpAffine(src, Mf, (max(1, int(np.ceil(max_xy[0] - min_xy[0]))), max(1, int(np.ceil(max_xy[1] - min_xy[1])))))`;
    }
    case "resize": {
      const interp = op.interp === "nearest" ? "cv2.INTER_NEAREST" : "cv2.INTER_LINEAR";
      if (op.mode === "scale") {
        return `${indent}img = cv2.resize(img, None, fx=${pyLiteral(op.scale)}, fy=${pyLiteral(op.scale)}, interpolation=${interp})`;
      }
      if (op.keepAspect) {
        return `${indent}tw, th = ${pyLiteral(op.width)}, ${pyLiteral(op.height)}\n${indent}h, w = img.shape[:2]\n${indent}s = min(tw / w, th / h)\n${indent}nw, nh = max(1, int(round(w * s))), max(1, int(round(h * s)))\n${indent}resized = cv2.resize(img, (nw, nh), interpolation=${interp})\n${indent}canvas = np.zeros((th, tw, 3), dtype=np.uint8)\n${indent}x0, y0 = (tw - nw) // 2, (th - nh) // 2\n${indent}canvas[y0 : y0 + nh, x0 : x0 + nw] = resized\n${indent}img = canvas`;
      }
      return `${indent}img = cv2.resize(img, (${pyLiteral(op.width)}, ${pyLiteral(op.height)}), interpolation=${interp})`;
    }
    case "reshape": {
      if (op.mode === "pad") {
        return `${indent}tw, th = ${pyLiteral(op.width)}, ${pyLiteral(op.height)}\n${indent}h, w = img.shape[:2]\n${indent}out = np.full((th, tw, 3), (${pyLiteral(op.fillB)}, ${pyLiteral(op.fillG)}, ${pyLiteral(op.fillR)}), dtype=np.uint8)\n${indent}x0, y0 = max(0, (tw - w) // 2), max(0, (th - h) // 2)\n${indent}cw, ch = min(w, tw), min(h, th)\n${indent}sx, sy = max(0, (w - tw) // 2), max(0, (h - th) // 2)\n${indent}out[y0 : y0 + ch, x0 : x0 + cw] = img[sy : sy + ch, sx : sx + cw]\n${indent}img = out`;
      }
      if (op.mode === "crop") {
        return `${indent}tw, th = ${pyLiteral(op.width)}, ${pyLiteral(op.height)}\n${indent}h, w = img.shape[:2]\n${indent}x0, y0 = max(0, (w - tw) // 2), max(0, (h - th) // 2)\n${indent}img = img[y0 : y0 + min(th, h), x0 : x0 + min(tw, w)]`;
      }
      return `${indent}tw, th = ${pyLiteral(op.width)}, ${pyLiteral(op.height)}\n${indent}flat = img.reshape(-1, 3)\n${indent}need = tw * th\n${indent}if flat.shape[0] != need:\n${indent}    raise SystemExit(f"reinterpret requires {need} pixels")\n${indent}img = flat.reshape(th, tw, 3)`;
    }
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
