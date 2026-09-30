import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { ImageMaterialsPanel } from "@/components/materials/ImageMaterialsPanel";
import MaterialsPage from "@/pages/MaterialsPage";
import { imageAttribution, type MaterialImage, type MaterialImageSearchResult } from "@/lib/material-images";

const api = vi.hoisted(() => ({
  search: vi.fn(),
  export: vi.fn(),
  cancel: vi.fn(),
  clipboard: vi.fn(),
  open: vi.fn(),
  icons: vi.fn(),
  status: vi.fn(),
  saveKey: vi.fn(),
  removeKey: vi.fn(),
}));
vi.mock("@/lib/material-images", async (original) => ({
  ...(await original<object>()),
  searchMaterialImages: api.search,
  exportMaterialImages: api.export,
  getMaterialImageSourceStatus: api.status,
  setUnsplashAccessKey: api.saveKey,
  removeUnsplashAccessKey: api.removeKey,
}));
vi.mock("@/lib/materials", async (original) => ({
  ...(await original<object>()),
  cancelMaterialTask: api.cancel,
  searchMaterials: api.icons,
}));
vi.mock("@/lib/tauri-commands", () => ({ openUrl: api.open }));
vi.mock("@/hooks/useDesktopTask", () => ({ useDesktopTask: vi.fn() }));

function image(title: string, overrides: Partial<MaterialImage> = {}): MaterialImage {
  const tail = title
    .split("")
    .reduce((sum, c) => sum + c.charCodeAt(0), 0)
    .toString(16)
    .padStart(12, "0");
  return {
    id: `12345678-1234-4567-89ab-${tail}`,
    title,
    creator: "Creator",
    creatorUrl: "https://unsplash.com/@creator?utm_source=lml-tool&utm_medium=referral",
    sourceUrl: "https://unsplash.com/photos/test-photo",
    originalUrl: "https://images.unsplash.com/photo-test?w=3000&ixid=token",
    thumbnailUrl: "https://images.unsplash.com/photo-test?w=400&ixid=token",
    previewUrl: "https://images.unsplash.com/photo-test?w=1080&ixid=token",
    provider: "unsplash",
    source: "Unsplash",
    width: 3000,
    height: 2000,
    license: "unsplash",
    licenseVersion: "",
    licenseUrl: "https://unsplash.com/license",
    attribution: `${title} by Creator`,
    retrievedAt: "2026-09-30T00:00:00Z",
    downloadAllowed: true,
    restriction: null,
    ...overrides,
  };
}
function result(items: MaterialImage[], page = 1): MaterialImageSearchResult {
  return {
    items,
    page,
    pageCount: 3,
    resultCount: 60,
    filteredCount: 0,
    searchQuery: "forest",
    cached: false,
    retrievedAt: "2026-09-30T00:00:00Z",
    remainingRequests: 48,
    requestLimit: 50,
  };
}
async function search(value = "森林") {
  await act(async () => {});
  fireEvent.change(screen.getByRole("textbox", { name: "图片关键词" }), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "搜索图片" }));
  await act(async () => {});
}
beforeEach(() => {
  vi.resetAllMocks();
  api.search.mockResolvedValue(result([image("森林"), image("湖泊")]));
  api.cancel.mockResolvedValue(true);
  api.status.mockResolvedValue(true);
  api.saveKey.mockResolvedValue(undefined);
  api.removeKey.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: api.clipboard }, configurable: true });
  api.icons.mockResolvedValue({ items: [], total: 0, offset: 0, expandedQueries: [], collections: [] });
});
afterEach(cleanup);

