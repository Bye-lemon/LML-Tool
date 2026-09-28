import { formControl } from "./helpers/form-control";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VectorProjection } from "@/components/nlp/VectorProjectionView";
import type { VectorAnalysis, VectorDataset, VectorHit } from "@/lib/nlp-vector-lab";
import { completePcaPoints } from "@/lib/nlp-vector-projection";

const dataset = {
  collection: { id: "fixture", count: 6, dimensions: 3 },
  rows: [
    { line: 1, text: "source one", label: "Group A", vector: [1, 0, 0] },
    { line: 3, text: "source three", label: "Group A", vector: [0, 1, 0] },
    { line: 7, text: "source seven", label: "Group B", vector: [-1, 0, 0] },
    { line: 9, text: "source nine", label: "Group B", vector: [0, -1, 0] },
    { line: 15, text: "source fifteen", label: "Group C", vector: [0, 0, 1] },
    { line: 21, text: "source twenty one", label: "Group C", vector: [1, 1, 1] },
  ],
} as VectorDataset;
const report = {
  collection: dataset.collection,
  seed: 42,
  analysisMs: 1,
  projection: {
    center: [0, 0, 0],
    components: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    explained: 0.8,
    explained3d: 1,
    points: [],
  },
} as unknown as VectorAnalysis;
report.projection.points = completePcaPoints(report, dataset).slice(0, 3);

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    TestWorker.instances.push(this);
  }
  emit(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}
beforeEach(() => {
  TestWorker.instances = [];
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("adds off-sample hits with one keyboard entry, keeping source point positions stable across queries", () => {
  const select = vi.fn();
  const hits = [{ line: 15, text: "source fifteen", label: "Group C", rank: 1, score: 0.9 }] as VectorHit[];
  const { rerender } = render(
    <VectorProjection
      report={report}
      dataset={dataset}
      hits={hits}
      queryVector={[1, 0, 0]}
      selected={1}
      onSelect={select}
    />,
  );
  const plot = screen.getByRole("listbox");
  expect(plot).toHaveAttribute("tabindex", "0");
  expect(within(plot).getAllByRole("option")).toHaveLength(4);
  expect(plot.querySelectorAll("circle[tabindex]")).toHaveLength(0);
  const before = plot.querySelector('[data-line="1"]')?.getAttribute("cx");
  rerender(
    <VectorProjection
      report={report}
      dataset={dataset}
      hits={hits}
      queryVector={[0, 1, 0]}
      selected={1}
      onSelect={select}
    />,
  );
  expect(plot.querySelector('[data-line="1"]')?.getAttribute("cx")).toBe(before);
  fireEvent.keyDown(plot, { key: "ArrowLeft" });
  expect(select).toHaveBeenCalled();
  expect(screen.getByText(/已定位 1 \/ 1 条命中/)).toBeInTheDocument();
});

it("links label filtering and keyboard selection to full source text", () => {
  const select = vi.fn(),
    selection = vi.fn();
  render(
    <VectorProjection report={report} dataset={dataset} selected={1} onSelect={select} onSelectionChange={selection} />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /Group B/ }));
  expect(selection).toHaveBeenLastCalledWith([1, 3]);
  const list = screen.getByRole("list", { name: "投影选中语料" });
  expect(within(list).getByText("source one")).toBeInTheDocument();
  fireEvent.change(formControl(screen.getByLabelText("搜索投影标签")), { target: { value: "Group A" } });
  expect(screen.queryByRole("checkbox", { name: /Group B/ })).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  expect(selection).toHaveBeenLastCalledWith([]);
});

it("rotates 3D coordinates and changes zoom without modifying the dataset", () => {
  const original = JSON.stringify(dataset);
  render(<VectorProjection report={report} dataset={dataset} selected={1} onSelect={vi.fn()} />);
  const before = screen.getByRole("listbox").querySelector('[data-line="1"]')?.getAttribute("cx");
  fireEvent.change(formControl(screen.getByLabelText("投影维度")), { target: { value: "3" } });
  const plot = screen.getByRole("listbox", { name: /3维/ });
  const rotated = plot.querySelector('[data-line="1"]')?.getAttribute("cx");
  expect(rotated).not.toBe(before);
  fireEvent.click(formControl(screen.getByLabelText("放大投影")));
  expect(plot.querySelector('[data-line="1"]')?.getAttribute("cx")).not.toBe(rotated);
  expect(JSON.stringify(dataset)).toBe(original);
});

