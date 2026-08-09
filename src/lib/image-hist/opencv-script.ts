import { buildOpenCvScriptHeader } from "@/lib/visual/opencv-script";

export function buildImageHistOpenCvScript(): string {
  const header = buildOpenCvScriptHeader("直方图分析");
  return `${header}def main() -> None:
    bgr = cv2.imread(str(INPUT_PATH), cv2.IMREAD_COLOR)
    if bgr is None:
        raise SystemExit(f"failed to read {INPUT_PATH}")
    colors = ("b", "g", "r")
    for i, name in enumerate(colors):
        hist = cv2.calcHist([bgr], [i], None, [256], [0, 256])
        print(name, "peak_bin", int(hist.argmax()), "sum", float(hist.sum()))
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    hist_g = cv2.calcHist([gray], [0], None, [256], [0, 256])
    # Draw a simple gray histogram image
    h = np.zeros((200, 256), dtype=np.uint8)
    hist_n = hist_g / (hist_g.max() + 1e-6)
    for x in range(256):
        v = int(hist_n[x, 0] * 199)
        h[200 - v : 200, x] = 255
    cv2.imwrite(str(OUTPUT_PATH), h)
    print(f"wrote gray hist preview -> {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
`;
}