it("restores photo pagination focus after searches without changing the completed query", async () => {
  api.search.mockResolvedValueOnce(result([image("森林")], 1));
  api.search.mockResolvedValueOnce(result([image("湖泊")], 2));
  api.search.mockResolvedValueOnce(result([image("海岸")], 3));
  api.search.mockResolvedValueOnce(result([image("湖泊")], 2));
  api.search.mockResolvedValueOnce(result([image("森林")], 1));
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search("森林");
  const next = screen.getByRole("button", { name: "下一页图片" });
  next.focus();
  fireEvent.click(next);
  await waitFor(() => expect(next).toHaveFocus());
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  const previous = screen.getByRole("button", { name: "上一页图片" });
  await waitFor(() => expect(previous).toHaveFocus());
  expect(api.search.mock.lastCall?.[0]).toMatchObject({ query: "森林", page: 3 });
  fireEvent.click(previous);
  await waitFor(() => expect(previous).toBeEnabled());
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
  expect(api.search.mock.lastCall?.[0]).toMatchObject({ query: "森林", page: 1 });
});

it("returns keyboard focus to the image source button after Escape and explicit close", async () => {
  const user = userEvent.setup();
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await act(async () => {});
  const trigger = screen.getByRole("button", { name: "图片来源" });
  await user.click(trigger);
  expect(screen.getByLabelText("Unsplash Access Key")).toHaveFocus();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.keyboard(" ");
  await user.click(screen.getByRole("button", { name: "关闭来源说明" }));
  await waitFor(() => expect(trigger).toHaveFocus());
});

it("returns keyboard focus to image download and keeps download details in its scroll region", async () => {
  const user = userEvent.setup();
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  await user.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  const trigger = screen.getByRole("button", { name: "下载所选图片" });
  await user.click(trigger);
  const region = within(screen.getByRole("dialog")).getByRole("region", { name: "待下载图片" });
  expect(region).toHaveClass("min-h-0", "overflow-y-auto");
  expect(within(region).getByText("保存内容")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.keyboard(" ");
  await user.click(within(screen.getByRole("dialog")).getAllByRole("button", { name: "关闭" })[0]);
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(api.export).not.toHaveBeenCalled();
  await user.keyboard(" ");
  await user.click(screen.getByRole("button", { name: "移除图片 森林" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("region", { name: "图片搜索结果" })).toHaveFocus());
  expect(trigger).toBeDisabled();
});

it("requests no images until an explicit search and sends the selected filters", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  expect(api.search).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "图片关键词" }), { target: { value: "森林" } });
  expect(api.search).not.toHaveBeenCalled();
  await search();
  expect(api.search.mock.calls[0][0]).toEqual({
    query: "森林",
    orientation: "all",
    orderBy: "relevant",
    minLongEdge: 0,
    page: 1,
  });
  await userEvent.click(screen.getByRole("combobox", { name: "图片方向" }));
  await userEvent.click(screen.getByRole("option", { name: "竖图" }));
  await act(async () => {});
  expect(api.search.mock.calls[1][0].orientation).toBe("tall");
  expect(api.search.mock.calls[1][0].page).toBe(1);
});

it("requires a configured key, clears the password after saving and reports credential failures", async () => {
  api.status.mockResolvedValue(false);
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await act(async () => {});
  const searchButton = screen.getByRole("button", { name: "搜索图片" });
  expect(searchButton).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "图片来源" }));
  const field = screen.getByLabelText("Unsplash Access Key");
  expect(field).toHaveAttribute("type", "password");
  fireEvent.change(field, { target: { value: "test_access_key_123456789" } });
  api.saveKey.mockRejectedValueOnce(new Error("凭据管理器不可用"));
  fireEvent.click(screen.getByRole("button", { name: "保存 Access Key" }));
  await act(async () => {});
  expect(screen.getByRole("alert")).toHaveTextContent("凭据管理器不可用");
  expect(searchButton).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "保存 Access Key" }));
  await act(async () => {});
  expect(field).toHaveValue("");
  expect(searchButton).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "移除 Access Key" }));
  expect(api.removeKey).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认移除 Access Key" }));
  await act(async () => {});
  expect(api.removeKey).toHaveBeenCalledOnce();
  expect(searchButton).toBeDisabled();
});

