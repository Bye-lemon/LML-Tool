import {
  areaY,
  barX,
  barY,
  d3Curve,
  defineChart,
  group,
  lineY,
  link,
  ruleX,
  ruleY,
  text,
  type ChartMark,
  type ChartPositionScaleOptions,
  type ChartValue,
} from "@tanstack/charts";
import { crosshair } from "@tanstack/charts/crosshair";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { decorative } from "@tanstack/charts/mark/decorative";
import { curveMonotoneX, curveStepAfter } from "d3-shape";

export type ChartSeries = {
  key: string;
  label?: string;
  kind: "line" | "bar" | "area";
  color?: string;
  hidden?: boolean;
  stack?: string;
  curve?: string;
  points?: boolean;
  width?: number;
  dash?: string;
  fill?: string;
  fillOpacity?: number;
};
export type ChartReference = {
  x?: number | string;
  y?: number;
  segment?: { x: number; y: number }[];
  color?: string;
  dash?: string;
  label?: string | { value?: string; fill?: string; fontSize?: number; position?: string };
};
export type ChartAxis = {
  key?: string;
  numeric?: boolean;
  domain?: readonly (number | string | ((value: number) => number))[];
  format?(value: number | string): string | number;
  label?: string | { value?: string };
  ticks?: number[];
  integer?: boolean;
  unit?: string;
  /** Render category labels as HTML outside the SVG; the host positions them from the resolved scale. */
  htmlTickLabels?: boolean;
};
export type NestedSpec<T> = T | false | null | undefined | readonly NestedSpec<T>[];
export function flattenSpecs<T>(items: readonly NestedSpec<T>[]): T[] {
  return items.flatMap((item): T[] =>
    Array.isArray(item) ? flattenSpecs(item) : item == null || item === false ? [] : [item as T],
  );
}
export type ChartInput<T extends object> = {
  data: readonly T[];
  series: readonly NestedSpec<ChartSeries>[];
  x: ChartAxis;
  y?: ChartAxis;
  references?: readonly NestedSpec<ChartReference>[];
  horizontal?: boolean;
  grid?: boolean;
  formatValue?: (value: number | null, name: string) => unknown;
  formatLabel?: (value: number | string) => unknown;
};
export type PlotDatum<T extends object> = {
  row: T;
  index: number;
  category: number | string;
  value: number | null;
  low: number;
  high: number | null;
  series: string;
  color: string;
};
const field = (row: object, key: string | undefined): unknown =>
  key ? (row as Record<string, unknown>)[key] : undefined;
