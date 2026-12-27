import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { STATE_COPY } from "@/lib/state-copy";
import { hasStoreUpdate, type StoreFavorite } from "@/lib/store-apps";
import { openUrl } from "@/lib/tauri-commands";
import ProxyConvertPage from "@/pages/ProxyConvertPage";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  check: vi.fn(),
  ack: vi.fn(),
  remove: vi.fn(),
  query: vi.fn(),
  ghList: vi.fn(),
  ghAdd: vi.fn(),
  ghCheck: vi.fn(),
  ghUpdate: vi.fn(),
  ghAck: vi.fn(),
  ghRemove: vi.fn(),
  confirm: vi.fn(),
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

vi.mock("@/lib/github-favorites", async (original) => ({
  ...(await original<object>()),
  githubFavorites: api.ghList,
  githubFavoriteAdd: api.ghAdd,
  githubFavoriteCheck: api.ghCheck,
  githubFavoriteUpdate: api.ghUpdate,
  githubFavoriteAck: api.ghAck,
  githubFavoriteRemove: api.ghRemove,
}));

vi.mock("@/lib/tauri-commands", () => ({ openUrl: vi.fn() }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: api.confirm }) }));

import { formControl } from "./helpers/form-control";

const favorite: StoreFavorite = {
  productId: "9PLM9XGG6VKS",
  title: "ChatGPT",
  architecture: "x64",
  baseline: "1.9.0.0",
  latest: "1.9.0.0",
  checkedAt: "2026-09-30T00:00:00Z",
  error: null,
};

function mountStoreMode() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MemoryRouter initialEntries={["/proxy-convert?source=store"]}>
        <TooltipProvider>
          <ProxyConvertPage />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([favorite]);
  api.ghList.mockResolvedValue([]);
  api.confirm.mockResolvedValue(true);
});
afterEach(cleanup);

it("queries rg-adguard in the app and opens only the returned download link", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const url = "https://tlu.dl.delivery.mp.microsoft.com/package?P1=1800000000";
  api.query.mockResolvedValue({
    productId: favorite.productId,
    title: "安装包查询结果",
    checkedAt: favorite.checkedAt,
    packages: [
      {
        identity: "App_1.0.0.0_x64__pub",
        filename: "App_1.0.0.0_x64__pub.msix",
        version: "1.0.0.0",
        architecture: "x64",
        bytes: 0,
        sha256: "",
        sha1: "a".repeat(40),
        expiresAt: null,
        url,
      },
    ],
  });
  mountStoreMode();
  const row = await screen.findByRole("article", { name: "ChatGPT x64" });
  fireEvent.change(formControl(screen.getByLabelText("查询与下载渠道")), { target: { value: "rg-adguard" } });
  expect(screen.getByLabelText("架构")).toBeEnabled();
  fireEvent.change(screen.getByLabelText("商店链接或 Product ID"), {
    target: { value: favorite.productId.toLowerCase() },
  });
  const section = screen.getByRole("region", { name: "商店链接解析" });
  fireEvent.click(within(section).getByRole("button", { name: "获取下载链接" }));
  await screen.findByText("App_1.0.0.0_x64__pub.msix");
  expect(api.query).toHaveBeenCalledWith(favorite.productId.toLowerCase(), "x64", "rg-adguard");
  expect(writeText).not.toHaveBeenCalled();
  expect(openUrl).not.toHaveBeenCalled();
  expect(screen.getByText(/大小未知.*有效期未提供/)).toBeInTheDocument();
  expect(screen.getByText("SHA-1 校验值")).toBeInTheDocument();
  expect(screen.queryByText("SHA-256 校验值")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "打开下载链接" }));
  await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(url));
  await waitFor(() => expect(within(row).getByRole("button", { name: "获取下载链接" })).toBeEnabled());
  fireEvent.click(within(row).getByRole("button", { name: "获取下载链接" }));
  await vi.waitFor(() => expect(api.query).toHaveBeenCalledTimes(2));
  expect(api.query).toHaveBeenLastCalledWith(favorite.productId, "x64", "rg-adguard");
  await screen.findByText("App_1.0.0.0_x64__pub.msix");
  fireEvent.change(formControl(screen.getByLabelText("查询与下载渠道")), { target: { value: "official" } });
  expect(screen.getByLabelText("架构")).toBeEnabled();
  expect(screen.queryByText("App_1.0.0.0_x64__pub.msix")).not.toBeInTheDocument();
});

