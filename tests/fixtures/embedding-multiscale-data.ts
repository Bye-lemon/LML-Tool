import type { VectorAnalysis, VectorMultiscaleRow } from "@/lib/nlp-vector-lab";

export const row: VectorMultiscaleRow = {
  k: 5,
  density: { mean: 0.7, std: 0.1, min: 0.1, max: 0.9, p01: 0.1, p50: 0.7, p95: 0.9 },
  densityMeanCi: { lower: 0.6, upper: 0.8 },
  densityHistogram: [{ x: 0.7, count: 2 }],
  hubHistogram: [{ x: 1, count: 3 }],
  lorenz: [
    { population: 0, share: 0 },
    { population: 1, share: 1 },
  ],
  gini: 0.3,
  top1Share: 0.1,
  top5Share: 0.25,
  p005Threshold: 0.1,
  p005Rate: 0.005,
  p01Threshold: 0.2,
  p01Rate: 0.01,
  threeSigmaThreshold: 0.1,
  threeSigmaRate: 0,
  madThreshold: null,
  madRate: null,
  anchors: [
    { line: 7, density: 0.1, p005: true, p01: true, threeSigma: false, mad: null },
    { line: 42, density: 0.8, p005: false, p01: false, threeSigma: false, mad: null },
  ],
  hubs: [
    { line: 7, count: 1 },
    { line: 42, count: 9 },
    { line: 99, count: 0 },
  ],
};
export const report = {
  k: 5,
  multiscaleProfile: {
    rows: [row, { ...row, k: 10, top5Share: 0.4, densityMeanCi: { lower: 0.4, upper: 0.6 } }],
    ciUnavailableReason: null,
    confidenceLevel: 0.95,
    bootstrapReplicates: 1000,
  },
  structure: {
    purity: [
      { k: 5, normalizedEntropy: 0.5 },
      { k: 10, normalizedEntropy: 0.8 },
    ],
  },
} as VectorAnalysis;
