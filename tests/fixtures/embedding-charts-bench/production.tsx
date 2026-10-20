import { CartesianChart } from "@/components/charts/CartesianChart";
import type { Plot } from "./data";
export function PlotRenderer({ plot, second }: { plot: Plot; second: boolean }) {
  return (
    <CartesianChart
      data={plot.rows}
      height={210}
      ariaLabel={plot.title}
      x={{ key: "x", numeric: plot.kind !== "bar", format: (v) => Number(v).toFixed(1) }}
      series={[
        { key: "a", label: plot.names[0], kind: plot.kind, color: "var(--chart-1)" },
        plot.paired && second && { key: "b", label: plot.names[1], kind: plot.kind, color: "var(--chart-2)" },
      ]}
    />
  );
}
