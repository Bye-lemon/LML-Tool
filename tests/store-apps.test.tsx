import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StoreAppsPage from "@/pages/StoreAppsPage";
import { hasStoreUpdate, type StoreFavorite } from "@/lib/store-apps";
const api = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  check: vi.fn(),
  ack: vi.fn(),
  remove: vi.fn(),
  query: vi.fn(),
}));
vi.mock("@/lib/store-apps", async (original) => ({
  ...(await original<object>()),
  storeFavorites: api.list,
  storeFavoriteAdd: api.add,
  storeFavoriteCheck: api.check,
  storeFavoriteAck: api.ack,
  storeFavoriteRemove: api.remove,
  storeQuery: api.query,
}));
vi.mock("@/lib/tauri-commands", () => ({ openUrl: vi.fn() }));
const favorite: StoreFavorite = {
  productId: "9PLM9XGG6VKS",
  title: "ChatGPT",
  architecture: "x64",
  baseline: "1.9.0.0",
  latest: "1.9.0.0",
  checkedAt: "2026-09-30T00:00:00Z",
  error: null,
};
beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([favorite]);
});
afterEach(cleanup);
it("compares numeric versions and preserves an update until explicit acknowledgement", async () => {
  const updated = { ...favorite, latest: "1.10.0.0" };
  expect(hasStoreUpdate(updated)).toBe(true);
  expect(hasStoreUpdate({ ...favorite, latest: "1.8.0.0" })).toBe(false);
  api.check.mockResolvedValue([updated]);
  api.ack.mockResolvedValue([{ ...updated, baseline: updated.latest }]);
  render(<StoreAppsPage />);
  const row = await screen.findByRole("article", { name: "ChatGPT x64" });
  fireEvent.click(within(row).getByRole("button", { name: "检查更新" }));
  await within(row).findByText("有更新");
  expect(api.ack).not.toHaveBeenCalled();
  fireEvent.click(within(row).getByRole("button", { name: "检查更新" }));
  await within(row).findByText("有更新");
  fireEvent.click(within(row).getByRole("button", { name: "确认当前版本" }));
  await within(row).findByText("未发现更新");
  expect(api.ack).toHaveBeenCalledWith(updated);
});
it("continues a batch after one item's error and keeps its previous versions", async () => {
  const second = { ...favorite, productId: "9NBLGGH4NNS1", title: "Another" };
  api.list.mockResolvedValue([favorite, second]);
  api.check.mockResolvedValueOnce([{ ...favorite, error: "FE3 blocked" }, second]).mockResolvedValueOnce([
    { ...favorite, error: "FE3 blocked" },
    { ...second, latest: "2.0.0.0" },
  ]);
  render(<StoreAppsPage />);
  await screen.findByRole("article", { name: "Another x64" });
  fireEvent.click(screen.getByRole("button", { name: "检查全部" }));
  await screen.findByText("检查完成：2 项，1 项失败。");
  expect(api.check).toHaveBeenCalledTimes(2);
  const failed = screen.getByRole("article", { name: "ChatGPT x64" });
  expect(within(failed).getByText("检查失败")).toBeInTheDocument();
  expect(within(failed).getAllByText("1.9.0.0")).toHaveLength(2);
  expect(within(failed).getByRole("button", { name: "确认当前版本" })).toBeDisabled();
});
it("adds a URL and requests fresh links when opening a favorite", async () => {
  api.add.mockResolvedValue([favorite]);
  api.query.mockResolvedValue({
    productId: favorite.productId,
    title: favorite.title,
    checkedAt: favorite.checkedAt,
    packages: [],
  });
  render(<StoreAppsPage />);
  const row = await screen.findByRole("article", { name: "ChatGPT x64" });
  const url = "https://www.microsoft.com/store/productId/9PLM9XGG6VKS";
  fireEvent.change(screen.getByLabelText("商店链接或 Product ID"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "收藏软件" }));
  await screen.findByText(/已收藏/);
  expect(api.add).toHaveBeenCalledWith(url, "x64");
  fireEvent.click(within(row).getByRole("button", { name: "获取下载链接" }));
  await screen.findByRole("heading", { name: "ChatGPT · 9PLM9XGG6VKS" });
  expect(api.query).toHaveBeenCalledWith(favorite.productId, "x64");
});

it("announces the visible favorite count as the filter changes", async () => {
  render(<StoreAppsPage />);
  await screen.findByRole("article", { name: "ChatGPT x64" });

  const filter = screen.getByRole("textbox", { name: "筛选收藏" });
  fireEvent.change(filter, { target: { value: "chat" } });
  expect(screen.getByRole("status")).toHaveTextContent("当前筛选显示 1 / 1 项");

  fireEvent.change(filter, { target: { value: "not-found" } });
  expect(screen.getByRole("status")).toHaveTextContent("当前筛选显示 0 / 1 项");
  expect(screen.getByText("没有匹配的收藏。")).toBeInTheDocument();
});
