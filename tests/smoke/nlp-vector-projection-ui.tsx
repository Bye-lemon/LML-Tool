// Test-only fixtures. This entry is not imported by the application.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { VectorProjection } from "@/components/nlp/VectorProjectionView";
import { completePcaPoints } from "@/lib/nlp-vector-projection";
import type { VectorAnalysis, VectorDataset, VectorHit } from "@/lib/nlp-vector-lab";
import "@/index.css";

const dataset = {
  collection: { id: "projection-smoke", name: "interaction test fixture", dimensions: 4, count: 36 },
  rows: Array.from({ length: 36 }, (_, index) => ({
    line: index * 2 + 1,
    text: `测试夹具源行 ${index * 2 + 1}：用于检查原生散点图的框选、键盘和投影对应关系。`,
    label: `测试分组 ${(index % 4) + 1}`,
    vector: [Math.cos(index * 0.35), Math.sin(index * 0.35), index / 36 + 0.1, index % 3 === 0 ? 0.7 : 0.2],
  })),
} as VectorDataset;
const report = {
  collection: dataset.collection,
  seed: 42,
  analysisMs: 1,
  projection: {
    method: "PCA",
    center: [0, 0, 0, 0],
    components: [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ],
    explained: 0.8,
    explained3d: 0.95,
    points: [],
  },
} as unknown as VectorAnalysis;
report.projection.allPoints = completePcaPoints(report, dataset);
report.projection.points = report.projection.allPoints.slice(0, 24);
const hits = dataset.rows.slice(-4).map((row, index) => ({
  line: row.line,
  text: row.text,
  label: row.label,
  rank: index + 1,
  score: 0.9 - index * 0.1,
})) as VectorHit[];

function InteractionFixture() {
  const [selected, setSelected] = useState<number | null>(null);
  const [selection, setSelection] = useState<number[]>([]);
  const [query, setQuery] = useState<number[]>([0.4, 0.8, 0.2, 0.3]);
  const [dark, setDark] = useState(true);
  return (
    <main className={`${dark ? "dark" : ""} bg-background text-foreground min-h-screen p-5`}>
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap gap-3">
          <h1 className="text-lg font-semibold">投影交互测试夹具</h1>
          <button className="rounded border px-2" onClick={() => setDark((value) => !value)}>
            切换测试主题
          </button>
          <button
            className="rounded border px-2"
            onClick={() => setQuery((value) => (value[0] === 0.4 ? [-0.2, 0.8, 0.6, 0.1] : [0.4, 0.8, 0.2, 0.3]))}
          >
            切换测试 Query
          </button>
        </div>
        <p role="status">
          当前行：{selected ?? "无"}；框选行：{selection.join(",") || "无"}
        </p>
        <VectorProjection
          report={report}
          dataset={dataset}
          hits={hits}
          queryVector={query}
          selected={selected}
          onSelect={setSelected}
          selectionLines={selection}
          onSelectionChange={setSelection}
        />
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<InteractionFixture />);
