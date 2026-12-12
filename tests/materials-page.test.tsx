import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MaterialsPage from "@/pages/MaterialsPage";
import { materialPreview, materialProgressKey, type MaterialItem, type MaterialSearchResult } from "@/lib/materials";
const api = vi.hoisted(() => ({
  search: vi.fn(),
  export: vi.fn(),
  cancel: vi.fn(),
  copy: vi.fn(),
  copyPng: vi.fn(),
  clipboard: vi.fn(),
}));
vi.mock("@/lib/materials", async (original) => ({
  ...(await original<object>()),
  searchMaterials: api.search,
  exportMaterials: api.export,
  cancelMaterialTask: api.cancel,
  copyMaterialSvg: api.copy,
  copyMaterialPng: api.copyPng,
}));
vi.mock("@/lib/tauri-commands", () => ({ openUrl: vi.fn() }));
vi.mock("@/hooks/useDesktopTask", () => ({ useDesktopTask: vi.fn() }));
vi.mock("@/lib/sketch/client", () => ({
  sketchClient: {
    ensure: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue({ matches: [], ms: 0 }),
    similar: vi.fn().mockResolvedValue({ matches: [], ms: 0 }),
    dispose: vi.fn(),
  },
}));
const item = (name: string): MaterialItem => ({
  asset: { collection: "lucide", revision: "a".repeat(64), name },
  version: "1.2.3",
  svg: '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="5" fill="currentColor"/></svg>',
  width: 24,
  height: 24,
  style: "outline",
  license: "ISC + Feather MIT",
  sourceUrl: `https://icon-sets.iconify.design/lucide/${name}/`,
});
const result = (items: MaterialItem[], error: string | null = null): MaterialSearchResult => ({
  items,
  total: items.length,
  offset: 0,
  expandedQueries: ["search", "find"],
  collections: [
    {
      id: "lucide",
      name: "Lucide",
      license: "ISC + Feather MIT",
      licenseUrl: "https://lucide.dev/license",
      sourceUrl: "https://lucide.dev",
      version: "1.2.3",
      count: 2,
      cachedAt: "2026-09-30",
      error,
    },
  ],
});
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(310);
  });
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  api.search.mockResolvedValue(result([item("search"), item("settings")]));
  api.cancel.mockResolvedValue(true);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: api.clipboard }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("restores the icon pager after async search and keeps its request offsets", async () => {
  api.search.mockResolvedValueOnce({ ...result([item("search")]), total: 49 });
  let finish!: (value: MaterialSearchResult) => void;
  api.search.mockImplementationOnce(
    () =>
      new Promise<MaterialSearchResult>((resolve) => {
        finish = resolve;
      }),
  );
  api.search.mockResolvedValueOnce({ ...result([item("search")]), total: 49 });
  render(<MaterialsPage />);
  await settle();
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  await settle();
  expect(next).toBeDisabled();
  const previous = screen.getByRole("button", { name: "上一页" });
  expect(previous).toBeDisabled();
  await act(async () => finish({ ...result([item("settings")]), total: 49, offset: 48 }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(previous).toHaveFocus();
  expect(api.search.mock.lastCall?.[0].offset).toBe(48);
  fireEvent.click(previous);
  await settle();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(next).toHaveFocus();
  expect(api.search.mock.lastCall?.[0].offset).toBe(0);
});
it("returns keyboard focus to icon export after Escape and explicit close", async () => {
  vi.useRealTimers();
  const user = userEvent.setup();
  render(<MaterialsPage />);
  await user.click(await screen.findByRole("checkbox", { name: "选择 lucide:search" }));
  const trigger = screen.getByRole("button", { name: "导出所选" });
  await user.click(trigger);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.keyboard(" ");
  await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "关闭" })[0]);
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(api.export).not.toHaveBeenCalled();
  await user.keyboard(" ");
  await user.click(screen.getByRole("button", { name: "移除 lucide:search" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("region", { name: "搜索结果" })).toHaveFocus());
  expect(trigger).toBeDisabled();
});
it("preserves selection across searches and exports the exact source revision", async () => {
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  api.search.mockResolvedValue(result([item("download")]));
  fireEvent.change(screen.getByRole("textbox", { name: "搜索关键词" }), { target: { value: "下载" } });
  await settle();
  expect(screen.getByText("已选 1 / 200 项")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:download" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  expect(within(screen.getByRole("dialog")).getByText("lucide:search")).toBeInTheDocument();
  api.export.mockResolvedValue({ path: "D:/icons.zip", files: 2 });
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  expect(api.export.mock.calls[0][1].items).toEqual([item("search").asset, item("download").asset]);
  expect(screen.getByText("已导出 2 项：D:/icons.zip")).toBeInTheDocument();
});
it("makes the pending material list keyboard-scrollable and removal actions specific", async () => {
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:settings" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));

  const region = within(screen.getByRole("dialog")).getByRole("region", { name: "待导出素材" });
  expect(region).toHaveAttribute("tabindex", "0");
  expect(within(region).getAllByRole("listitem")).toHaveLength(2);
  expect(within(region).getByRole("button", { name: "移除 lucide:search" })).toBeInTheDocument();
  expect(within(region).getByRole("button", { name: "移除 lucide:settings" })).toBeInTheDocument();
});
it("ignores stale queries and their progress after the input changes", async () => {
  let finish!: (result: MaterialSearchResult) => void;
  api.search.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<MaterialsPage />);
  await settle();
  const signal = api.search.mock.calls[0][1] as AbortSignal;
  fireEvent.change(screen.getByRole("textbox", { name: "搜索关键词" }), { target: { value: "设置" } });
  expect(signal.aborted).toBe(true);
  await settle();
  await act(async () => finish(result([item("stale")])));
  expect(screen.queryByRole("button", { name: "预览 lucide:stale" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "预览 lucide:settings" })).toBeInTheDocument();
});
it("keeps cached results usable when a source refresh fails", async () => {
  api.search.mockResolvedValue(result([item("search")], "network unavailable; using cache"));
  render(<MaterialsPage />);
  await settle();
  expect(screen.getByText("network unavailable; using cache")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "选择 lucide:search" })).toBeEnabled();
});
it("clears stale search results on failure while retaining selected export items", async () => {
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  api.search.mockRejectedValue(new Error("search unavailable"));
  fireEvent.change(screen.getByRole("textbox", { name: "搜索关键词" }), { target: { value: "设置" } });
  await settle();
  expect(screen.getByRole("alert")).toHaveTextContent("search unavailable");
  expect(screen.queryByRole("button", { name: "预览 lucide:search" })).not.toBeInTheDocument();
  expect(screen.getByText("已选 1 / 200 项")).toBeInTheDocument();
});
it("does not report a cancelled save dialog as success and preserves selection", async () => {
  api.export.mockResolvedValue(null);
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  expect(screen.getByText("已取消保存，所选素材已保留。")).toBeInTheDocument();
  expect(screen.getByText("已选 1 / 200 项")).toBeInTheDocument();
});
it("reports an aborted export as a neutral notice instead of an error and keeps the selection", async () => {
  let reject!: (reason: unknown) => void;
  api.export.mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  const id = api.export.mock.calls[0][0];
  fireEvent.click(screen.getByRole("button", { name: "取消导出" }));
  expect(api.cancel).toHaveBeenCalledWith(id);
  await act(async () => reject(new Error("任务已取消")));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("status")).toHaveTextContent("已取消导出，所选素材已保留。");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText("已选 1 / 200 项")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "选择位置并保存 ZIP" })).toBeEnabled();
});
it("reports export failure and allows retry without losing the source selection", async () => {
  api.export.mockRejectedValue(new Error("existing archive"));
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  expect(screen.getByRole("alert")).toHaveTextContent("existing archive");
  expect(screen.queryByText("已取消导出，所选素材已保留。")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "选择位置并保存 ZIP" })).toBeEnabled();
});
it("copies the backend-produced SVG and surfaces clipboard failure", async () => {
  const svg = "<svg><metadata>complete license</metadata></svg>";
  api.copy.mockResolvedValue(svg);
  api.clipboard.mockRejectedValue(new Error("clipboard blocked"));
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "复制 SVG" }));
  await act(async () => {});
  expect(api.clipboard).toHaveBeenCalledWith(svg);
  expect(screen.getByText("复制失败：Error: clipboard blocked")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "复制 SVG" })).toBeEnabled();
});
it("cancels an active export when the page unmounts", async () => {
  api.export.mockReturnValue(new Promise(() => {}));
  const page = render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  const id = api.export.mock.calls[0][0];
  page.unmount();
  expect(api.cancel).toHaveBeenCalledWith(id);
});
it("renders preview data without interpreting SVG as HTML", () => {
  const url = materialPreview(item("search"), "#abcdef");
  expect(url).toMatch(/^data:image\/svg\+xml/);
  expect(decodeURIComponent(url)).toContain("#abcdef");
  expect(materialPreview(item("search"), '" onload="x')).not.toContain("onload");
});
it("copies PNG through the native command with current output settings and blocks duplicate actions", async () => {
  let finish!: () => void;
  api.copyPng.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<MaterialsPage />);
  await settle();
  fireEvent.pointerDown(screen.getByRole("button", { name: "图标颜色" }), { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("button", { name: "图标颜色" }));
  fireEvent.change(screen.getByRole("textbox", { name: "十六进制颜色" }), { target: { value: "#abcdef" } });
  fireEvent.click(screen.getByRole("button", { name: "应用" }));
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  expect(api.copyPng).toHaveBeenCalledExactlyOnceWith(item("search").asset, 1024, "#abcdef");
  expect(screen.getByRole("button", { name: "复制 PNG" })).toBeDisabled();
  expect(api.copy).not.toHaveBeenCalled();
  expect(api.clipboard).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(screen.getByText("已复制透明 PNG，长边 1024 px，图片包含来源和完整许可声明。")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "复制 PNG" })).toBeEnabled();
});
it("shows PNG clipboard failures and allows another copy attempt", async () => {
  api.copyPng.mockRejectedValueOnce(new Error("剪贴板正被其他应用使用"));
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  await act(async () => {});
  expect(screen.getByText(/复制失败：.*剪贴板正被其他应用使用/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "复制 PNG" })).toBeEnabled();
  api.copyPng.mockResolvedValueOnce(undefined);
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  await act(async () => {});
  expect(api.copyPng).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/已复制透明 PNG/)).toBeInTheDocument();
});
it("keeps export progress separate for the same icon across library revisions", async () => {
  render(<MaterialsPage />);
  await settle();
  const old = item("search");
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  const next = { ...old, asset: { ...old.asset, revision: "b".repeat(64) }, version: "1.2.4" };
  api.search.mockResolvedValue(result([next]));
  fireEvent.click(screen.getByRole("button", { name: "更新图标库" }));
  await settle();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  api.export.mockImplementation((_id, _request, progress) => {
    progress({ key: materialProgressKey(old), status: "prepared", completed: 1, total: 2, error: null });
    return new Promise(() => {});
  });
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  expect(within(screen.getByRole("dialog")).getAllByText("已准备")).toHaveLength(1);
  expect(within(screen.getByRole("dialog")).getAllByText("等待导出")).toHaveLength(1);
  expect(api.export.mock.calls[0][1].items).toEqual([old.asset, next.asset]);
});

