import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import ModelResourcesPage from "@/pages/ModelResourcesPage";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { ModelInventory, modelAssetKey } from "@/components/model-inventory";
import { SIDEBAR_NAV_GROUPS } from "@/lib/nav-groups";
import { TOOL_ICONS } from "@/lib/tool-icons";
import { STATE_COPY } from "@/lib/state-copy";
import type { ModelProgress, ModelRecord } from "@/lib/model-resources";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/model-resources", async (original) => ({ ...(await original<object>()), modelResources: api }));
vi.mock("@/lib/tauri-commands", () => ({
  listTokenizers: async () => [{ model: "team/tokenizer", bytes: 100, repository: { revision: "rev" } }],
}));
vi.mock("@/lib/nlp-embedding-models", () => ({
  refreshEmbeddingCache: async () => [
    {
      model: "team/embedding",
      revision: "rev",
      bytes: 1024,
      files: ["model.onnx"],
      directory: "D:/cache",
      ready: true,
    },
  ],
}));
afterEach(cleanup);
beforeEach(() => {
  api.mockReset();
});

it("selects all files, retains each file's progress and disables selection during a batch", async () => {
  let notify!: (event: ModelProgress) => void;
  let finish!: (record: Partial<ModelRecord>) => void;
  api.mockImplementation(async (request, progress) => {
    if (request.action === "hf-list")
      return {
        sha: "a".repeat(40),
        siblings: [
          { rfilename: "a.bin", size: 100 },
          { rfilename: "b.bin", size: 200 },
        ],
      };
    if (request.action === "hf-download") {
      notify = progress;
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return [];
  });
  const router = createMemoryRouter([{ path: "/", element: <ModelResourcesPage /> }], { initialEntries: ["/"] });
  render(
    <ConfirmProvider>
      <RouterProvider router={router} />
    </ConfirmProvider>,
  );
  fireEvent.change(formControl(screen.getByLabelText("模型仓库")), { target: { value: "team/model" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  const all = await screen.findByRole("checkbox", { name: "全选仓库文件" });
  fireEvent.click(all);
  expect(screen.getByRole("checkbox", { name: /a.bin/ })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: /b.bin/ })).toBeChecked();
  fireEvent.click(all);
  expect(screen.getByRole("checkbox", { name: /a.bin/ })).not.toBeChecked();
  fireEvent.click(all);
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  expect(all).toBeDisabled();
  await act(async () => notify({ status: "downloading", completed: 50, total: 100 }));
  expect(screen.getByRole("progressbar", { name: "a.bin 下载进度" })).toHaveAttribute("value", "0.5");
  expect(screen.getByRole("progressbar", { name: "b.bin 下载进度" })).toHaveAttribute("value", "0");
  await act(async () => finish({ size: 100 }));
  await act(async () => notify({ status: "downloading", completed: 50, total: 200 }));
  expect(screen.getByRole("progressbar", { name: "a.bin 下载进度" })).toHaveAttribute("value", "1");
  expect(screen.getByRole("progressbar", { name: "b.bin 下载进度" })).toHaveAttribute("value", "0.25");
  await act(async () => finish({ size: 200 }));
});

it("groups model files, includes experiment caches, persists multiple type tags and filters by them", async () => {
  let tags: Record<string, string[]> = {};
  api.mockImplementation(async (request) => {
    if (request.action === "asset-tag-save") tags = { ...tags, [request.key]: request.tags };
    return tags;
  });
  const record: ModelRecord = {
    id: "a",
    repository: "team/model",
    revision: "sha",
    file: "a.bin",
    size: 10,
    path: "D:/models/a.bin",
    status: "sha256-verified",
  };
  const props = {
    records: [record, { ...record, id: "b", file: "b.bin" }],
    busy: false,
    onRefresh: vi.fn(),
    onResume: vi.fn(),
  };
  const view = render(<ModelInventory {...props} />);
  await screen.findByRole("heading", { name: "team/embedding" });
  expect(screen.getByRole("heading", { name: "team/tokenizer" })).toBeInTheDocument();
  expect(screen.getAllByRole("heading", { name: "team/model" })).toHaveLength(1);
  const labels = within(screen.getByRole("group", { name: "team/model 模型类型标签" }));
  fireEvent.click(labels.getByRole("button", { name: "LLM" }));
  await waitFor(() => expect(labels.getByRole("button", { name: "LLM" })).toHaveAttribute("aria-pressed", "true"));
  fireEvent.click(labels.getByRole("button", { name: "多模态" }));
  await waitFor(() => expect(tags[modelAssetKey(record)]).toEqual(["LLM", "多模态"]));
  view.unmount();
  render(<ModelInventory {...props} />);
  await waitFor(() =>
    expect(
      within(screen.getByRole("group", { name: "team/model 模型类型标签" })).getByRole("button", { name: "多模态" }),
    ).toHaveAttribute("aria-pressed", "true"),
  );
  fireEvent.change(formControl(screen.getByLabelText("按模型类型筛选")), { target: { value: "Tokenizer" } });
  expect(screen.queryByRole("heading", { name: "team/model" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "team/tokenizer" })).toBeInTheDocument();
});

it("searches grouped model inventory by repository, revision, and file without changing type filters", async () => {
  api.mockResolvedValue({});
  const first: ModelRecord = {
    id: "first",
    repository: "team/model-alpha",
    revision: "release-2026",
    file: "weights/model.onnx",
    size: 10,
    path: "D:/models/model-alpha/weights/model.onnx",
    status: "sha256-verified",
  };
  const second: ModelRecord = {
    ...first,
    id: "second",
    repository: "team/model-beta",
    revision: "main",
    file: "tokenizer.json",
    path: "D:/models/model-beta/tokenizer.json",
  };
  render(<ModelInventory records={[first, second]} busy={false} onRefresh={vi.fn()} onResume={vi.fn()} />);
  await screen.findByRole("heading", { name: "team/embedding" });
  const resultStatus = screen.getByRole("status", { name: "模型资源匹配数" });
  expect(resultStatus).toHaveAttribute("aria-live", "polite");
  expect(resultStatus).toHaveTextContent("显示 4 / 4 个模型版本");

  fireEvent.change(screen.getByRole("textbox", { name: "搜索模型资源" }), { target: { value: "weights/model" } });
  expect(screen.getByRole("heading", { name: "team/model-alpha" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "team/model-beta" })).not.toBeInTheDocument();
  expect(resultStatus).toHaveTextContent("显示 1 / 4 个模型版本");

  fireEvent.change(screen.getByRole("textbox", { name: "搜索模型资源" }), { target: { value: "release-2026" } });
  expect(screen.getByRole("heading", { name: "team/model-alpha" })).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索模型资源" }), { target: { value: "not-found" } });
  expect(resultStatus).toHaveTextContent("显示 0 / 4 个模型版本");
  expect(screen.getByText(STATE_COPY["no-results"].title)).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "搜索模型资源" }), { target: { value: "" } });
  expect(resultStatus).toHaveTextContent("显示 4 / 4 个模型版本");
});

it("assigns an explicit unique icon to each visible tool entry", () => {
  const icons = SIDEBAR_NAV_GROUPS.flatMap((group) => group.items.map((item) => TOOL_ICONS[item.id]));
  expect(icons.every(Boolean)).toBe(true);
  expect(new Set(icons).size).toBe(icons.length);
});
