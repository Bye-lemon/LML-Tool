import { useEffect } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CartesianChart } from "@/components/charts/CartesianChart";

const harness = vi.hoisted(() => ({
  scene: null as {
    width: number;
    chart: { y: number; height: number };
    scales: { x: { map: (value: unknown) => number } };
  } | null,
}));

vi.mock("@tanstack/charts/react", () => ({
  Chart: (props: { ariaLabel?: string; onRender?: (context: { scene: typeof harness.scene }) => void }) => {
    useEffect(() => {
      if (harness.scene) props.onRender?.({ scene: harness.scene });
    }, [props]);
    return <div aria-roledescription="chart" aria-label={props.ariaLabel} />;
  },
}));

afterEach(() => {
  cleanup();
  harness.scene = null;
});

describe("CartesianChart HTML tick labels", () => {
  it("positions labels by raw category values when x.format changes display text", () => {
    const positions = new Map<string, number>([
      ["a", 120],
      ["b", 300],
      ["c", 480],
    ]);
    harness.scene = {
      width: 640,
      chart: { y: 0, height: 100 },
      scales: { x: { map: (value: unknown) => positions.get(String(value)) ?? Number.NaN } },
    };
    const { container } = render(
      <CartesianChart
        height={140}
        ariaLabel="格式化分类图表"
        data={[
          { x: "a", count: 1 },
          { x: "b", count: 2 },
          { x: "c", count: 3 },
        ]}
        x={{ key: "x", format: (value) => `类别-${String(value)}` }}
        series={[{ key: "count", kind: "bar" }]}
        renderXTickLabel={(value) => <span>{value}</span>}
      />,
    );
    const labels = Array.from(container.querySelectorAll<HTMLElement>("[data-chart-tick-label]"));
    expect(labels.map((element) => element.textContent)).toEqual(["类别-a", "类别-b", "类别-c"]);
    expect(labels.map((element) => element.style.left)).toEqual(["120px", "300px", "480px"]);
  });
});
