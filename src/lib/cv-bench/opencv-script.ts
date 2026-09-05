import { buildAffineOpenCvBody } from "@/lib/affine-warp/opencv-script";
import { buildPerspectiveOpenCvBody } from "@/lib/perspective-warp/opencv-script";
import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import { OPENCV_ENGINE } from "@/lib/visual/opencv-runtime";
import { MAX_VISUAL_PIXELS, MAX_VISUAL_SIDE } from "./allocation";
import type { CvOp, CvPipeline } from "./ops";
import { validatePipeline } from "./schema";

function block(lines: string[], indent: string): string {
  return lines.map((line) => indent + line).join("\n");
}

function emitOp(op: CvOp, indent: string): string {
  const p = pyLiteral;
  switch (op.type) {
    case "crop":
      return block(
        [
          "h, w = img.shape[:2]",
          `x, y = ${p(op.x)}, ${p(op.y)}`,
          "if x >= w or y >= h:",
          '    raise ValueError("crop origin lies outside the current image")',
          `img = img[y:min(h, y + ${p(op.height)}), x:min(w, x + ${p(op.width)})].copy()`,
        ],
        indent,
      );
    case "grayscale":
      return block(["img = _with_alpha(_gray(img), img)"], indent);
    case "equalize":
    case "clahe":
      return block(
        [
          "lab = cv2.cvtColor(_bgr(img), cv2.COLOR_BGR2LAB)",
          "lightness, a, b = cv2.split(lab)",
          ...(op.type === "equalize"
            ? ["lightness = cv2.equalizeHist(lightness)"]
            : [
                `clahe = cv2.createCLAHE(clipLimit=${p(op.clipLimit)}, tileGridSize=(${p(op.tilesX)}, ${p(op.tilesY)}))`,
                "lightness = clahe.apply(lightness)",
              ]),
          "color = cv2.cvtColor(cv2.merge([lightness, a, b]), cv2.COLOR_LAB2BGR)",
          "img = _with_alpha(color, img)",
        ],
        indent,
      );
    case "blur":
    case "filter": {
      if (op.radius === 0 && (op.type === "blur" || op.kind !== "bilateral")) {
        return block(["img = img.copy()  # radius zero is an identity operation"], indent);
      }
      if (op.type === "filter" && op.kind === "unsharp" && op.amount === 0) {
        return block(["img = img.copy()  # zero sharpening amount"], indent);
      }
      const kernel = op.radius * 2 + 1;
      const kind = op.type === "blur" ? "box" : op.kind;
      const lines = ["color = _bgr(img)"];
      if (kind === "box") {
        lines.push(
          `filtered = cv2.blur(color, (${kernel}, ${kernel}), anchor=(-1, -1), borderType=cv2.BORDER_REPLICATE)`,
        );
      } else if (kind === "gaussian") {
        lines.push(
          `filtered = cv2.GaussianBlur(color, (${kernel}, ${kernel}), sigmaX=0, sigmaY=0, borderType=cv2.BORDER_REPLICATE)`,
        );
      } else if (kind === "median") {
        lines.push(`filtered = cv2.medianBlur(color, ${kernel})  # OpenCV uses BORDER_REPLICATE`);
      } else if (op.type === "filter" && kind === "bilateral") {
        lines.push(
          `filtered = cv2.bilateralFilter(color, d=${op.bilateralRadius * 2 + 1}, sigmaColor=${p(op.sigmaColor)}, sigmaSpace=${p(op.sigmaSpace)}, borderType=cv2.BORDER_REPLICATE)`,
        );
      } else if (op.type === "filter" && kind === "unsharp") {
        lines.push(
          `blurred = cv2.GaussianBlur(color, (${kernel}, ${kernel}), sigmaX=0, sigmaY=0, borderType=cv2.BORDER_REPLICATE)`,
          `filtered = cv2.addWeighted(color, ${p(1 + op.amount)}, blurred, ${p(-op.amount)}, 0)`,
        );
        if (op.threshold > 0) {
          lines.push(
            "difference = cv2.absdiff(color, blurred)",
            `cutoff = np.full_like(difference, ${Math.ceil(op.threshold)})`,
            "mask = cv2.compare(difference, cutoff, cv2.CMP_GE)",
            "filtered = cv2.copyTo(filtered, mask, color.copy())  # threshold each channel separately",
          );
        }
      }
      lines.push("img = _with_alpha(filtered, img)");
      return block(lines, indent);
    }
    case "hsvInRange":
      return block(
        [
          "hsv = cv2.cvtColor(_bgr(img), cv2.COLOR_BGR2HSV)",
          `lower = np.array(${p([op.range.hmin, op.range.smin, op.range.vmin])}, dtype=np.uint8)`,
          `upper = np.array(${p([op.range.hmax, op.range.smax, op.range.vmax])}, dtype=np.uint8)`,
          "if int(lower[0]) <= int(upper[0]):",
          "    mask = cv2.inRange(hsv, lower, upper)",
          "else:",
          "    high = np.array([180, upper[1], upper[2]], dtype=np.uint8)",
          "    low = np.array([0, lower[1], lower[2]], dtype=np.uint8)",
          "    mask = cv2.bitwise_or(cv2.inRange(hsv, lower, high), cv2.inRange(hsv, low, upper))",
          "img = _opaque(mask)",
        ],
        indent,
      );
    case "morphOpen":
    case "morphClose":
    case "morphology": {
      const kernel = op.type === "morphology" ? op.kernelSize : op.kernel;
      const shape = op.type === "morphology" ? op.shape : "rect";
      const operation = op.type === "morphology" ? op.morph : op.type === "morphOpen" ? "open" : "close";
      const binary = op.type !== "morphology" || op.binary;
      const threshold = op.type === "morphology" ? op.binaryThreshold : 127;
      return block(
        [
          "work = _gray(img)",
          ...(binary ? [`_, work = cv2.threshold(work, ${p(threshold)}, 255, cv2.THRESH_BINARY)`] : []),
          `kernel = cv2.getStructuringElement(cv2.MORPH_${shape.toUpperCase()}, (${kernel}, ${kernel}))`,
          `work = cv2.morphologyEx(work, cv2.MORPH_${operation.toUpperCase()}, kernel, iterations=${op.iterations}, borderType=cv2.BORDER_CONSTANT, borderValue=0)`,
          "img = _opaque(work)",
        ],
        indent,
      );
    }
    case "affineWarp":
      return buildAffineOpenCvBody(op, "img", "img", indent).replace(
        `${indent}img = cv2.warpAffine`,
        `${indent}_check_size(out_w, out_h)\n${indent}img = cv2.warpAffine`,
      );
    case "resize":
      return block(
        [
          `img = _resize_bgra(img, ${p(op.mode)}, ${op.width}, ${op.height}, ${p(op.scale)}, ${p(op.keepAspect)}, ${op.interp === "nearest" ? "cv2.INTER_NEAREST" : "cv2.INTER_LINEAR"})`,
        ],
        indent,
      );
    case "reshape":
      return block(
        [
          `img = _reshape_bgra(img, ${p(op.mode)}, ${op.width}, ${op.height}, (${op.fillB}, ${op.fillG}, ${op.fillR}, 255))`,
        ],
        indent,
      );
    case "distanceTransform":
      return block(
        [
          "# Native distance semantics: zero background, any nonzero gray foreground.",
          "# Add an explicit threshold step before this operation when needed.",
          "dist = cv2.distanceTransform(_gray(img), cv2.DIST_L2, cv2.DIST_MASK_PRECISE, dstType=cv2.CV_32F)",
          "normalized = cv2.normalize(dist, None, 0, 255, cv2.NORM_MINMAX, dtype=cv2.CV_8U)",
          "img = _opaque(normalized)",
        ],
        indent,
      );
    case "gamma":
      return block(
        [
          `inv_gamma = 1.0 / ${p(op.gamma)}`,
          "# Match the positive Math.round LUT; cv2.LUT processes the image, not Python loops.",
          "table = np.floor(255.0 * (np.arange(256, dtype=np.float64) / 255.0) ** inv_gamma + 0.5).astype(np.uint8)",
          "img = _with_alpha(cv2.LUT(_bgr(img), table), img)",
        ],
        indent,
      );
    case "canny": {
      const kernel = op.blurRadius * 2 + 1;
      return block(
        [
          "gray = _gray(img)",
          ...(op.blurRadius > 0
            ? [
                `gray = cv2.GaussianBlur(gray, (${kernel}, ${kernel}), sigmaX=0, sigmaY=0, borderType=cv2.BORDER_REPLICATE)`,
              ]
            : []),
          `edges = cv2.Canny(gray, ${p(op.t1)}, ${p(op.t2)}, apertureSize=3, L2gradient=${p(op.l2gradient ?? false)})`,
          "img = _opaque(edges)",
        ],
        indent,
      );
    }
    case "threshold": {
      const polarity = op.invert ? "cv2.THRESH_BINARY_INV" : "cv2.THRESH_BINARY";
      const lines = ["gray = _gray(img)"];
      if (op.mode === "global") lines.push(`_, mask = cv2.threshold(gray, ${p(op.thresh)}, 255, ${polarity})`);
      else if (op.mode === "otsu") lines.push(`_, mask = cv2.threshold(gray, 0, 255, ${polarity} | cv2.THRESH_OTSU)`);
      else
        lines.push(
          `mask = cv2.adaptiveThreshold(gray, 255, ${op.mode === "adaptive-mean" ? "cv2.ADAPTIVE_THRESH_MEAN_C" : "cv2.ADAPTIVE_THRESH_GAUSSIAN_C"}, ${polarity}, ${op.blockSize}, ${p(op.C)})`,
        );
      lines.push("img = _opaque(mask)");
      return block(lines, indent);
    }
    case "perspectiveWarp":
      return buildPerspectiveOpenCvBody(op, "img", "img", indent)
        .replace(
          `${indent}M = cv2.getPerspectiveTransform`,
          `${indent}_validate_quad(img, src)\n${indent}_check_size(${op.outW}, ${op.outH})\n${indent}M = cv2.getPerspectiveTransform`,
        )
        .replace(
          `${indent}img = cv2.warpPerspective`,
          `${indent}if not np.isfinite(M).all() or abs(cv2.determinant(M)) < 1e-12:\n${indent}    raise ValueError("perspective transform is singular")\n${indent}img = cv2.warpPerspective`,
        );
    default: {
      const unsupported: never = op;
      throw new Error(`不支持的 OpenCV 算子：${String(unsupported)}`);
    }
  }
}

