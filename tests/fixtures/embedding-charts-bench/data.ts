export type Row = { x: number; a: number; b: number };
export type Plot = {
  id: string;
  title: string;
  kind: "bar" | "line";
  names: [string, string];
  rows: Row[];
  paired: boolean;
};
// Deterministic synthetic inputs; no embedding inference or retrieval quality claim.
export function plots(scale: number, phase = 0): Plot[] {
  const series = (n: number, fn: (x: number) => [number, number]): Row[] =>
    Array.from({ length: n }, (_, i) => {
      const x = i / Math.max(1, n - 1);
      const [a, b] = fn(x);
      return { x, a: a * (1 + phase * 0.005), b: b * (1 + phase * 0.003) };
    });
  const histogram = (mean: number) =>
    series(24 * scale, (x) => [
      Math.round(150 * Math.exp(-(((x - mean) / 0.17) ** 2))),
      Math.round(110 * Math.exp(-(((x - 0.45) / 0.2) ** 2))),
    ]);
  return [
    { id: "cosine", title: "随机余弦分布", kind: "bar", names: ["随机配对", ""], rows: histogram(0.6), paired: false },
    { id: "density", title: "KNN 密度分布", kind: "bar", names: ["锚点数", ""], rows: histogram(0.75), paired: false },
    {
      id: "hub",
      title: "Hubness 分布",
      kind: "bar",
      names: ["候选数", ""],
      rows: series(24 * scale, (x) => [Math.round(250 * Math.exp(-8 * x)), 0]),
      paired: false,
    },
    {
      id: "groups",
      title: "分组内 / 组间相似度",
      kind: "bar",
      names: ["组内", "组间"],
      rows: histogram(0.8),
      paired: true,
    },
    {
      id: "pca",
      title: "PCA 解释方差",
      kind: "line",
      names: ["方差占比", ""],
      rows: series(40 * scale, (x) => [0.12 * Math.exp(-6 * x), 0]),
      paired: false,
    },
    {
      id: "cumulative",
      title: "PCA 累计解释方差",
      kind: "line",
      names: ["累计占比", ""],
      rows: series(40 * scale, (x) => [1 - Math.exp(-6 * x), 0]),
      paired: false,
    },
    {
      id: "lorenz",
      title: "Hubness Lorenz 曲线",
      kind: "line",
      names: ["引用占比", "均匀参考"],
      rows: series(101 * scale, (x) => [x ** 2.6, x]),
      paired: true,
    },
    {
      id: "knn",
      title: "近邻相似度随 K 变化",
      kind: "line",
      names: ["平均近邻余弦", "随机背景"],
      rows: series(20 * scale, (x) => [0.9 - 0.25 * x, 0.21]),
      paired: true,
    },
    {
      id: "purity",
      title: "近邻标签纯度",
      kind: "line",
      names: ["纯度", ""],
      rows: series(20 * scale, (x) => [0.95 - 0.3 * x, 0]),
      paired: false,
    },
    {
      id: "entropy",
      title: "近邻标签熵",
      kind: "line",
      names: ["归一化熵", ""],
      rows: series(20 * scale, (x) => [0.2 + 0.5 * x, 0]),
      paired: false,
    },
    {
      id: "threshold-count",
      title: "阈值近邻与返回数量",
      kind: "line",
      names: ["平均邻居数", "平均返回数"],
      rows: series(201 * scale, (x) => [120 * (1 - x) ** 3, Math.min(10, 120 * (1 - x) ** 3)]),
      paired: true,
    },
    {
      id: "threshold-rate",
      title: "阈值覆盖与空结果",
      kind: "line",
      names: ["零邻居比例", "凑够 K 条比例"],
      rows: series(201 * scale, (x) => [x ** 4, (1 - x) ** 2]),
      paired: true,
    },
  ];
}
