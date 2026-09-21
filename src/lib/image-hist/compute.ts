import { isLikelyGrayscale, luminance } from "@/lib/visual/image-io";

export interface ChannelHist {
  bins: Uint32Array;
  total: number;
}

export interface ImageHistograms {
  r: ChannelHist;
  g: ChannelHist;
  b: ChannelHist;
  gray: ChannelHist;
  grayscaleOnly: boolean;
}

function emptyHist(): ChannelHist {
  return { bins: new Uint32Array(256), total: 0 };
}

export function computeImageHistograms(img: ImageData): ImageHistograms {
  const r = emptyHist();
  const g = emptyHist();
  const b = emptyHist();
  const gray = emptyHist();
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    const rv = data[i]!;
    const gv = data[i + 1]!;
    const bv = data[i + 2]!;
    r.bins[rv]!++;
    g.bins[gv]!++;
    b.bins[bv]!++;
    gray.bins[luminance(rv, gv, bv)]!++;
    r.total++;
    g.total++;
    b.total++;
    gray.total++;
  }
  return { r, g, b, gray, grayscaleOnly: isLikelyGrayscale(img) };
}
