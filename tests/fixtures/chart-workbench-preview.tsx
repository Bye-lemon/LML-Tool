// Synthetic data only in this visual test entry; never imported by the product.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { VectorAnalysisCharts } from "@/components/nlp/VectorCharts";
import { EmbeddingLabelDiagnostics } from "@/components/nlp/EmbeddingLabelDiagnostics";
import { labelDataset, labelProfile } from "./embedding-label-profile-data";
import { thresholdProfile } from "./embedding-threshold-data";
import { EmbeddingThresholdProfile } from "@/components/nlp/EmbeddingThresholdProfile";
import type { VectorAnalysis } from "@/lib/nlp-vector-lab";
import "@/index.css";
const bins = Array.from({ length: 32 }, (_, i) => ({
  x: -1 + i / 16,
  count: Math.round(140 * Math.exp(-(((i - 19) / 6) ** 2))),
}));
const report = {
  collection: { id: "fixture", count: 256 },
  sampleCount: 256,
  seed: 42,
  analysisMs: 1,
  pairCount: 20000,
  k: 10,
  global: {
    cosine: { mean: 0.21 },
    cosineHistogram: bins,
    pc1: 0.25,
    d95: 26,
    isotropy: 0.8,
    spectrum: Array.from({ length: 40 }, (_, i) => ({
      pc: i + 1,
      ratio: Math.exp(-i / 8) * 0.12,
      cumulative: 1 - Math.exp(-(i + 1) / 8),
    })),
  },
  local: {
    density: { mean: 0.67 },
    densityHistogram: bins,
    hubHistogram: bins.map((b, i) => ({ ...b, x: i })),
    gini: 0.42,
    top1Share: 0.12,
    outlierRate: 0.01,
    outlierThreshold: 0.05,
    lorenz: Array.from({ length: 41 }, (_, i) => ({ population: i / 40, share: (i / 40) ** 2 })),
  },
  structure: {
    intraPairs: 2000,
    interPairs: 18000,
    intraHistogram: bins,
    interHistogram: bins.map((b) => ({ ...b, count: Math.round(b.count * 0.7) })),
    intra: { mean: 0.72 },
    inter: { mean: 0.31 },
    gap: 0.41,
    purity: Array.from({ length: 20 }, (_, i) => ({
      k: i + 1,
      purity: 0.9 - i * 0.018,
      entropy: 0.3 + i * 0.05,
      similarity: 0.88 - i * 0.02,
    })),
  },
  projection: { points: [] },
} as unknown as VectorAnalysis;
function Preview() {
  const [lines, setLines] = useState<number[]>([]);
  return (
    <main className="bg-background text-foreground min-h-screen p-5">
      <div className="mx-auto max-w-7xl space-y-5">
        <h1 className="text-xl font-semibold">Embedding 分析工作台 · 视觉验证</h1>
        <p>
          当前选中 {lines.length} 行 · {lines.join(", ")}
        </p>
        <EmbeddingLabelDiagnostics
          report={{ ...report, collection: labelDataset.collection, k: 1, labelProfile }}
          dataset={labelDataset}
          onSelectLines={setLines}
        />
        <EmbeddingThresholdProfile report={{ ...report, thresholdProfile }} />
        <VectorAnalysisCharts report={report} onSelectLines={setLines} />
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