it("hotlinks the API thumbnail and preview URLs, links credits and shows query-time quota", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  const preview = screen.getByRole("img", { name: "森林图片预览" });
  expect(preview).toHaveAttribute("src", image("森林").previewUrl);
  const card = screen.getByRole("button", { name: "预览图片 森林" });
  expect(card.querySelector("img")).toHaveAttribute("src", image("森林").thumbnailUrl);
  const details = within(screen.getByRole("complementary", { name: "图片详情" }));
  fireEvent.click(details.getByRole("button", { name: "Creator" }));
  expect(api.open).toHaveBeenCalledWith(image("森林").creatorUrl);
  expect(screen.getByText(/查询时 API 剩余 48 \/ 50 次/)).toBeInTheDocument();
});

it("retains selections across searches and both result layouts", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  fireEvent.click(screen.getByRole("button", { name: "批量挑选" }));
  expect(screen.getByRole("checkbox", { name: "选择图片 森林" })).toBeChecked();
  api.search.mockResolvedValue(result([image("城市")]));
  await search("城市");
  expect(screen.getByText("已选 1 / 20 张图片")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 城市" }));
  fireEvent.click(screen.getByRole("button", { name: "下载所选图片" }));
  const region = within(screen.getByRole("dialog")).getByRole("region", { name: "待下载图片" });
  expect(within(within(region).getByRole("list", { name: "下载图片清单" })).getAllByRole("listitem")).toHaveLength(2);
  expect(region).toHaveAttribute("tabindex", "0");
  api.export.mockResolvedValue({ path: "D:/images.zip", files: 2 });
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存图片 ZIP" }));
  await act(async () => {});
  expect(api.export.mock.calls[0][1].map((item: MaterialImage) => item.id)).toEqual([
    image("森林").id,
    image("城市").id,
  ]);
  expect(screen.getByText("已保存 2 张图片与来源记录：D:/images.zip")).toBeInTheDocument();
});

it("disables unsupported licences and selects only downloadable items", async () => {
  api.search.mockResolvedValue(
    result([image("森林"), image("禁止商用", { license: "by-nc", downloadAllowed: false, restriction: "禁止商用" })]),
  );
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  expect(screen.getByRole("checkbox", { name: "选择图片 禁止商用" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "选择本页图片" }));
  expect(screen.getByText("已选 1 / 20 张图片")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "预览图片 禁止商用" }));
  const detail = within(screen.getByRole("complementary", { name: "图片详情" }));
  expect(detail.getByRole("button", { name: "加入下载" })).toBeDisabled();
  expect(detail.getByRole("button", { name: "复制署名" })).toBeDisabled();
});

it("ignores late search results after a newer query and cancellation", async () => {
  let finish!: (value: MaterialImageSearchResult) => void;
  api.search.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search("旧查询");
  const signal = api.search.mock.calls[0][1] as AbortSignal;
  await search("新查询");
  expect(signal.aborted).toBe(true);
  await act(async () => finish(result([image("过期图片")])));
  expect(screen.queryByRole("button", { name: "预览图片 过期图片" })).not.toBeInTheDocument();
  api.search.mockImplementationOnce(() => new Promise(() => {}));
  await search("等待");
  fireEvent.click(screen.getByRole("button", { name: "取消搜索" }));
  expect((api.search.mock.calls[2][1] as AbortSignal).aborted).toBe(true);
  expect(screen.getByText("已取消搜索，已有结果和选择已保留。")).toBeInTheDocument();
});

it("resets pagination for new filters and keeps selected items after search failure", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  api.search.mockResolvedValue(result([image("湖泊")], 2));
  fireEvent.click(screen.getByRole("button", { name: "下一页图片" }));
  await act(async () => {});
  expect(api.search.mock.calls[1][0].page).toBe(2);
  api.search.mockRejectedValue(new Error("Unsplash rate limited"));
  await userEvent.click(screen.getByRole("combobox", { name: "图片排序" }));
  await userEvent.click(screen.getByRole("option", { name: "最新" }));
  await act(async () => {});
  expect(api.search.mock.calls[2][0].page).toBe(1);
  expect(screen.getByRole("alert")).toHaveTextContent("Unsplash rate limited");
  expect(screen.queryByRole("button", { name: "预览图片 湖泊" })).not.toBeInTheDocument();
  expect(screen.getByText("已选 1 / 20 张图片")).toBeInTheDocument();
});

