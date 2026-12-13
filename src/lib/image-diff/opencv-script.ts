import { buildOpenCvScriptHeader, pyLiteral } from "@/lib/visual/opencv-script";
import type { ImageDiffParams } from "./params";

export function buildImageDiffOpenCvScript(params: ImageDiffParams): string {
  const sizePolicy = params.sizePolicy ?? "strict";
  const header = buildOpenCvScriptHeader(
    "图像差分",
    [
      "Set IMAGE_A / IMAGE_B paths.",
      params.mode === "ssim" ? "SSIM uses a lightweight OpenCV approximation; for skimage see commented block." : "",
    ].filter(Boolean),
  );

  let body: string;
  if (params.mode === "abs-diff") {
    body = `    diff = cv2.absdiff(a, b)
    out = diff`;
  } else if (params.mode === "threshold") {
    body = `    diff = cv2.absdiff(a, b)
    magnitude = np.max(diff, axis=2)
    out = np.where(magnitude >= ${pyLiteral(params.thresh)}, 255, 0).astype(np.uint8)`;
  } else {
    body = `    # Lightweight SSIM-like map (Gaussian blur + luminance). For full SSIM:
    # from skimage.metrics import structural_similarity as ssim
    ga = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gb = cv2.cvtColor(b, cv2.COLOR_BGR2GRAY).astype(np.float32)
    mu1 = cv2.GaussianBlur(ga, (11, 11), 1.5)
    mu2 = cv2.GaussianBlur(gb, (11, 11), 1.5)
    mu1_sq, mu2_sq, mu1_mu2 = mu1 * mu1, mu2 * mu2, mu1 * mu2
    sig1_sq = cv2.GaussianBlur(ga * ga, (11, 11), 1.5) - mu1_sq
    sig2_sq = cv2.GaussianBlur(gb * gb, (11, 11), 1.5) - mu2_sq
    sig12 = cv2.GaussianBlur(ga * gb, (11, 11), 1.5) - mu1_mu2
    c1, c2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    ssim_map = ((2 * mu1_mu2 + c1) * (2 * sig12 + c2)) / ((mu1_sq + mu2_sq + c1) * (sig1_sq + sig2_sq + c2))
    out = np.clip(ssim_map * 255, 0, 255).astype(np.uint8)
    print("mean_ssim_approx", float(ssim_map.mean()))`;
  }

  return `${header}IMAGE_A = Path("a.png")
IMAGE_B = Path("b.png")
SIZE_POLICY = ${pyLiteral(sizePolicy)}


def main() -> None:
    a = cv2.imread(str(IMAGE_A), cv2.IMREAD_COLOR)
    b = cv2.imread(str(IMAGE_B), cv2.IMREAD_COLOR)
    if a is None or b is None:
        raise SystemExit("failed to read IMAGE_A / IMAGE_B")
    if a.shape != b.shape:
        if SIZE_POLICY != "resize-b":
            raise SystemExit("image sizes differ; use same-size images or select resize-b explicitly")
        b = cv2.resize(b, (a.shape[1], a.shape[0]), interpolation=cv2.INTER_NEAREST)
${body}
    cv2.imwrite(str(OUTPUT_PATH), out)
    print(f"wrote diff -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