export function finiteValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
export type ChartCategoryTick = {
  /** Raw category value used to look up the resolved scale position. */
  value: number | string;
  /** Display text, formatted by the axis when x.format is provided. */
  label: string;
};
export function chartCategoryTicks<T extends object>(
  data: readonly T[],
  series: readonly ChartSeries[],
  axis: ChartAxis,
): ChartCategoryTick[] {
  const ticks: ChartCategoryTick[] = [];
  const seen = new Set<number | string>();
  for (const row of chartRows(data, series, axis)) {
    if (seen.has(row.category)) continue;
    seen.add(row.category);
    ticks.push({
      value: row.category,
      label: axis.format ? String(axis.format(row.category)) : String(row.category),
    });
  }
  return ticks;
}
export function chartCategories<T extends object>(
  data: readonly T[],
  series: readonly ChartSeries[],
  axis: ChartAxis,
): string[] {
  return chartCategoryTicks(data, series, axis).map((tick) => tick.label);
}
export function chartRows<T extends object>(
  data: readonly T[],
  series: readonly ChartSeries[],
  axis: ChartAxis,
): PlotDatum<T>[] {
  return data.flatMap((row, index) => {
    const raw = field(row, axis.key);
    const category = (typeof raw === "number" && Number.isFinite(raw)) || typeof raw === "string" ? raw : index;
    const sums = new Map<string, number>();
    return series.map((item, seriesIndex) => {
      const value = finiteValue(field(row, item.key));
      const groupKey = `${item.stack}:${value != null && value < 0 ? "negative" : "positive"}`;
      const low = item.stack ? (sums.get(groupKey) ?? 0) : 0;
      const high = value == null ? null : low + value;
      if (item.stack && high != null) sums.set(groupKey, high);
      return {
        row,
        index,
        category,
        value,
        low,
        high,
        series: item.key,
        color: item.color ?? `var(--chart-${(seriesIndex % 8) + 1})`,
      };
    });
  });
}
function numericDomain(axis: ChartAxis, values: readonly (number | null)[]): [number, number] {
  const valid = values.filter((v): v is number => v != null);
  const min = Math.min(0, ...valid),
    max = Math.max(0, ...valid);
  const resolve = (value: number | string | ((v: number) => number), fallback: number) =>
    typeof value === "number"
      ? value
      : typeof value === "function"
        ? value(fallback)
        : value === "dataMin"
          ? Math.min(...valid, max)
          : value === "dataMax"
            ? Math.max(...valid, min)
            : fallback;
  const lower = resolve(axis.domain?.[0] ?? "auto", min),
    upper = resolve(axis.domain?.[1] ?? "auto", max);
  return lower === upper ? [lower - 0.5, upper + 0.5] : [lower, upper];
}
function label(axis: ChartAxis): string | undefined {
  return typeof axis.label === "string" ? axis.label : axis.label?.value;
}
function numberAxis(
  axis: ChartAxis,
  values: readonly (number | null)[],
  grid: boolean,
): ChartPositionScaleOptions<number> {
  const domain = numericDomain(axis, values);
  const step = Math.max(1, Math.ceil((domain[1] - domain[0]) / 5));
  const integerStart = Math.ceil(domain[0] / step) * step;
  const tickValues =
    axis.ticks ??
    (axis.integer
      ? Array.from(
          { length: Math.max(0, Math.floor((domain[1] - integerStart) / step) + 1) },
          (_, i) => integerStart + i * step,
        )
      : undefined);
  return {
    scale: domain ? scaleLinear().domain(domain) : scaleLinear,
    nice: !axis.domain,
    grid,
    axis: {
      label: label(axis),
      ticks: {
        ...(tickValues ? { values: tickValues } : {}),
        format: (v) =>
          axis.format
            ? String(axis.format(Number(v)))
            : `${axis.integer ? Math.round(Number(v)) : Number(Number(v).toPrecision(4))}${axis.unit ?? ""}`,
        size: 0,
      },
      tickLabels: { fontSize: 11 },
      line: false,
    },
  };
}
export function cartesianDefinition<T extends object>(input: ChartInput<T>) {
  const series = flattenSpecs(input.series).filter((item) => !item.hidden);
  const references = flattenSpecs(input.references ?? []);
  const rows = chartRows(input.data, series, input.x);
  const horizontal = input.horizontal ?? false;
  const bars = series.some((item) => item.kind === "bar");
  const categorical = bars || !input.x.numeric;
  const htmlTickLabels = categorical && input.x.htmlTickLabels === true;
  const categories = [...new Set(rows.map((row) => row.category))];
  const categoryAxis: ChartPositionScaleOptions = categorical
    ? {
        scale: bars
          ? scaleBand<ChartValue>().domain(categories).padding(0.2)
          : scalePoint<ChartValue>().domain(categories).padding(0.1),
        axis: {
          label: label(input.x),
          ticks: {
            size: 0,
            format: (v) => (input.x.format ? String(input.x.format(v as number | string)) : String(v)),
          },
          line: false,
          tickLabels: htmlTickLabels ? false : { fontSize: 11 },
        },
      }
    : numberAxis(
        input.x,
        rows.map((row) => Number(row.category)),
        false,
      );
  const valueAxis = numberAxis(
    input.y ?? {},
    rows.map((row) => row.high),
    input.grid !== false,
  );
  const marks: ChartMark<PlotDatum<T>, ChartValue, ChartValue>[] = [];
  if (bars)
    marks.push(
      crosshair(
        horizontal
          ? { x: false, y: { band: { fill: "var(--muted)", fillOpacity: 1 } } }
          : { x: { band: { fill: "var(--muted)", fillOpacity: 1 } }, y: false },
      ),
    );
  const barSeries = series.filter((item) => item.kind === "bar");
  for (const stacked of [false, true]) {
    const keys = new Set(barSeries.filter((item) => Boolean(item.stack) === stacked).map((item) => item.key));
    const data = rows.filter((row) => keys.has(row.series));
    if (!data.length) continue;
    const options = {
      color: "series" as const,
      z: "series" as const,
      key: (row: PlotDatum<T>) => `${row.series}:${row.index}`,
      fill: (row: PlotDatum<T>) => row.color,
      ...(!stacked ? { layout: group() } : {}),
    };
    marks.push(
      horizontal
        ? barX(data, { ...options, y: "category", x1: "low", x2: "high" })
        : barY(data, { ...options, x: "category", y1: "low", y2: "high" }),
    );
  }
  for (const item of series.filter((s) => s.kind !== "bar")) {
    const data = rows.filter((row) => row.series === item.key);
    const curve =
      item.curve === "stepAfter"
        ? d3Curve(curveStepAfter)
        : item.curve === "monotone"
          ? d3Curve(curveMonotoneX)
          : undefined;
    const options = {
      x: "category" as const,
      color: "series" as const,
      key: (row: PlotDatum<T>) => `${row.series}:${row.index}`,
      stroke: item.color ?? data[0]?.color,
      strokeWidth: item.width ?? 1.75,
      strokeDasharray: item.dash,
      curve,
    };
    if (item.kind === "area")
      marks.push(
        areaY(data, {
          ...options,
          y1: "low",
          y2: "high",
          fill: item.fill ?? item.color ?? data[0]?.color,
          fillOpacity: item.fillOpacity ?? 0.2,
        }),
      );
    else marks.push(lineY(data, { ...options, y: "value", points: item.points ?? false }));
  }
  for (const ref of references) {
    // A categorical reference outside the visible interval has no scale position.
    // Do not pass it into layout: its label would otherwise produce nonfinite bounds.
    if (
      categorical &&
      ((ref.x != null && !categories.includes(ref.x)) || ref.segment?.some((point) => !categories.includes(point.x)))
    )
      continue;
    const options = { stroke: ref.color ?? "var(--muted-foreground)", strokeDasharray: ref.dash, strokeOpacity: 1 };
    if (ref.segment?.length === 2)
      marks.push(
        decorative(
          link(rows.slice(0, 1), {
            x1: () => ref.segment![0].x,
            y1: () => ref.segment![0].y,
            x2: () => ref.segment![1].x,
            y2: () => ref.segment![1].y,
            ...options,
          }),
        ),
      );
    if (ref.x != null) marks.push(horizontal ? ruleY([ref.x], options) : ruleX([ref.x], options));
    if (ref.y != null) marks.push(horizontal ? ruleX([ref.y], options) : ruleY([ref.y], options));
    const title = typeof ref.label === "string" ? ref.label : ref.label?.value;
    if (title && categories.length) {
      marks.push(
        decorative(
          text(rows.slice(0, 1), {
            x: () => ref.x ?? categories.at(-1)!,
            y: () => ref.y ?? Math.max(0, ...rows.map((row) => row.high ?? 0)),
            text: () => title,
            fill: ref.color ?? "var(--muted-foreground)",
            fontSize: 10,
            dy: -8,
          }),
        ),
      );
    }
  }
  return defineChart({
    ...(htmlTickLabels ? { margin: { bottom: 32 } } : {}),
    marks,
    scales: horizontal ? { x: valueAxis, y: categoryAxis } : { x: categoryAxis, y: valueAxis },
    theme: {
      foreground: "var(--foreground)",
      muted: "var(--muted-foreground)",
      grid: "var(--border)",
      background: "transparent",
    },
    color: {
      domain: series.map((item) => item.key),
      range: series.map((item, i) => item.color ?? `var(--chart-${(i % 8) + 1})`),
    },
    focus: horizontal ? "group-y" : "group-x",
    maxFocusDistance: Number.POSITIVE_INFINITY,
    focusRing: false,
    tooltip: {
      use: tooltip,
      sticky: false,
      motion: false,
      anchor: "pointer",
      placement: ["right", "left", "bottom", "top"],
      offset: 10,
      content: (points) => {
        const datum = points[0]?.datum;
        if (!datum) return { rows: [] };
        return {
          title: String(input.formatLabel ? input.formatLabel(datum.category) : datum.category),
          rows: series.map((item, i) => {
            const value = finiteValue(field(datum.row, item.key));
            const formatted = input.formatValue?.(value, item.label ?? item.key);
            return {
              label: item.label ?? item.key,
              value:
                formatted != null
                  ? String(Array.isArray(formatted) ? formatted[0] : formatted)
                  : value == null
                    ? "不适用"
                    : value.toLocaleString("zh-CN"),
              color: item.color ?? `var(--chart-${(i % 8) + 1})`,
            };
          }),
        };
      },
    },
  });
}
