/** Shared preview downsampling for visual toolbox interactive paths. */

export const DEFAULT_PREVIEW_MAX_SIDE = 1024;

/**
 * Nearest-neighbor downsample so max(width, height) <= maxSide.
 * Returns the original reference when already small enough (no copy).
 */
export function downsampleForPreview(
  src: ImageData,
  maxSide: number = DEFAULT_PREVIEW_MAX_SIDE,
): { image: ImageData; scale: number } {
  const side = Math.max(src.width, src.height);
  if (side <= maxSide || maxSide <= 0) return { image: src, scale: 1 };
  const scale = maxSide / side;
  const nw = Math.max(1, Math.round(src.width * scale));
  const nh = Math.max(1, Math.round(src.height * scale));
  const out = new ImageData(nw, nh);
  const sd = src.data;
  const od = out.data;
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(src.height - 1, Math.floor(y / scale));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(src.width - 1, Math.floor(x / scale));
      const si = (sy * src.width + sx) * 4;
      const oi = (y * nw + x) * 4;
      od[oi] = sd[si]!;
      od[oi + 1] = sd[si + 1]!;
      od[oi + 2] = sd[si + 2]!;
      od[oi + 3] = sd[si + 3]!;
    }
  }
  return { image: out, scale };
}