it("brushes source rows through pointer events and pans the rendered projection", () => {
  const selection = vi.fn();
  render(
    <VectorProjection
      report={report}
      dataset={dataset}
      selected={null}
      onSelect={vi.fn()}
      onSelectionChange={selection}
    />,
  );
  const plot = screen.getByRole("listbox");
  fireEvent.pointerDown(plot, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  fireEvent.pointerMove(plot, { pointerId: 1, clientX: 700, clientY: 400 });
  fireEvent.pointerUp(plot, { pointerId: 1, clientX: 700, clientY: 400 });
  expect(selection).toHaveBeenLastCalledWith([1, 3, 7]);
  fireEvent.click(screen.getByRole("button", { name: "平移" }));
  const before = Number(plot.querySelector('[data-line="1"]')?.getAttribute("cx"));
  fireEvent.pointerDown(plot, { button: 0, pointerId: 2, clientX: 300, clientY: 200 });
  fireEvent.pointerMove(plot, { pointerId: 2, clientX: 350, clientY: 220 });
  fireEvent.pointerUp(plot, { pointerId: 2, clientX: 350, clientY: 220 });
  expect(Number(plot.querySelector('[data-line="1"]')?.getAttribute("cx"))).toBeCloseTo(before + 50);
  fireEvent.change(formControl(screen.getByLabelText("投影维度")), { target: { value: "3" } });
  const threeD = Number(plot.querySelector('[data-line="1"]')?.getAttribute("cx"));
  fireEvent.pointerDown(plot, { button: 0, pointerId: 3, clientX: 300, clientY: 200 });
  fireEvent.pointerMove(plot, { pointerId: 3, clientX: 390, clientY: 210 });
  fireEvent.pointerUp(plot, { pointerId: 3, clientX: 390, clientY: 210 });
  expect(Number(plot.querySelector('[data-line="1"]')?.getAttribute("cx"))).not.toBeCloseTo(threeD);
});

it("preserves the camera and selection when expanding, and attaches wheel zoom to the new viewport", () => {
  render(<VectorProjection report={report} dataset={dataset} selected={1} onSelect={vi.fn()} selectionLines={[1]} />);
  fireEvent.click(screen.getByRole("button", { name: "放大投影" }));
  const x = screen.getByRole("listbox").querySelector('[data-line="1"]')!.getAttribute("cx");
  fireEvent.click(screen.getByRole("button", { name: "展开向量空间投影" }));
  const dialog = screen.getByRole("dialog");
  const plot = within(dialog).getByRole("listbox");
  expect(plot.querySelector('[data-line="1"]')).toHaveAttribute("cx", x);
  expect(plot.querySelector('[data-line="1"]')).toHaveAttribute("aria-selected", "true");
  plot.focus();
  fireEvent.wheel(plot, { deltaY: -120, clientX: 350, clientY: 200 });
  const zoomed = plot.querySelector('[data-line="1"]')!.getAttribute("cx");
  expect(zoomed).not.toBe(x);
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
  expect(screen.getByRole("listbox").querySelector('[data-line="1"]')).toHaveAttribute("cx", zoomed);
});

it("starts cancellable UMAP and does not show coordinates from a cancelled job", async () => {
  render(<VectorProjection report={report} dataset={dataset} selected={null} onSelect={vi.fn()} />);
  fireEvent.change(formControl(screen.getByLabelText("投影方法")), { target: { value: "UMAP" } });
  fireEvent.click(screen.getByRole("button", { name: "计算 UMAP" }));
  expect(screen.queryByText(/参数已修改，当前图仍使用上一次拟合参数/)).not.toBeInTheDocument();
  const worker = TestWorker.instances[0];
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "fit",
      parameters: expect.objectContaining({ dimensions: 2, neighbors: 5, seed: 42 }),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "取消投影" }));
  worker.emit({
    id: 1,
    type: "result",
    points: dataset.rows.map((row) => ({ key: String(row.line), x: 1, y: 2, z: 0 })),
  });
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(screen.getByText("投影已取消，拟合模型已释放。")).toBeInTheDocument();
  expect(within(screen.getByRole("listbox")).queryAllByRole("option")).toHaveLength(0);
});