/** Helpers only manage image channels, sizes and array layout; pixel algorithms use cv2. */
const helpers = `
def _check_size(width: int, height: int) -> None:
    if width < 1 or height < 1 or width > ${MAX_VISUAL_SIDE} or height > ${MAX_VISUAL_SIDE} or width * height > ${MAX_VISUAL_PIXELS}:
        raise ValueError(f"image size {width}x{height} exceeds the pipeline allocation limit")


def _as_bgra(image: np.ndarray) -> np.ndarray:
    if image is None:
        raise ValueError(f"failed to read {INPUT_PATH}")
    if image.dtype != np.uint8:
        raise ValueError("this pipeline requires 8-bit input; convert high-bit-depth images explicitly")
    _check_size(image.shape[1], image.shape[0])
    if image.ndim == 2:
        return cv2.cvtColor(image, cv2.COLOR_GRAY2BGRA)
    if image.ndim != 3 or image.shape[2] not in (1, 3, 4):
        raise ValueError("input must be gray, BGR or BGRA")
    if image.shape[2] == 1:
        return cv2.cvtColor(image, cv2.COLOR_GRAY2BGRA)
    if image.shape[2] == 3:
        return cv2.cvtColor(image, cv2.COLOR_BGR2BGRA)
    return image.copy()


def _bgr(image: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(image, cv2.COLOR_BGRA2BGR)


def _gray(image: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(image, cv2.COLOR_BGRA2GRAY)


def _opaque(gray: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(gray, cv2.COLOR_GRAY2BGRA)


def _with_alpha(color: np.ndarray, source: np.ndarray) -> np.ndarray:
    if color.ndim == 2:
        color = cv2.cvtColor(color, cv2.COLOR_GRAY2BGR)
    b, g, r = cv2.split(color)
    return cv2.merge([b, g, r, source[:, :, 3]])


def _half_up(value: float) -> int:
    return max(1, int(np.floor(value + 0.5)))


def _resize_bgra(image: np.ndarray, mode: str, tw: int, th: int, scale: float, keep_aspect: bool, interpolation: int) -> np.ndarray:
    h, w = image.shape[:2]
    if mode == "scale":
        tw, th = _half_up(w * scale), _half_up(h * scale)
    _check_size(tw, th)
    if mode == "absolute" and keep_aspect:
        scale = min(tw / w, th / h)
        dw, dh = _half_up(w * scale), _half_up(h * scale)
    else:
        dw, dh = tw, th
    resized = cv2.resize(image, (dw, dh), interpolation=interpolation)
    x, y = (tw - dw) // 2, (th - dh) // 2
    return cv2.copyMakeBorder(resized, y, th - dh - y, x, tw - dw - x,
                              cv2.BORDER_CONSTANT | cv2.BORDER_ISOLATED, value=(0, 0, 0, 255))


def _reshape_bgra(image: np.ndarray, mode: str, tw: int, th: int, fill: tuple) -> np.ndarray:
    _check_size(tw, th)
    h, w = image.shape[:2]
    if mode == "reinterpret":
        if tw * th != w * h:
            raise ValueError("reinterpret requires the same number of pixels")
        return np.ascontiguousarray(image).reshape(th, tw, 4).copy()
    px, py = (tw - w) // 2, (th - h) // 2
    sx = max(0, (w - tw) // 2) if mode == "crop" else max(0, -px)
    sy = max(0, (h - th) // 2) if mode == "crop" else max(0, -py)
    dx, dy = max(0, px), max(0, py)
    cw, ch = min(w - sx, tw - dx), min(h - sy, th - dy)
    region = np.ascontiguousarray(image[sy:sy + ch, sx:sx + cw])
    return cv2.copyMakeBorder(region, dy, th - ch - dy, dx, tw - cw - dx,
                              cv2.BORDER_CONSTANT | cv2.BORDER_ISOLATED, value=fill)


def _validate_quad(image: np.ndarray, points: np.ndarray) -> None:
    h, w = image.shape[:2]
    if np.any(points < 0) or np.any(points[:, 0] > w) or np.any(points[:, 1] > h):
        raise ValueError("perspective control points lie outside the current image")
    if abs(cv2.contourArea(points)) < 1:
        raise ValueError("perspective quadrilateral area is too small")


`;

