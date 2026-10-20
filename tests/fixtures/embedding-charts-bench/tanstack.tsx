import { useMemo } from "react";
import { barY, defineChart, group, lineY } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import type { Plot } from "./data";
export function PlotRenderer({ plot, second }: { plot: Plot; second: boolean }) {
  const definition = useMemo(() => {
    const rows = plot.rows.flatMap((row) => [
      { x: row.x, value: row.a, series: plot.names[0] },
      ...(plot.paired && second ? [{ x: row.x, value: row.b, series: plot.names[1] }] : []),
    ]);
    return defineChart({
      marks: [
        plot.kind === "bar"
          ? barY(rows, { x: "x", y: "value", color: "series", layout: group() })
          : lineY(rows, { x: "x", y: "value", z: "series", color: "series", strokeWidth: 1.5 }),
      ],
      scales: {
        x:
          plot.kind === "bar"
            ? {
                scale: () => scaleBand<number>().padding(0.2),
                axis: { ticks: { count: 5, format: (v) => Number(v).toFixed(1) } },
              }
            : { scale: scaleLinear, axis: { ticks: { count: 5, format: (v) => Number(v).toFixed(1) } } },
        y: { scale: scaleLinear, nice: true, grid: true },
      },
      color: { domain: plot.names.filter(Boolean), range: ["var(--chart-1)", "var(--chart-2)"] },
      theme: {
        foreground: "var(--foreground)",
        muted: "var(--muted-foreground)",
        grid: "var(--border)",
        background: "transparent",
      },
      focus: "group-x",
      focusRing: false,
      tooltip: { use: tooltip, sticky: false, anchor: "pointer", motion: false },
    });
  }, [plot, second]);
  return <Chart definition={definition} height={210} ariaLabel={plot.title} />;
}
