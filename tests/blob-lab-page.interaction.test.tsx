import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { downloadBytes } from "@/lib/visual/image-io";
import { getVisualWorkbench, resetVisualWorkspace, visualValueSetter } from "@/lib/visual/workspace";
import BlobLabPage from "@/pages/BlobLabPage";

vi.mock("@/components/visual/VisualCanvasPreview", () => ({
  VisualCanvasPreview: () => <div data-testid="canvas-preview" />,
}));
vi.mock("@/lib/visual/image-io", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/visual/image-io")>()),
  downloadBytes: vi.fn(),
}));

function denseFixture() {
  const image = new ImageData(352, 288);
  for (let offset = 3; offset < image.data.length; offset += 4) image.data[offset] = 255;
  const areas: number[] = [];
  for (let i = 0; i < 80; i++) {
    const left = 16 + (i % 10) * 32;
    const top = 16 + Math.floor(i / 10) * 32;
    const width = 12 + (i % 6) * 3;
    const height = 12 + (i % 5) * 3;
    areas.push(width * height);
    for (let y = top; y < top + height; y++) {
      for (let x = left; x < left + width; x++) image.data.set([255, 255, 255, 255], (y * image.width + x) * 4);
    }
  }
  return { image, areas: areas.sort((a, b) => b - a) };
}

function mount() {
  return render(
    <MemoryRouter>
      <TooltipProvider>
        <BlobLabPage />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

describe("Blob result state and dense list interactions", () => {
  beforeEach(() => {
    resetVisualWorkspace();
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    resetVisualWorkspace();
  });

  it("shows the sorted first 50 of 80 blobs, exports all 80, and clears every result state", async () => {
    const { image, areas } = denseFixture();
    visualValueSetter<ImageData | null>("blob-lab", "source", null)(image);
    visualValueSetter<string | null>("blob-lab", "fileLabel", null)("dense.png");
    mount();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Blob 叠加 · 80 个"));
    expect(screen.getByText("显示前 50 项，共 80 项；导出 JSON 包含全部结果。")).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Blob 检测结果列表，最多显示前 50 项，可滚动查看" });
    expect(region).toHaveAttribute("tabindex", "0");
    region.focus();
    expect(region).toHaveFocus();
    const table = within(region).getByRole("table", { name: "Blob 检测结果" });
    expect(table.closest(".fluent-card")?.parentElement).toHaveClass("visual-result-stack");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(51);
    expect(within(table).getByRole("columnheader", { name: "编号" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "面积（像素²）" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "质心（像素）" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "外接框（像素）" })).toBeInTheDocument();
    expect(rows.slice(1).map((row) => Number(within(row).getAllByRole("cell")[1].textContent))).toEqual(
      areas.slice(0, 50),
    );
    fireEvent.click(screen.getByRole("button", { name: "导出 Blob JSON" }));
    await waitFor(() => expect(downloadBytes).toHaveBeenCalledOnce());
    const [bytes, mime, filename] = vi.mocked(downloadBytes).mock.calls[0];
    const exported = JSON.parse(new TextDecoder().decode(bytes)) as { blobs: { id: number; area: number }[] };
    expect(exported.blobs).toHaveLength(80);
    expect(exported.blobs.map((blob) => blob.area)).toEqual(areas);
    expect(exported.blobs.map((blob) => blob.id)).toEqual(Array.from({ length: 80 }, (_, i) => i));
    expect([mime, filename]).toEqual(["application/json", "dense-blobs.json"]);

    const preview = screen.getByRole("group", { name: "预览" });
    fireEvent.click(within(preview).getByRole("button", { name: "仅掩码" }));
    expect(within(preview).getByRole("button", { name: "仅掩码" })).toHaveAttribute("aria-pressed", "true");
    expect(within(preview).getByRole("button", { name: "彩色叠加" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("status")).toHaveTextContent("掩码预览 · 白=前景 · 80 个");

    const minArea = screen.getByRole("spinbutton", { name: "最小面积数值" });
    fireEvent.change(minArea, { target: { value: "700" } });
    fireEvent.keyDown(minArea, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("0 个");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("无符合面积/圆度条件的 Blob")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出 Blob JSON" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出掩码" })).toBeEnabled();
    fireEvent.change(minArea, { target: { value: "16" } });
    fireEvent.keyDown(minArea, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("80 个");
    fireEvent.click(screen.getByRole("button", { name: "清除" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出 Blob JSON" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导出掩码" })).toBeDisabled();
    expect(getVisualWorkbench("blob-lab")?.resources.every((resource) => !resource.image)).toBe(true);
  });

  it("names and announces inversion with stable focus and does not invent an empty result count", () => {
    mount();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    const invert = screen.getByRole("button", { name: "反色" });
    invert.focus();
    expect(invert).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(invert);
    expect(invert).toHaveAttribute("aria-pressed", "true");
    expect(invert).toHaveTextContent("已反色");
    expect(invert).toHaveFocus();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    fireEvent.click(invert);
    expect(invert).toHaveAttribute("aria-pressed", "false");
    expect(invert).toHaveFocus();
  });
});
