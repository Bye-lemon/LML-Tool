import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Chart } from "@tanstack/charts/react";
import {
  cartesianDefinition,
  chartCategoryTicks,
  flattenSpecs,
  type ChartCategoryTick,
  type ChartInput,
} from "./chart-model";
import "./charts.css";

const TICK_LABEL_GAP = 4;
const TICK_LABEL_ROW_HEIGHT = 13;

function positionTickLabels(
  host: HTMLElement | null,
  scene: {
    width: number;
    chart: { y: number; height: number };
    scales: Readonly<Record<string, { map: (value: unknown) => number }>>;
  },
  ticks: readonly ChartCategoryTick[],
) {
  if (!host) return;
  const scale = scene.scales.x;
  if (!scale) return;
  const labels = Array.from(host.querySelectorAll<HTMLElement>("[data-chart-tick-label]"));
  const rowEnds = [-Infinity, -Infinity];
  for (const [index, element] of labels.entries()) {
    // Locate by the raw category value; the formatted label is display text only.
    const tick = ticks[index];
    if (!tick) continue;
    const center = scale.map(tick.value);
    if (!Number.isFinite(center)) continue;
    const textWidth = element.textContent?.length ?? 0;
    const width = element.offsetWidth || textWidth * 6 + 18;
    const half = width / 2;
    const left = Math.min(Math.max(center, half), Math.max(half, scene.width - half));
    const row = [0, 1].find((index) => left - half >= rowEnds[index]! + TICK_LABEL_GAP) ?? 0;
    rowEnds[row] = left + half;
    element.style.left = `${left}px`;
    element.style.top = `${scene.chart.y + scene.chart.height + 4 + row * TICK_LABEL_ROW_HEIGHT}px`;
  }
  host.style.visibility = "visible";
}

export function CartesianChart<T extends object>({
  height,
  legend = false,
  onSelect,
  ariaLabel,
  renderXTickLabel,
  ...input
}: ChartInput<T> & {
  height?: number;
  legend?: boolean;
  onSelect?: (index: number) => void;
  ariaLabel?: string;
  renderXTickLabel?: (value: string) => ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const legendHost = useRef<HTMLDivElement>(null);
  const tickLabelHost = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Parameters<typeof positionTickLabels>[1] | null>(null);
  const [measuredHeight, setHeight] = useState(height ?? 240);
  const [legendHeight, setLegendHeight] = useState(legend ? 32 : 0);
  const htmlTickLabels = renderXTickLabel != null;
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
  const definition = cartesianDefinition(
    htmlTickLabels ? { ...input, x: { ...input.x, htmlTickLabels: true } } : input,
  );
  const series = flattenSpecs(input.series).filter((item) => !item.hidden);
  const ticks = htmlTickLabels ? chartCategoryTicks(input.data, series, input.x) : [];
  // TanStack Chart reports the scene in its own layout effect, before the later
  // sibling tick label host ref is attached. Position again after commit so the
  // first render becomes visible without waiting for another re-render.
  useLayoutEffect(() => {
    if (htmlTickLabels && sceneRef.current) {
      positionTickLabels(tickLabelHost.current, sceneRef.current, ticks);
    }
  });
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
      <div className="relative min-h-0 flex-1">
        <Chart
          definition={definition}
          height={Math.max(1, (height ?? measuredHeight) - (legend ? legendHeight : 0))}
          ariaLabel={name}
          onSelect={(point) => {
            if (point) onSelect?.(point.datum.index);
          }}
          onRender={
            htmlTickLabels
              ? ({ scene }) => {
                  sceneRef.current = scene;
                  positionTickLabels(tickLabelHost.current, scene, ticks);
                }
              : undefined
          }
        />
        {htmlTickLabels && (
          <div
            ref={tickLabelHost}
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ visibility: "hidden" }}
          >
            <ol
              aria-label="分类标签"
              className="text-muted-foreground m-0 list-none p-0 text-[11px] leading-none tabular-nums"
            >
              {ticks.map((tick) => (
                <li
                  key={`${typeof tick.value}:${tick.value}`}
                  data-chart-tick-label={tick.label}
                  className="absolute flex items-center gap-1 whitespace-nowrap"
                  style={{ transform: "translateX(-50%)" }}
                >
                  {renderXTickLabel?.(tick.label)}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
