import { describe, expect, it } from "vitest";
import { createChartScene } from "@tanstack/charts";
import { renderChartSvg } from "@tanstack/charts/svg";
import {
  cartesianDefinition,
  chartCategories,
  chartCategoryTicks,
  chartRows,
  finiteValue,
  type ChartSeries,
} from "@/components/charts/chart-model";

describe("production TanStack chart contracts", () => {
  it("omits categorical references outside a zoomed interval", () => {
    const definition = cartesianDefinition({
      data: [
        { x: 1, a: 2 },
        { x: 2, a: 4 },
      ],
      x: { key: "x" },
      series: [{ key: "a", kind: "bar" }],
      references: [{ x: 0, label: "P1" }],
    });
    const scene = createChartScene(definition, { width: 640, height: 240 });
    const svg = renderChartSvg(scene, { ariaLabel: "缩放后区间" });
    expect(svg).not.toMatch(/NaN|Infinity|P1/);
    expect(scene.points.map((point) => point.datum.index)).toEqual([0, 1]);
  });
  it("renders empty data and all-hidden series without selectable phantom rows", () => {
    for (const data of [[], [{ x: "A", a: 0 }]]) {
      const definition = cartesianDefinition({
        data,
        x: { key: "x" },
        series: [{ key: "a", kind: "bar", hidden: true }],
      });
      const scene = createChartScene(definition, { width: 320, height: 180 });
      expect(scene.points).toHaveLength(0);
      expect(renderChartSvg(scene, { ariaLabel: "空图" })).not.toMatch(/NaN|Infinity/);
    }
  });
  it("keeps missing/nonfinite values unknown and preserves signed stack order", () => {
    const series: ChartSeries[] = [
      { key: "input", kind: "area", stack: "tokens" },
      { key: "cached", kind: "area", stack: "tokens" },
      { key: "missing", kind: "area", stack: "tokens" },
      { key: "loss", kind: "area", stack: "tokens" },
    ];
    const rows = chartRows([{ x: 1, input: 10, cached: 4, missing: null, loss: -2 }], series, { key: "x" });
    expect(rows.map(({ value, low, high }) => [value, low, high])).toEqual([
      [10, 0, 10],
      [4, 10, 14],
      [null, 14, null],
      [-2, 0, -2],
    ]);
    expect([null, undefined, NaN, Infinity, "12"].map(finiteValue)).toEqual([null, null, null, null, null]);
    expect(finiteValue(0)).toBe(0);
  });
  it("emits only visible series as selectable points and retains source row indices", () => {
    const data = Object.freeze([Object.freeze({ x: "A", a: 2, b: 8 }), Object.freeze({ x: "B", a: 4, b: 9 })]);
    const definition = cartesianDefinition({
      data,
      x: { key: "x" },
      series: [
        { key: "a", kind: "bar" },
        { key: "b", kind: "bar", hidden: true },
      ],
    });
    const scene = createChartScene(definition, { width: 640, height: 240 });
    expect(scene.points.map((p) => p.datum.index)).toEqual([0, 1]);
    expect(scene.points.map((p) => p.datum.row)).toEqual(data);
    expect(scene.points.every((p) => p.datum.series === "a")).toBe(true);
    expect(renderChartSvg(scene, { ariaLabel: "可见数据" })).not.toMatch(/NaN|Infinity/);
  });
  it("keeps nulls as line gaps and annotations out of pointer/keyboard selection", () => {
    const definition = cartesianDefinition({
      data: [
        { x: 0, a: 1 },
        { x: 1, a: null },
        { x: 2, a: 3 },
      ],
      x: { key: "x", numeric: true },
      y: { domain: [0, 4] },
      series: [{ key: "a", kind: "line", color: "#112233" }],
      references: [
        { y: 2, label: "阈值" },
        {
          segment: [
            { x: 0, y: 0 },
            { x: 2, y: 4 },
          ],
        },
      ],
    });
    const scene = createChartScene(definition, { width: 640, height: 240 });
    expect(scene.points.map((p) => p.datum.index)).toEqual([0, 2]);
    const svg = renderChartSvg(scene, { ariaLabel: "缺失值与参考线" });
    expect(svg).toContain("阈值");
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect((svg.match(/stroke="#112233"/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
  it("separates raw category values from x.format display labels", () => {
    const data = [
      { x: 1, a: 2 },
      { x: 2, a: 4 },
    ];
    const x = { key: "x", format: (value: number | string) => `${String(value)}类` };
    const series: ChartSeries[] = [{ key: "a", kind: "bar" }];
    const ticks = chartCategoryTicks(data, series, x);
    expect(ticks).toEqual([
      { value: 1, label: "1类" },
      { value: 2, label: "2类" },
    ]);
    expect(chartCategories(data, series, x)).toEqual(["1类", "2类"]);
    const scene = createChartScene(cartesianDefinition({ data, x, series }), { width: 640, height: 240 });
    expect(scene.scales.x.domain).toEqual([1, 2]);
    expect(ticks.every((tick) => Number.isFinite(scene.scales.x.map(tick.value)))).toBe(true);
    expect(Number.isFinite(scene.scales.x.map(ticks[0]!.label))).toBe(false);
  });
  it("preserves explicit physical ranges and step-after thresholds", () => {
    const definition = cartesianDefinition({
      data: [
        { x: -1, a: 4 },
        { x: 0, a: 2 },
        { x: 1, a: 0 },
      ],
      x: { key: "x", numeric: true, domain: [-1, 1] },
      y: { domain: [0, 255] },
      series: [{ key: "a", kind: "line", curve: "stepAfter" }],
    });
    const scene = createChartScene(definition, { width: 640, height: 240 });
    expect(scene.scales.x.domain).toEqual([-1, 1]);
    expect(scene.scales.y.domain).toEqual([0, 255]);
    expect(scene.points).toHaveLength(3);
    expect(renderChartSvg(scene, { ariaLabel: "阈值阶梯" })).not.toMatch(/NaN|Infinity/);
  });
});