it("shows resolver errors and permits retry without opening a website", async () => {
  const writeText = vi.fn();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  api.query.mockRejectedValueOnce(new Error("rg-adguard 拒绝请求（HTTP 403）"));
  api.query.mockResolvedValueOnce({
    productId: favorite.productId,
    title: "安装包查询结果",
    checkedAt: favorite.checkedAt,
    packages: [],
  });
  mountStoreMode();
  await screen.findByRole("article", { name: "ChatGPT x64" });
  fireEvent.change(formControl(screen.getByLabelText("查询与下载渠道")), { target: { value: "rg-adguard" } });
  fireEvent.change(screen.getByLabelText("商店链接或 Product ID"), {
    target: { value: favorite.productId },
  });
  fireEvent.click(
    within(screen.getByRole("region", { name: "商店链接解析" })).getByRole("button", {
      name: "获取下载链接",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 403");
  expect(writeText).not.toHaveBeenCalled();
  expect(openUrl).not.toHaveBeenCalled();
  fireEvent.click(
    within(screen.getByRole("region", { name: "商店链接解析" })).getByRole("button", { name: "获取下载链接" }),
  );
  await screen.findByRole("heading", { name: `安装包查询结果 · ${favorite.productId}` });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("compares numeric versions and preserves an update until explicit acknowledgement", async () => {
  const updated = { ...favorite, latest: "1.10.0.0" };
  expect(hasStoreUpdate(updated)).toBe(true);
  expect(hasStoreUpdate({ ...favorite, latest: "1.8.0.0" })).toBe(false);
  api.check.mockResolvedValue([updated]);
  api.ack.mockResolvedValue([{ ...updated, baseline: updated.latest }]);
  mountStoreMode();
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
  mountStoreMode();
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
  mountStoreMode();
  const row = await screen.findByRole("article", { name: "ChatGPT x64" });
  const url = "https://www.microsoft.com/store/productId/9PLM9XGG6VKS";
  fireEvent.change(screen.getByLabelText("商店链接或 Product ID"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "收藏软件" }));
  await screen.findByText(/已收藏/);
  expect(api.add).toHaveBeenCalledWith(url, "x64");
  fireEvent.click(within(row).getByRole("button", { name: "获取下载链接" }));
  await screen.findByRole("heading", { name: "ChatGPT · 9PLM9XGG6VKS" });
  expect(api.query).toHaveBeenCalledWith(favorite.productId, "x64", "official");
});

it("asks for confirmation before removing a favorite and keeps it when declined", async () => {
  api.confirm.mockResolvedValue(false);
  mountStoreMode();
  const row = await screen.findByRole("article", { name: "ChatGPT x64" });
  fireEvent.click(within(row).getByRole("button", { name: "取消收藏" }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledOnce());
  expect(api.confirm).toHaveBeenCalledWith(
    "取消收藏",
    "会从收藏中移除，无法撤销；重新收藏时按当时的最新版本重新记录已确认版本。",
    { confirmText: "取消收藏", cancelText: "保留" },
  );
  expect(api.remove).not.toHaveBeenCalled();
  expect(screen.getByRole("article", { name: "ChatGPT x64" })).toBeInTheDocument();
  expect(within(row).getByRole("button", { name: "取消收藏" })).toBeEnabled();
});

it("removes a favorite only after the confirmation is accepted", async () => {
  api.remove.mockResolvedValue([]);
  mountStoreMode();
  const row = await screen.findByRole("article", { name: "ChatGPT x64" });
  fireEvent.click(within(row).getByRole("button", { name: "取消收藏" }));
  await waitFor(() => expect(api.remove).toHaveBeenCalledWith(favorite));
  expect((await screen.findAllByText(STATE_COPY.empty.title)).length).toBeGreaterThan(0);
  expect(api.confirm).toHaveBeenCalledOnce();
});

it("announces the visible favorite count as the filter changes", async () => {
  mountStoreMode();
  await screen.findByRole("article", { name: "ChatGPT x64" });

  const filter = screen.getByRole("textbox", { name: "筛选收藏" });
  fireEvent.change(filter, { target: { value: "chat" } });
  expect(screen.getByRole("status")).toHaveTextContent("当前筛选显示 1 / 1 项");

  fireEvent.change(filter, { target: { value: "not-found" } });
  expect(screen.getByRole("status")).toHaveTextContent("当前筛选显示 0 / 1 项");
  expect(screen.getAllByText(STATE_COPY["no-results"].title).length).toBeGreaterThan(0);
});