it("paginates the retained results with their completed query after cancelling a replacement search", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search("森林");
  api.search.mockImplementationOnce(() => new Promise(() => {}));
  await search("城市");
  const cancelled = api.search.mock.calls[1][1] as AbortSignal;
  fireEvent.click(screen.getByRole("button", { name: "取消搜索" }));
  expect(cancelled.aborted).toBe(true);
  expect(screen.getByRole("button", { name: "预览图片 森林" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "下一页图片" }));
  await act(async () => {});
  expect(api.search.mock.calls[2][0]).toMatchObject({ query: "森林", page: 2, orientation: "all" });
  expect(screen.getByRole("textbox", { name: "图片关键词" })).toHaveValue("城市");
});

it("restores the completed filters when a filter search is cancelled", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  api.search.mockImplementationOnce(() => new Promise(() => {}));
  await userEvent.click(screen.getByRole("combobox", { name: "图片方向" }));
  await userEvent.click(screen.getByRole("option", { name: "竖图" }));
  await act(async () => {});
  expect(api.search.mock.calls[1][0].orientation).toBe("tall");
  fireEvent.click(screen.getByRole("button", { name: "取消搜索" }));
  expect(screen.getByRole("combobox", { name: "图片方向" })).toHaveTextContent("不限");
  fireEvent.click(screen.getByRole("button", { name: "下一页图片" }));
  await act(async () => {});
  expect(api.search.mock.calls[2][0]).toMatchObject({ query: "森林", page: 2, orientation: "all" });
});

it("clears the loading state immediately when a pending search is cancelled by hiding the panel", async () => {
  const rendered = render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  api.search.mockImplementationOnce(() => new Promise(() => {}));
  await search("等待");
  const cancelled = api.search.mock.calls[1][1] as AbortSignal;
  expect(screen.getByRole("region", { name: "图片搜索结果" })).toHaveAttribute("aria-busy", "true");
  rendered.rerender(<ImageMaterialsPanel active={false} onBusyChange={vi.fn()} />);
  expect(cancelled.aborted).toBe(true);
  rendered.rerender(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  expect(screen.getByRole("region", { name: "图片搜索结果" })).toHaveAttribute("aria-busy", "false");
  expect(screen.queryByRole("button", { name: "取消搜索" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "预览图片 森林" })).toBeEnabled();
  expect(screen.getByRole("checkbox", { name: "选择图片 森林" })).toBeChecked();
});

it("does not let a late hidden request finish the replacement search or replace its results", async () => {
  let finishOld!: (value: MaterialImageSearchResult) => void;
  let finishNew!: (value: MaterialImageSearchResult) => void;
  const rendered = render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  api.search.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOld = resolve;
      }),
  );
  await search("城市");
  rendered.rerender(<ImageMaterialsPanel active={false} onBusyChange={vi.fn()} />);
  rendered.rerender(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  api.search.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishNew = resolve;
      }),
  );
  await search("湖泊");
  await act(async () => finishOld(result([image("过期图片")])));
  expect(screen.getByRole("region", { name: "图片搜索结果" })).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByRole("button", { name: "预览图片 过期图片" })).not.toBeInTheDocument();
  await act(async () => finishNew(result([image("湖泊")])));
  expect(screen.getByRole("region", { name: "图片搜索结果" })).toHaveAttribute("aria-busy", "false");
  expect(screen.getByRole("button", { name: "预览图片 湖泊" })).toBeEnabled();
});

