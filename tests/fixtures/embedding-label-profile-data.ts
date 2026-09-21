import type { VectorDataset, VectorLabelProfile } from "@/lib/nlp-vector-lab";

export const labelDataset: VectorDataset = {
  collection: {
    id: "label-fixture",
    name: "标签诊断夹具",
    model: "fixture",
    revision: "fixture",
    dimensions: 2,
    count: 4,
    createdAt: "fixture",
    truncated: 0,
    source: "fixture",
  },
  rows: [
    { line: 1, id: "record-1", text: "共享原文", label: "A", vector: [1, 0], tokens: 4, usedTokens: 4 },
    { line: 3, id: "record-3", text: "第二条原文", label: "A", vector: [0.99, 0.01], tokens: 5, usedTokens: 5 },
    { line: 7, id: "record-7", text: "第三条原文", label: "A", vector: [0.98, 0.02], tokens: 5, usedTokens: 5 },
    { line: 9, id: "record-9", text: "共享原文", label: "B", vector: [1, 0], tokens: 4, usedTokens: 4 },
  ],
};
export const labelProfile: VectorLabelProfile = {
  groups: [
    {
      label: "A",
      total: 3,
      sampled: 3,
      coverage: 1,
      anchors: 3,
      purity: 1,
      baseline: 2 / 3,
      gap: 1 / 3,
      density: 0.99,
      entropy: 0,
      labeledNeighborRate: 1,
    },
    {
      label: "B",
      total: 1,
      sampled: 1,
      coverage: 1,
      anchors: 1,
      purity: 0,
      baseline: 0,
      gap: 0,
      density: 1,
      entropy: 0,
      labeledNeighborRate: 1,
    },
  ],
  labeledRate: 1,
  labeledCandidates: 4,
  evaluatedAnchors: 4,
  purity: 0.75,
  baseline: 0.5,
  gap: 0.25,
  labeledNeighborRate: 1,
  conflictingTexts: 1,
  conflictingRows: 2,
  conflicts: labelDataset.rows
    .filter((row) => row.line === 1 || row.line === 9)
    .map(({ line, id, label, text }) => ({ line, id, label, text })),
};
