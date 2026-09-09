import { expect, it } from "vitest";
import type { ProjectionPoint, VectorAnalysis, VectorDataset } from "@/lib/nlp-vector-lab";
import {
  completePcaPoints,
  directionalProjectionPoint,
  histogramLines,
  INITIAL_PROJECTION_CAMERA,
  linesInProjectionBox,
  projectionDomain,
  projectionToScreen,
  projectVector3,
  sampleProjectionRows,
} from "@/lib/nlp-vector-projection";
import { FittedUmapProjection, cosineProjectionDistance, type UmapParameters } from "@/lib/nlp-vector-umap-engine";

const basis = {
  center: [0.5, 0.5, 0],
  components: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  points: [],
  method: "PCA",
  explained: 1,
} as VectorAnalysis["projection"];
it("projects normalized extra hits and queries through the stored 3D PCA basis", () => {
  expect(projectVector3([0, 0, 3], basis)).toEqual({ x: -0.5, y: -0.5, z: 1 });
  const report = { collection: { id: "a" }, projection: basis } as VectorAnalysis;
  const dataset = {
    collection: { id: "a" },
    rows: [{ line: 7, text: "full source", label: null, vector: [0, 0, 3] }],
  } as VectorDataset;
  expect(completePcaPoints(report, dataset)[0]).toMatchObject({
    line: 7,
    text: "full source",
    x: -0.5,
    y: -0.5,
    z: 1,
    density: null,
  });
  const compact = {
    ...report,
    projection: {
      ...basis,
      allPoints: [
        { line: 7, text: "", label: "stored group", x: -0.5, y: -0.5, z: 1, hub: 20, density: null, outlier: false },
      ],
    },
  } as VectorAnalysis;
  expect(completePcaPoints(compact, dataset)[0]).toMatchObject({
    text: "full source",
    hub: 20,
    label: "stored group",
    z: 1,
  });
  expect(completePcaPoints(report, { ...dataset, collection: { ...dataset.collection, id: "different" } })).toEqual([]);
  expect(() => projectVector3([0, 0, 0], basis)).toThrow("零向量");
  expect(() => projectVector3([1, Number.NaN, 0], basis)).toThrow("无效");
  expect(() => projectVector3([1, 2], basis)).toThrow("维度");
});

it("uses fixed corpus bounds, preserving scale and geometry across queries and camera rotations", () => {
  const points = [
    { x: -1, y: -1, z: -1 },
    { x: 1, y: 1, z: 1 },
  ];
  const domain = projectionDomain(points, 3);
  const front = projectionToScreen(points[1], domain, { ...INITIAL_PROJECTION_CAMERA, yaw: 0, pitch: 0 }, 3);
  const rotated = projectionToScreen(points[1], domain, { ...INITIAL_PROJECTION_CAMERA, yaw: Math.PI, pitch: 0 }, 3);
  expect(front.x - 350).toBeCloseTo(350 - rotated.x);
  expect(front.y).toBeCloseTo(rotated.y);
  expect(domain).toEqual(projectionDomain(points, 3));
  const query = projectionToScreen({ x: 10, y: 0 }, domain, INITIAL_PROJECTION_CAMERA, 2);
  expect(query.x).toBeGreaterThan(700);
  expect(projectionDomain([...points, { x: 10, y: 0, z: 0 }], 2).scale).toBeGreaterThan(domain.scale);
});

it("supports reverse brush selection and directional keyboard navigation", () => {
  const points = [
    { line: 1, x: 50, y: 50 },
    { line: 7, x: 100, y: 50 },
    { line: 12, x: 100, y: 200 },
  ];
  expect(linesInProjectionBox(points, { x: 110, y: 60 }, { x: 40, y: 40 })).toEqual([1, 7]);
  expect(directionalProjectionPoint(points, 1, "ArrowRight")).toBe(7);
  expect(directionalProjectionPoint(points, 7, "ArrowDown")).toBe(12);
  expect(directionalProjectionPoint(points, 1, "ArrowLeft")).toBe(1);
  expect(directionalProjectionPoint([], null, "ArrowDown")).toBeNull();
});

it("selects histogram ranges without dropping boundary values or treating unknown density as zero", () => {
  const points = [
    { line: 1, density: -1, hub: 0 },
    { line: 2, density: 0, hub: 1 },
    { line: 3, density: 1, hub: 2 },
    { line: 4, density: null, hub: 0 },
  ] as ProjectionPoint[];
  const bins = [
    { x: -0.5, count: 1 },
    { x: 0.5, count: 2 },
  ];
  expect(histogramLines(points, bins, 0, "density")).toEqual([1]);
  expect(histogramLines(points, bins, 1, "density")).toEqual([2, 3]);
});

it("samples reproducibly while preserving original source order", () => {
  const source = Array.from({ length: 30 }, (_, index) => index);
  const sample = sampleProjectionRows(source, 8, 42);
  expect(sample).toEqual(sampleProjectionRows(source, 8, 42));
  expect(sample).not.toEqual(sampleProjectionRows(source, 8, 43));
  expect(sample).toEqual([...sample].sort((a, b) => a - b));
  expect(source).toHaveLength(30);
});

const training = Array.from({ length: 18 }, (_, index) => ({
  key: String(index),
  vector: [Math.cos(index * 0.35), Math.sin(index * 0.35), index / 18 + 0.1, index % 3 === 0 ? 0.7 : 0.2],
}));
const parameters: UmapParameters = { dimensions: 2, neighbors: 5, minDist: 0.1, epochs: 60, seed: 42 };

it.each([2, 3] as const)(
  "runs real UMAP in %iD with deterministic fit and order-independent same-model transform",
  async (dimensions) => {
    const first = new FittedUmapProjection(),
      second = new FittedUmapProjection();
    const fitA = await first.fit(training, { ...parameters, dimensions });
    const fitB = await second.fit(training, { ...parameters, dimensions });
    expect(fitA).toEqual(fitB);
    expect(fitA.every((point) => [point.x, point.y, point.z].every(Number.isFinite))).toBe(true);
    if (dimensions === 3) expect(fitA.some((point) => Math.abs(point.z) > 0.01)).toBe(true);
    else expect(fitA.every((point) => point.z === 0)).toBe(true);
    const query = { key: "query", vector: [0.4, 0.8, 0.2, 0.3] };
    const before = first.transform([query])[0];
    first.transform([{ key: "other", vector: [-0.2, 0.8, 0.6, 0.1] }]);
    expect(first.transform([query])[0]).toEqual(before);
    expect(second.transform([query])[0]).toEqual(before);
    expect(first.transform([{ key: "copied training row", vector: training[0].vector }])[0]).toEqual({
      ...fitA[0],
      key: "copied training row",
    });
  },
  15000,
);

it("rejects unsupported or degenerate UMAP inputs before suggesting a spatial structure", async () => {
  const model = new FittedUmapProjection();
  expect(() => model.transform([])).toThrow("尚未完成");
  await expect(model.fit(training.slice(0, 3), parameters)).rejects.toThrow("至少需要 4");
  await expect(model.fit(training, { ...parameters, neighbors: 18 })).rejects.toThrow("参数无效");
  await expect(model.fit(training, { ...parameters, epochs: 200 })).rejects.toThrow("3 的倍数");
  await expect(
    model.fit(
      training.map((row) => ({ ...row, vector: [1, 0] })),
      parameters,
    ),
  ).rejects.toThrow("所有抽样向量相同");
  expect(cosineProjectionDistance([1, 0], [-1, 0])).toBe(2);
  expect(cosineProjectionDistance([2, 0], [1, 0])).toBe(0);
});
