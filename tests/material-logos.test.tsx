import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { LogoMaterialsPanel } from "@/components/materials/LogoMaterialsPanel";
import MaterialsPage from "@/pages/MaterialsPage";
import type { MaterialLogo, MaterialLogoPrepared, MaterialLogoSearchResult } from "@/lib/material-logos";
const api = vi.hoisted(() => ({
  search: vi.fn(),
  prepare: vi.fn(),
  download: vi.fn(),
  copyPng: vi.fn(),
  clipboard: vi.fn(),
  cancel: vi.fn(),
  icons: vi.fn(),
  open: vi.fn(),
}));
vi.mock("@/lib/material-logos", async (original) => ({
  ...(await original<object>()),
  searchMaterialLogos: api.search,
  prepareMaterialLogo: api.prepare,
  downloadMaterialLogo: api.download,
  copyMaterialLogoPng: api.copyPng,
}));
vi.mock("@/lib/materials", async (original) => ({
  ...(await original<object>()),
  searchMaterials: api.icons,
  cancelMaterialTask: api.cancel,
}));
vi.mock("@/lib/tauri-commands", () => ({ openUrl: api.open }));
vi.mock("@/hooks/useDesktopTask", () => ({ useDesktopTask: vi.fn() }));
const logo = (name: string, id: string): MaterialLogo => ({
  asset: { source: "svgl", revision: "a".repeat(64), id: id.repeat(64), contentHash: null },
  name,
  variant: "图形",
  theme: "any",
  previewUrl: `https://svgl.app/${name.toLowerCase()}.svg`,
  brandUrl: "https://example.com",
  guidelinesUrl: "https://example.com/brand",
  integrity: null,
});
const logos = [logo("GitHub", "b"), logo("OpenAI", "c")];
const prepare = (i: MaterialLogo): MaterialLogoPrepared => ({
  asset: { ...i.asset, contentHash: "d".repeat(64) },
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><metadata>MIT License; ${i.name}</metadata><path fill="#ff0033" d="M0 0H80V40Z"/></svg>`,
  width: 80,
  height: 40,
});
function result(items = logos, failed = false): MaterialLogoSearchResult {
  return {
    items,
    total: items.length,
    offset: 0,
    sources: [
      {
        id: "svgl",
        name: "Svgl",
        url: "https://svgl.app",
        license: "MIT",
        licenseUrl: "https://github.com/pheralb/svgl/blob/main/LICENSE",
        count: 200,
        excludedCount: 0,
        cachedAt: "2026-09-30",
        error: null,
      },
      {
        id: "svg-logos",
        name: "SVG Logos",
        url: "https://svglogos.dev",
        license: "CC0-1.0",
        licenseUrl: "https://github.com/gilbarbara/logos/blob/master/LICENSE.txt",
        count: failed ? 0 : 100,
        excludedCount: 0,
        cachedAt: null,
        error: failed ? "来源连接失败" : null,
      },
    ],
  };
}
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(310);
  });
function panel() {
  return render(<LogoMaterialsPanel active onBusyChange={vi.fn()} />);
}

it("restores logo pagination focus after async search reaches either endpoint", async () => {
  api.search.mockResolvedValueOnce({ ...result([logos[0]]), total: 49 });
  api.search.mockResolvedValueOnce({ ...result([logos[1]]), total: 49, offset: 48 });
  api.search.mockResolvedValueOnce({ ...result([logos[0]]), total: 49 });
  panel();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(310);
  });
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(next).toBeDisabled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(310);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  const previous = screen.getByRole("button", { name: "上一页" });
  expect(previous).toHaveFocus();
  expect(api.search.mock.lastCall?.[0].offset).toBe(48);
  fireEvent.click(previous);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(310);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(next).toHaveFocus();
  expect(api.search.mock.lastCall?.[0].offset).toBe(0);
});
function select(name: string, value: string) {
  const control = screen.getByRole("combobox", { name });
  const native = control.closest("label")?.querySelector("select");
  if (!native) throw new Error(`Missing native select: ${name}`);
  fireEvent.change(native, { target: { value } });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.stubGlobal(
    "matchMedia",
    vi.fn((media: string) => ({
      matches: false,
      media,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  );
  api.search.mockResolvedValue(result());
  api.prepare.mockImplementation(async (i) => prepare(logos.find((l) => l.asset.id === i.id)!));
  api.icons.mockResolvedValue({ items: [], total: 0, offset: 0, collections: [], expandedQueries: [] });
  api.cancel.mockResolvedValue(true);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: api.clipboard }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("reveals stacked logo details after selection and returns to the original preview", async () => {
  const user = userEvent.setup();
  let frame!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((next) => {
    frame = next;
    return 1;
  });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("aria-label") === "Logo 搜索结果") return new DOMRect(12, 0, 350, 800);
    if (this.getAttribute("aria-label") === "Logo 详情") return new DOMRect(12, 816, 350, 600);
    return new DOMRect(0, 0, 100, 36);
  });
  panel();
  await settle();
  vi.useRealTimers();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((next) => {
    frame = next;
    return 1;
  });
  const trigger = screen.getByRole("button", { name: "预览 OpenAI · svgl · 图形 · 通用" });
  await user.click(trigger);
  act(() => frame(0));
  const detail = screen.getByRole("complementary", { name: "Logo 详情" });
  expect(detail).toHaveFocus();
  expect(within(detail).getByRole("heading")).toHaveTextContent("OpenAI");
  expect(HTMLElement.prototype.scrollIntoView).toHaveBeenLastCalledWith({ block: "start", behavior: "smooth" });
  await user.click(screen.getByRole("button", { name: "返回 Logo 结果" }));
  expect(trigger).toHaveFocus();
});

it("keeps focus on logo results in an adjacent layout and does not reveal automatic selections", async () => {
  const user = userEvent.setup();
  let frame!: FrameRequestCallback;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((next) => {
    frame = next;
    return 1;
  });
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("aria-label") === "Logo 搜索结果") return new DOMRect(12, 0, 900, 800);
    if (this.getAttribute("aria-label") === "Logo 详情") return new DOMRect(928, 0, 320, 600);
    return new DOMRect(0, 0, 100, 36);
  });
  panel();
  const input = screen.getByRole("textbox", { name: "Logo 关键词" });
  input.focus();
  await settle();
  vi.useRealTimers();
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((next) => {
    frame = next;
    return 1;
  });
  expect(input).toHaveFocus();
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  const trigger = screen.getByRole("button", { name: "预览 OpenAI · svgl · 图形 · 通用" });
  await user.click(trigger);
  act(() => frame(0));
  expect(trigger).toHaveFocus();
  expect(HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();
});
it("opens the third tab without requesting logos before activation", async () => {
  render(<MaterialsPage />);
  await settle();
  expect(api.search).not.toHaveBeenCalled();
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["图标与 SVG", "图片", "Logo"]);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Logo" }), { button: 0, ctrlKey: false });
  await settle();
  expect(api.search).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "下载 SVG" })).toBeEnabled();
});
it("sends source theme query and refresh intent while retaining the search across tabs", async () => {
  render(<MaterialsPage />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Logo" }), { button: 0, ctrlKey: false });
  await settle();
  fireEvent.change(screen.getByRole("textbox", { name: "Logo 关键词" }), { target: { value: "OpenAI" } });
  select("Logo 来源", "svgl");
  select("文件版本", "dark");
  await settle();
  expect(api.search.mock.lastCall?.[0]).toEqual({
    query: "OpenAI",
    source: "svgl",
    theme: "dark",
    offset: 0,
    limit: 48,
    refresh: false,
  });
  fireEvent.click(screen.getByRole("button", { name: "更新来源" }));
  await settle();
  expect(api.search.mock.lastCall?.[0].refresh).toBe(true);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "图标与 SVG" }), { button: 0, ctrlKey: false });
  await settle();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Logo" }), { button: 0, ctrlKey: false });
  await settle();
  expect(screen.getByRole("textbox", { name: "Logo 关键词" })).toHaveValue("OpenAI");
});
it("shows partial source failures beside usable results and brand rights directly", async () => {
  api.search.mockResolvedValue(result(logos, true));
  panel();
  await settle();
  expect(screen.getByText("来源连接失败")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下载 PNG" })).toBeEnabled();
  expect(screen.getByText(/库的代码许可不授予品牌使用权/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "品牌规范" }));
  expect(api.open).toHaveBeenCalledWith("https://example.com/brand");
});
it("copies original-color SVG with notices and changes preview background without preparing again", async () => {
  panel();
  await settle();
  const preparedCount = api.prepare.mock.calls.length;
  select("预览背景", "dark");
  fireEvent.click(screen.getByRole("button", { name: "复制 SVG" }));
  await act(async () => {});
  expect(api.clipboard).toHaveBeenCalledWith(prepare(logos[0]).svg);
  expect(api.prepare).toHaveBeenCalledTimes(preparedCount);
  expect(screen.getByText(/已复制原色 SVG/)).toBeInTheDocument();
});
it("passes the frozen preview reference and selected long edge to native PNG copy", async () => {
  panel();
  await settle();
  select("PNG 长边", "512");
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  await act(async () => {});
  expect(api.copyPng).toHaveBeenCalledWith(prepare(logos[0]).asset, 512);
  expect(api.clipboard).not.toHaveBeenCalled();
  expect(screen.getByText(/已复制透明 PNG/)).toBeInTheDocument();
});
it("cancelled save preserves selection and does not report a saved file", async () => {
  api.download.mockResolvedValue(null);
  panel();
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "下载 SVG" }));
  await act(async () => {});
  expect(api.download).toHaveBeenCalledWith(expect.any(String), prepare(logos[0]).asset, "svg", 256);
  expect(screen.getByText("已取消保存，当前 Logo 已保留。")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下载 SVG" })).toBeEnabled();
});
it("freezes tabs and prevents overlapping actions during save", async () => {
  let finish!: (v: null) => void;
  api.download.mockReturnValue(
    new Promise((r) => {
      finish = r;
    }),
  );
  render(<MaterialsPage />);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Logo" }), { button: 0, ctrlKey: false });
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "下载 PNG" }));
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  expect(api.download).toHaveBeenCalledTimes(1);
  expect(api.copyPng).not.toHaveBeenCalled();
  expect(screen.getByRole("tab", { name: "图片" })).toBeDisabled();
  await act(async () => finish(null));
  expect(screen.getByRole("tab", { name: "图片" })).toBeEnabled();
});
it("a failed preview disables export and offers a working retry", async () => {
  api.prepare.mockRejectedValueOnce(new Error("不支持的 SVG 元素"));
  panel();
  await settle();
  expect(screen.getByRole("alert")).toHaveTextContent("不支持的 SVG 元素");
  expect(screen.getByRole("button", { name: "下载 SVG" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "重试预览" }));
  await act(async () => {});
  expect(screen.getByRole("button", { name: "下载 SVG" })).toBeEnabled();
});
it("late preview responses cannot replace the newly selected logo", async () => {
  let finish!: (v: MaterialLogoPrepared) => void;
  let oldSignal!: AbortSignal;
  api.prepare.mockImplementationOnce((_asset, signal) => {
    oldSignal = signal;
    return new Promise((r) => {
      finish = r;
    });
  });
  panel();
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "预览 OpenAI · svgl · 图形 · 通用" }));
  await act(async () => {});
  expect(oldSignal.aborted).toBe(true);
  await act(async () => finish(prepare(logos[0])));
  const details = within(screen.getByRole("complementary", { name: "Logo 详情" }));
  expect(details.getByRole("img")).toHaveAttribute("alt", "OpenAI Logo 预览");
  fireEvent.click(details.getByRole("button", { name: "下载 PNG" }));
  await act(async () => {});
  expect(api.download.mock.lastCall?.[1]).toEqual(prepare(logos[1]).asset);
});
it("copy errors release the action lock and allow a successful retry", async () => {
  api.copyPng.mockRejectedValueOnce(new Error("剪贴板被占用"));
  panel();
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  await act(async () => {});
  expect(screen.getByRole("alert")).toHaveTextContent("剪贴板被占用");
  fireEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  await act(async () => {});
  expect(api.copyPng).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
it("aborts pending search on deactivation and cancels an owned download on unmount", async () => {
  let searchSignal!: AbortSignal;
  api.search.mockImplementation((_request, signal) => {
    searchSignal = signal;
    return new Promise(() => {});
  });
  const view = panel();
  await settle();
  view.rerender(<LogoMaterialsPanel active={false} onBusyChange={vi.fn()} />);
  expect(searchSignal.aborted).toBe(true);
  view.unmount();
  api.search.mockResolvedValue(result());
  api.download.mockReturnValue(new Promise(() => {}));
  const next = panel();
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "下载 SVG" }));
  const id = api.download.mock.lastCall?.[0];
  next.unmount();
  expect(api.cancel).toHaveBeenCalledWith(id);
});
