import type { VectorThresholdProfile } from "@/lib/nlp-vector-lab";

// Known counts for UI tests, including a tail with no observed random pairs.
export const thresholdProfile: VectorThresholdProfile = {
  step: 0.01,
  anchorCount: 3,
  candidateCount: 121,
  scope: "full",
  weighting: "uniform",
  baselineAvailable: true,
  pairCount: 20000,
  topKValues: [1, 5, 10, 20, 50, 100],
  rows: Array.from({ length: 201 }, (_, index) => {
    const threshold = (index - 100) / 100;
    const counts = threshold <= 0 ? [120, 120, 120] : threshold <= 0.8 ? [0, 60, 120] : [0, 0, 0];
    return {
      threshold,
      mean: counts.reduce((a, b) => a + b, 0) / 3,
      p50: counts[1],
      p90: counts[2],
      zeroRate: counts.filter((n) => n === 0).length / 3,
      randomMean: threshold <= 0 ? 120 : threshold <= 0.8 ? 60 : null,
      randomHits: threshold <= 0 ? 20000 : threshold <= 0.8 ? 10000 : 0,
      topK: [1, 5, 10, 20, 50, 100].map((k) => ({
        k,
        fillRate: counts.filter((n) => n >= k).length / 3,
        meanReturned: counts.reduce((sum, n) => sum + Math.min(n, k), 0) / 3,
      })),
    };
  }),
};
