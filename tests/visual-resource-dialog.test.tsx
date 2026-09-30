import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { VisualResourceDialog } from "@/components/visual/VisualResourceDialog";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { getVisualTransfers, registerVisualWorkbench, visualValueSetter } from "@/lib/visual/workspace";

function Receiver() {
  const [label, setLabel] = useVisualState("image-diff", "test-label", "none");
  useVisualWorkbench({
    toolId: "image-diff",
    inputs: [
      {
        id: "b",
        label: "B",
        accept: ["image"],
        receive: (asset) => setLabel(`B: ${asset.label} ${asset.image.width}px`),
      },
    ],
    resources: [],
  });
  return <output>{label}</output>;
}
function mount(path = "/color-lab/hsv") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <button type="button">画布焦点</button>
      <VisualResourceDialog enabledToolIds={new Set(["image-diff"])} />
      <Routes>
        <Route path="/image-diff" element={<Receiver />} />
        <Route path="*" element={<div>source page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}
const shortcut = () => fireEvent.keyDown(document, { code: "Space", key: " ", ctrlKey: true, shiftKey: true });

describe("keyboard resource dialog", () => {
  it("does not read workspace resources while closed and reads fresh state when opened", async () => {
    const getter = vi.fn(() => ({ toolId: "hsv-threshold", inputs: [], resources: [] }));
    registerVisualWorkbench("hsv-threshold", getter);
    mount();
    act(() => visualValueSetter("hsv-threshold", "threshold", 0)(10));
    expect(getter).not.toHaveBeenCalled();
    shortcut();
    await screen.findByRole("dialog");
    expect(getter).toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    getter.mockClear();
    act(() => visualValueSetter("hsv-threshold", "threshold", 0)(20));
    expect(getter).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("has no permanent sharing control, opens from keyboard and restores canvas focus on Escape", async () => {
    mount();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /共享/ })).not.toBeInTheDocument();
    const canvas = screen.getByRole("button", { name: "画布焦点" });
    canvas.focus();
    shortcut();
    expect(await screen.findByRole("dialog", { name: "共享视觉资源" })).toBeInTheDocument();
    expect(screen.getByText(/当前页面没有图像/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(canvas).toHaveFocus();
  });

  it("shares full-resolution result to the selected B slot and records successful receipt", async () => {
    const image = new ImageData(2048, 1);
    registerVisualWorkbench("hsv-threshold", () => ({
      toolId: "hsv-threshold",
      inputs: [],
      resources: [
        { id: "source", label: "原图", image, kind: "image" },
        { id: "result", label: "当前结果", kind: "image", preview: new ImageData(20, 1), prepare: async () => image },
      ],
    }));
    mount();
    shortcut();
    const dialog = await screen.findByRole("dialog");
    const target = within(dialog).getByRole("option", { name: /待比较图 B/ });
    fireEvent.click(target);
    expect(await screen.findByText("B: 当前结果 2048px")).toBeInTheDocument();
    await waitFor(() => expect(getVisualTransfers()[0]?.status).toBe("received"));
    shortcut();
    fireEvent.click(await screen.findByRole("button", { name: /最近共享/ }));
    expect(screen.getByRole("button", { name: /当前结果/ })).toBeInTheDocument();
  });

  it("cancels a preparing resource and never navigates when that work resolves late", async () => {
    let resolve!: (image: ImageData) => void;
    registerVisualWorkbench("hsv-threshold", () => ({
      toolId: "hsv-threshold",
      inputs: [],
      resources: [
        {
          id: "result",
          label: "slow",
          kind: "image",
          prepare: () =>
            new Promise((done) => {
              resolve = done;
            }),
        },
      ],
    }));
    mount();
    shortcut();
    fireEvent.click(await screen.findByRole("option", { name: /待比较图 B/ }));
    expect(await screen.findByText(/正在准备原尺寸资源/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await act(async () => resolve(new ImageData(2, 1)));
    expect(getVisualTransfers()).toHaveLength(0);
    expect(screen.getByText("source page")).toBeInTheDocument();
  });

  it("does not open on unrelated pages or on top of another modal", () => {
    const view = mount("/home");
    shortcut();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    view.unmount();
    mount();
    const existing = document.createElement("div");
    existing.setAttribute("role", "dialog");
    document.body.appendChild(existing);
    shortcut();
    expect(screen.queryByRole("dialog", { name: "共享视觉资源" })).not.toBeInTheDocument();
    existing.remove();
  });
});