it("updates only the selected SVG while dragging and commits other previews on pointer release", async () => {
  render(<MaterialsPage />);
  await settle();
  const selected = screen.getByRole("button", { name: "预览 lucide:search" }).querySelector("img")!;
  const other = screen.getByRole("button", { name: "预览 lucide:settings" }).querySelector("img")!;
  const originalSelected = selected.getAttribute("src");
  const originalOther = other.getAttribute("src");
  fireEvent.click(screen.getByRole("button", { name: "图标颜色" }));
  const spectrum = screen.getByRole("slider", { name: "饱和度与亮度" });
  vi.spyOn(spectrum, "getBoundingClientRect").mockReturnValue({
    left: 100,
    top: 100,
    width: 200,
    height: 100,
    right: 300,
    bottom: 200,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
  const pointer = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, "pointerId", { value: 1 });
    fireEvent(spectrum, event);
  };
  pointer("pointerdown", 180, 120);
  pointer("pointermove", 240, 150);
  expect(selected.getAttribute("src")).not.toBe(originalSelected);
  expect(other.getAttribute("src")).toBe(originalOther);
  expect(screen.getByAltText("search图标预览").getAttribute("src")).toBe(selected.getAttribute("src"));
  pointer("pointerup", 240, 150);
  const committed = decodeURIComponent(selected.getAttribute("src")!).match(/#[0-9a-f]{6}/)![0];
  expect(other.getAttribute("src")).not.toBe(originalOther);
  expect(decodeURIComponent(other.getAttribute("src")!)).toContain(committed);
});
it("rejects invalid color text and supports keyboard color changes", async () => {
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "图标颜色" }));
  fireEvent.change(screen.getByRole("textbox", { name: "十六进制颜色" }), { target: { value: "#zzzzzz" } });
  fireEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(screen.getByRole("alert")).toHaveTextContent("请输入 6 位十六进制颜色");
  const original = screen.getByAltText("search图标预览").getAttribute("src");
  fireEvent.keyDown(screen.getByRole("slider", { name: "饱和度与亮度" }), { key: "ArrowLeft" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByAltText("search图标预览").getAttribute("src")).not.toBe(original);
});

