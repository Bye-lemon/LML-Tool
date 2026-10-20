import { useLayoutEffect, useRef, useState } from "react";
import { Chart } from "@tanstack/charts/react";
import { cartesianDefinition, flattenSpecs, type ChartInput } from "./chart-model";
import "./charts.css";

export function CartesianChart<T extends object>({
  height,
  legend = false,
  onSelect,
  ariaLabel,
  ...input
}: ChartInput<T> & { height?: number; legend?: boolean; onSelect?: (index: number) => void; ariaLabel?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const legendHost = useRef<HTMLDivElement>(null);
  const [measuredHeight, setHeight] = useState(height ?? 240);
  const [legendHeight, setLegendHeight] = useState(legend ? 32 : 0);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => {
      const value = element.getBoundingClientRect().height;
      if (height == null && value > 0) setHeight(Math.round(value));
      setLegendHeight(legendHost.current?.getBoundingClientRect().height ?? 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (legendHost.current) observer.observe(legendHost.current);
    return () => observer.disconnect();
  }, [height, legend]);
  const definition = cartesianDefinition(input);
  const series = flattenSpecs(input.series).filter((item) => !item.hidden);
  const name = ariaLabel ?? `${series.map((item) => item.label ?? item.key).join("、")}图表`;
  return (
    <div
      className="fluent-chart flex h-full min-h-0 w-full flex-col"
      ref={host}
      style={height == null ? undefined : { height }}
    >
      {legend && (
        <div
          ref={legendHost}
          className="flex shrink-0 flex-wrap justify-center gap-x-4 gap-y-1 pb-2 text-xs"
          aria-label="图例"
        >
          {series.map((item, index) => (
            <span className="flex items-center gap-1.5" key={item.key}>
              <span
                aria-hidden="true"
                className="size-2.5 rounded-sm"
                style={{ background: item.color ?? `var(--chart-${(index % 8) + 1})` }}
              />
              {item.label ?? item.key}
            </span>
          ))}
        </div>
      )}
      <Chart
        definition={definition}
        height={Math.max(1, (height ?? measuredHeight) - (legend ? legendHeight : 0))}
        ariaLabel={name}
        onSelect={(point) => {
          if (point) onSelect?.(point.datum.index);
        }}
      />
    </div>
  );
}