it("does not report a dismissed save dialog as a successful download", async () => {
  const busy = vi.fn();
  api.export.mockResolvedValue(null);
  render(<ImageMaterialsPanel active onBusyChange={busy} />);
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  fireEvent.click(screen.getByRole("button", { name: "下载所选图片" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存图片 ZIP" }));
  await act(async () => {});
  expect(screen.getByText("已取消保存，所选图片已保留。")).toBeInTheDocument();
  expect(screen.queryByText(/已保存 1 张图片/)).not.toBeInTheDocument();
  expect(busy.mock.calls).toEqual([[true], [false]]);
});

it("shows per-image transfer progress, cancels the active job and permits retry after failure", async () => {
  let finish!: (value: null) => void;
  api.export.mockImplementationOnce((_id, _items, progress) => {
    progress({ key: image("森林").id, status: "downloading", bytes: 1048576, totalBytes: 2097152, error: null });
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  fireEvent.click(screen.getByRole("button", { name: "下载所选图片" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存图片 ZIP" }));
  await act(async () => {});
  expect(screen.getByRole("progressbar", { name: "森林下载进度" })).toHaveAttribute("aria-valuenow", "50");
  fireEvent.click(screen.getByRole("button", { name: "取消图片下载" }));
  expect(api.cancel).toHaveBeenCalledWith(api.export.mock.calls[0][0]);
  await act(async () => finish(null));
  api.export.mockRejectedValue(new Error("licence changed"));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存图片 ZIP" }));
  await act(async () => {});
  expect(screen.getByRole("alert")).toHaveTextContent("licence changed");
  expect(screen.getByRole("button", { name: "选择位置并保存图片 ZIP" })).toBeEnabled();
});

it("copies complete attribution and reports clipboard failure", async () => {
  render(<ImageMaterialsPanel active onBusyChange={vi.fn()} />);
  await search();
  fireEvent.click(screen.getByRole("button", { name: "复制署名" }));
  await act(async () => {});
  expect(api.clipboard).toHaveBeenCalledWith(imageAttribution(image("森林")));
  expect(api.clipboard.mock.calls[0][0]).toContain("https://unsplash.com/license");
  api.clipboard.mockRejectedValue(new Error("clipboard denied"));
  fireEvent.click(screen.getByRole("button", { name: "复制署名" }));
  await act(async () => {});
  expect(screen.getByText(/复制署名失败.*clipboard denied/)).toBeInTheDocument();
});

it("keeps the selected images when a running download is cancelled and unlocks the tabs", async () => {
  let fail!: (reason: Error) => void;
  api.export.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  render(<MaterialsPage />);
  await userEvent.click(screen.getByRole("tab", { name: "图片" }));
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  fireEvent.click(screen.getByRole("button", { name: "下载所选图片" }));
  fireEvent.click(screen.getByRole("button", { name: "选择位置并保存图片 ZIP" }));
  await act(async () => {});
  expect(screen.getByRole("tab", { name: "图标与 SVG", hidden: true })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "取消图片下载" }));
  await act(async () => fail(new Error("图片：任务已取消")));
  expect(screen.getByText("已取消下载，所选图片已保留。")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "图标与 SVG", hidden: true })).toBeEnabled();
  fireEvent.click(screen.getAllByRole("button", { name: "关闭" })[0]);
  expect(screen.getByRole("checkbox", { name: "选择图片 森林" })).toBeChecked();
});

it("cancels pending searches when hidden or unmounted", async () => {
  api.search.mockImplementation(() => new Promise(() => {}));
  const busy = vi.fn();
  const rendered = render(<ImageMaterialsPanel active onBusyChange={busy} />);
  await search();
  const signal = api.search.mock.calls[0][1] as AbortSignal;
  rendered.rerender(<ImageMaterialsPanel active={false} onBusyChange={busy} />);
  expect(signal.aborted).toBe(true);
  rendered.unmount();
});

it("keeps both materials tabs mounted, hides inactive content and retains the image basket", async () => {
  render(<MaterialsPage />);
  expect(screen.queryByRole("textbox", { name: "图片关键词" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: "图片" }));
  await search();
  fireEvent.click(screen.getByRole("checkbox", { name: "选择图片 森林" }));
  await userEvent.click(screen.getByRole("tab", { name: "图标与 SVG" }));
  expect(screen.queryByRole("textbox", { name: "图片关键词" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: "图片" }));
  expect(screen.getByRole("checkbox", { name: "选择图片 森林" })).toBeChecked();
});