it("keeps PNG copy resolution independent from the SVG size and export settings", async () => {
  render(<MaterialsPage />);
  await settle();
  expect(screen.getByRole("combobox", { name: "图标尺寸" })).toHaveTextContent("24 px");
  expect(screen.getByRole("combobox", { name: "PNG 复制长边" })).toHaveTextContent("1024 px");
  const native = screen.getByRole("combobox", { name: "PNG 复制长边" }).closest("div")!.querySelector("select")!;
  fireEvent.change(native, { target: { value: "2048" } });
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  await act(async () => {});
  expect(api.copyPng).toHaveBeenCalledWith(item("search").asset, 2048, "#0067c0");
  expect(screen.getByRole("combobox", { name: "图标尺寸" })).toHaveTextContent("24 px");
  api.copy.mockResolvedValue("<svg/>");
  fireEvent.click(screen.getByRole("button", { name: "复制 SVG" }));
  await act(async () => {});
  expect(api.copy).toHaveBeenCalledWith(item("search").asset, 24, "#0067c0");
  fireEvent.click(screen.getByRole("checkbox", { name: "选择 lucide:search" }));
  fireEvent.click(screen.getByRole("button", { name: "导出所选" }));
  api.export.mockResolvedValue(null);
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存 ZIP" }));
  await act(async () => {});
  expect(api.export.mock.lastCall?.[1].size).toBe(24);
});
it("switches to the hand-drawn pad and reports the cached catalogue", async () => {
  render(<MaterialsPage />);
  await settle();
  fireEvent.click(screen.getByText("手绘"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(screen.getByLabelText("手绘画板，画一个大概的轮廓")).toBeInTheDocument();
  expect(screen.getByText(/已索引 2 个图标/)).toBeInTheDocument();
  expect(screen.getByText(/在画板上画一个大概的轮廓/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("关键词"));
  expect(screen.queryByLabelText("手绘画板，画一个大概的轮廓")).not.toBeInTheDocument();
});
