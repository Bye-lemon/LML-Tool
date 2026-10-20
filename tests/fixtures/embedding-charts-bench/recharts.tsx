import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Plot } from "./data";
export function PlotRenderer({ plot, second }: { plot: Plot; second: boolean }) {
  const children = (
    <>
      <CartesianGrid stroke="var(--border)" vertical={false} />
      <XAxis
        dataKey="x"
        tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
        minTickGap={32}
        tickFormatter={(x: number) => x.toFixed(1)}
      />
      <YAxis width={48} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
      <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", fontSize: 12 }} />
      {plot.kind === "bar" ? (
        <>
          <Bar dataKey="a" name={plot.names[0]} fill="var(--chart-1)" isAnimationActive={false} />
          {plot.paired && second && (
            <Bar dataKey="b" name={plot.names[1]} fill="var(--chart-2)" isAnimationActive={false} />
          )}
        </>
      ) : (
        <>
          <Line
            type="linear"
            dataKey="a"
            name={plot.names[0]}
            stroke="var(--chart-1)"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          {plot.paired && second && (
            <Line
              type="linear"
              dataKey="b"
              name={plot.names[1]}
              stroke="var(--chart-2)"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          )}
        </>
      )}
    </>
  );
  return (
    <ResponsiveContainer width="100%" height={210}>
      {plot.kind === "bar" ? (
        <BarChart data={plot.rows} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
          {children}
        </BarChart>
      ) : (
        <LineChart data={plot.rows} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
          {children}
        </LineChart>
      )}
    </ResponsiveContainer>
  );
}