export function buildCvBenchOpenCvScript(pipeline: CvPipeline): string {
  const enabled = validatePipeline(pipeline).ops.filter((op) => op.enabled);
  const header = buildOpenCvScriptHeader("图像调试台", [
    "Ops run in listed order; disabled ops are skipped.",
    `Toolbox backend: ${OPENCV_ENGINE}. Python executes the installed cv2 build.`,
    "Same operation contract; different OpenCV versions/builds are not guaranteed bit-exact.",
    "Working format: 8-bit BGRA. Color filters preserve alpha; masks are opaque.",
    "Use an alpha-capable output format such as PNG to retain transparency.",
  ]);
  const body =
    enabled.length === 0
      ? "    # (no enabled ops)"
      : enabled.map((op, index) => `    # ${index + 1}. ${op.type}\n${emitOp(op, "    ")}`).join("\n");
  return `${header}${helpers}def main() -> None:
    img = _as_bgra(cv2.imread(str(INPUT_PATH), cv2.IMREAD_UNCHANGED))
${body}
    if not cv2.imwrite(str(OUTPUT_PATH), img):
        raise RuntimeError(f"failed to write {OUTPUT_PATH}")
    print(f"wrote pipeline result -> {OUTPUT_PATH}; OpenCV {cv2.__version__}")


if __name__ == "__main__":
    main()
`;
}
