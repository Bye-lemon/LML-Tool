import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import FilterLabPage from "@/pages/FilterLabPage";
import MorphologyPage from "@/pages/MorphologyPage";
import { defaultFilterLabParams } from "@/lib/filter-lab";
import { defaultMorphologyParams } from "@/lib/morphology";
import { resetVisualWorkspace, visualValueSetter } from "@/lib/visual/workspace";
import type { VisualPipelineResult } from "@/lib/visual/processing-types";

const processing = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@/lib/visual/processing", () => ({ processVisualPipeline: processing.run }));
vi.mock("@/components/visual/VisualComparePreview", () => ({ VisualComparePreview: () => null }));
vi.mock("@/components/visual/VisualCanvasPreview", () => ({ VisualCanvasPreview: () => null }));

beforeEach(() => {
  resetVisualWorkspace();
  processing.run.mockReset();
});
afterEach(() => {
  cleanup();
  resetVisualWorkspace();
});

function saveDraft<T>(tool: string, key: string, value: T) {
  visualValueSetter(tool, key, value)(value);
}

function mount(page: React.ReactNode) {
  return render(
    <MemoryRouter>
      <TooltipProvider>{page}</TooltipProvider>
    </MemoryRouter>,
  );
}

const pages = [
  ["filter-lab", FilterLabPage],
  ["morphology", MorphologyPage],
] as const;

it.each(pages)("keeps %s status mounted through pending, completion, retry, and failure", async (tool, Page) => {
  const jobs: Array<{ resolve: (output: VisualPipelineResult) => void; reject: (error: Error) => void }> = [];
  processing.run.mockImplementation(
    () =>
      new Promise<VisualPipelineResult>((resolve, reject) => {
        jobs.push({ resolve, reject });
      }),
  );
  mount(<Page />);
  const status = screen.getByRole("status");
  expect(status).toBeEmptyDOMElement();
  expect(status).toHaveAttribute("aria-atomic", "true");
  const image = new ImageData(1, 1);
  act(() => saveDraft(tool, "source", image));
  await waitFor(() => expect(status).toHaveTextContent("计算中"));
  await waitFor(() => expect(jobs).toHaveLength(1));
  act(() => jobs[0].resolve({ image, preview: image, steps: [] }));
  await waitFor(() => expect(status).toHaveTextContent("预览≤1024"));
  expect(screen.getByRole("status")).toBe(status);
  expect(status).not.toHaveTextContent("计算中");

  fireEvent.click(screen.getByRole("button", { name: tool === "filter-lab" ? "方框模糊" : "二值化输入" }));
  await waitFor(() => expect(status).toHaveTextContent("计算中"));
  await waitFor(() => expect(jobs).toHaveLength(2));
  act(() => jobs[1].reject(new Error("处理失败：资源不可用")));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("处理失败：资源不可用"));
  expect(screen.getByRole("alert")).toBe(status);
  fireEvent.click(screen.getByRole("button", { name: "清除" }));
  await waitFor(() => expect(screen.getByRole("status")).toBeEmptyDOMElement());
  expect(screen.getByRole("status")).toBe(status);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each(pages)("announces invalid %s parameters without starting processing", async (tool, Page) => {
  saveDraft(tool, "source", new ImageData(1, 1));
  saveDraft(
    tool,
    "params",
    tool === "filter-lab"
      ? { ...defaultFilterLabParams(), radius: -1 }
      : { ...defaultMorphologyParams(), kernelSize: 2 },
  );
  mount(<Page />);
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent(tool === "filter-lab" ? "核半径须在 0–12 像素" : "核大小须为奇数");
  expect(alert).toHaveAttribute("aria-atomic", "true");
  expect(processing.run).not.toHaveBeenCalled();
});

it("exposes binary input as a named toggle and keeps its state while showing the correct parameters", () => {
  mount(<MorphologyPage />);
  const binary = screen.getByRole("button", { name: "二值化输入" });
  expect(binary).toHaveAttribute("aria-pressed", "true");
  expect(binary).toHaveTextContent("二值开");
  expect(screen.getByRole("spinbutton", { name: "阈值数值" })).toBeInTheDocument();
  fireEvent.click(binary);
  expect(binary).toHaveAttribute("aria-pressed", "false");
  expect(binary).toHaveTextContent("灰度");
  expect(screen.queryByRole("spinbutton", { name: "阈值数值" })).not.toBeInTheDocument();
  fireEvent.click(binary);
  expect(binary).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("spinbutton", { name: "阈值数值" })).toBeInTheDocument();
});
