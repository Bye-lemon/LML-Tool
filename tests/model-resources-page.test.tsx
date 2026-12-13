import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STATE_COPY } from "@/lib/state-copy";
import ModelResourcesPage from "@/pages/ModelResourcesPage";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";

const api = vi.hoisted(() => vi.fn());
const notifications = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: notifications }));
vi.mock("@/lib/model-resources", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  modelResources: api,
}));
vi.mock("@/lib/tauri-commands", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listTokenizers: async () => [],
}));
afterEach(cleanup);
beforeEach(() => {
  api.mockReset();
  notifications.success.mockReset();
  notifications.error.mockReset();
});
// useBlocker 只在 data router 下可用；生产入口是 createHashRouter。
function renderPage() {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <>
            <Link to="/elsewhere">离开模型页</Link>
            <ModelResourcesPage />
          </>
        ),
      },
      { path: "/elsewhere", element: <p>其他页面</p> },
    ],
    { initialEntries: ["/"] },
  );
  const view = render(
    <ConfirmProvider>
      <RouterProvider router={router} />
    </ConfirmProvider>,
  );
  return { router, unmount: view.unmount };
}

it("retains failed repository selections, clears with focus recovery, and invalidates stale actions", async () => {
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list")
      return { sha: "b".repeat(40), siblings: [{ rfilename: "tokenizer.json", size: 20 }] };
    if (request.action === "hf-download") throw new Error("传输中断");
    return [];
  });
  const user = userEvent.setup();
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  await user.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  await user.click(await screen.findByRole("checkbox", { name: /tokenizer.json/ }));
  await user.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  await screen.findByText(/传输中断/);
  expect(screen.getByRole("checkbox", { name: /tokenizer.json/ })).toBeChecked();
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "hf-download",
      repository: "team/model",
      revision: "b".repeat(40),
      file: "tokenizer.json",
    }),
    expect.any(Function),
  );
  await user.click(screen.getByRole("button", { name: "清除选择" }));
  expect(screen.queryByRole("toolbar", { name: "仓库文件批量操作" })).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: /全选/ })).toHaveFocus();
  await user.click(screen.getByRole("checkbox", { name: /tokenizer.json/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/other" } });
  expect(screen.queryByRole("toolbar", { name: "仓库文件批量操作" })).not.toBeInTheDocument();
});

it("defaults HF to main and switches ModelScope to master with the selected source", async () => {
  api.mockResolvedValue({ sha: "a".repeat(40), siblings: [] });
  renderPage();
  expect(formControl(screen.getByLabelText("仓库版本"))).toHaveValue("main");
  expect(formControl(screen.getByLabelText("Hugging Face 下载方式"))).toHaveValue("auto");
  fireEvent.change(formControl(screen.getByLabelText("模型下载源")), { target: { value: "modelscope" } });
  expect(formControl(screen.getByLabelText("仓库版本"))).toHaveValue("master");
  expect(screen.queryByLabelText("Hugging Face 下载方式")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      action: "hf-list",
      source: "modelscope",
      repository: "team/model",
      revision: "master",
    }),
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "读取仓库并固定版本" })).toBeEnabled());
  expect(screen.getByRole("region", { name: "仓库文件清单，可键盘滚动" })).not.toHaveAttribute("tabindex");
  fireEvent.change(formControl(screen.getByLabelText("模型下载源")), { target: { value: "hf-mirror" } });
  expect(formControl(screen.getByLabelText("仓库版本"))).toHaveValue("main");
});

it.each(["huggingface", "hf-mirror", "modelscope"])("keeps standard HTTP selection for %s", async (source) => {
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list")
      return { sha: "a".repeat(40), siblings: [{ rfilename: "config.json", size: 20 }] };
    if (request.action === "records") return [];
    return {};
  });
  renderPage();
  if (source === "huggingface")
    fireEvent.change(formControl(screen.getByLabelText("Hugging Face 下载方式")), { target: { value: "http" } });
  else fireEvent.change(formControl(screen.getByLabelText("模型下载源")), { target: { value: source } });
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /config.json/ }));
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      expect.objectContaining({ action: "hf-download", source, downloadEngine: "http" }),
      expect.any(Function),
    ),
  );
});

it("downloads Library without a local service and shows starting, progress, completion and location", async () => {
  const user = userEvent.setup();
  const digest = `sha256:${"a".repeat(64)}`;
  let finish: ((value: object) => void) | undefined;
  let notify: ((value: { status: string; completed: number; total: number; digest: string }) => void) | undefined;
  const download = new Promise<object>((resolve) => {
    finish = resolve;
  });
  api.mockImplementation(async (request, progress) => {
    if (request.action === "library-preview")
      return {
        model: "library/model:tag",
        digest,
        size: 20,
        blobs: 1,
        layers: [{ digest, size: 20, mediaType: "model" }],
      };
    if (request.action === "library-download") {
      notify = progress;
      return download;
    }
    return [];
  });
  renderPage();
  await user.click(screen.getByRole("tab", { name: "Ollama Library" }));
  fireEvent.change(formControl(screen.getByLabelText("Library 模型名称")), { target: { value: "model:tag" } });
  await user.click(screen.getByRole("button", { name: "读取 Library 模型" }));
  const button = await screen.findByRole("button", { name: "直接下载 / 恢复 Library 模型" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(screen.getByRole("status")).toHaveTextContent("开始从 Ollama Library 下载");
  await act(async () => {
    notify?.({ status: "downloading", completed: 10, total: 20, digest });
  });
  expect(screen.getByRole("progressbar")).toHaveAttribute("value", "0.5");
  await act(async () => {
    finish?.({ snapshotDirectory: "D:\\models\\snapshot" });
    await download;
  });
  expect(screen.getByRole("status")).toHaveTextContent("Library 下载完成");
  expect(screen.getByRole("status")).toHaveTextContent("D:\\models\\snapshot");
  expect(notifications.success).toHaveBeenCalledWith("Library 下载完成", "D:\\models\\snapshot");
  expect(api.mock.calls.filter(([request]) => request.action === "library-download")).toHaveLength(1);
  expect(api.mock.calls.some(([request]) => request.action.startsWith("ollama-"))).toBe(false);
});

it("shows a persistent error and a toast when a Library download fails", async () => {
  const user = userEvent.setup();
  api.mockImplementation(async (request) => {
    if (request.action === "library-preview")
      return { model: "library/model:tag", digest: `sha256:${"a".repeat(64)}`, size: 10, blobs: 1, layers: [] };
    if (request.action === "library-download") throw new Error("Library SHA-256 校验失败");
    return [];
  });
  renderPage();
  await user.click(screen.getByRole("tab", { name: "Ollama Library" }));
  fireEvent.change(formControl(screen.getByLabelText("Library 模型名称")), { target: { value: "model:tag" } });
  await user.click(screen.getByRole("button", { name: "读取 Library 模型" }));
  expect(screen.getByRole("region", { name: "Ollama 文件层，可键盘滚动" })).not.toHaveAttribute("tabindex");
  await user.click(await screen.findByRole("button", { name: "直接下载 / 恢复 Library 模型" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("SHA-256 校验失败");
  expect(notifications.error).toHaveBeenCalledWith("模型资源操作失败", "Library SHA-256 校验失败");
});

it("cancels the current job on unmount and does not start remaining files", async () => {
  const sha = "a".repeat(40);
  let finish: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list")
      return {
        sha,
        siblings: [
          { rfilename: "first.bin", size: 10 },
          { rfilename: "second.bin", size: 10 },
        ],
      };
    if (request.action === "hf-download") return pending;
    return [];
  });
  const page = renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.change(formControl(screen.getByLabelText("仓库版本")), { target: { value: "main" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /first.bin/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /second.bin/ }));
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      {
        action: "hf-download",
        source: "huggingface",
        repository: "team/model",
        revision: sha,
        file: "first.bin",
        downloadEngine: "auto",
      },
      expect.any(Function),
    ),
  );
  page.unmount();
  expect(api).toHaveBeenCalledWith({ action: "cancel", id: `team/model@${sha}/first.bin` });
  await act(async () => {
    finish?.();
    await pending;
  });
  expect(api.mock.calls.filter(([request]) => request.action === "hf-download")).toHaveLength(1);
  expect(api.mock.calls.some(([request]) => request.action === "records")).toBe(false);
});

it("pins the inspected SHA and downloads only selected files", async () => {
  const sha = "a".repeat(40);
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list")
      return {
        sha,
        siblings: [
          { rfilename: "config.json", size: 20 },
          { rfilename: "weights.bin", size: 200 },
        ],
      };
    if (request.action === "records") return [];
    return {};
  });
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.change(formControl(screen.getByLabelText("仓库版本")), { target: { value: "main" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /config.json/ }));
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      {
        action: "hf-download",
        source: "huggingface",
        repository: "team/model",
        revision: sha,
        file: "config.json",
        downloadEngine: "auto",
      },
      expect.any(Function),
    ),
  );
  expect(api.mock.calls.filter(([request]) => request.action === "hf-download")).toHaveLength(1);
});

it("exposes long repository files and Library layers as named keyboard-scroll lists", async () => {
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list")
      return { sha: "a".repeat(40), siblings: [{ rfilename: "config.json", size: 20 }] };
    if (request.action === "library-preview")
      return {
        model: "library/model:tag",
        digest: `sha256:${"b".repeat(64)}`,
        size: 20,
        blobs: 1,
        layers: [{ digest: `sha256:${"b".repeat(64)}`, size: 20, mediaType: "model" }],
      };
    return [];
  });
  renderPage();

  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  const filesRegion = await screen.findByRole("region", { name: "仓库文件清单，可键盘滚动" });
  expect(filesRegion).toHaveAttribute("tabindex", "0");
  expect(filesRegion).toHaveClass("focus-windows");
  expect(within(filesRegion).getByRole("checkbox", { name: /config.json/ })).toBeInTheDocument();

  await userEvent.setup().click(screen.getByRole("tab", { name: "Ollama Library" }));
  fireEvent.change(formControl(screen.getByLabelText("Library 模型名称")), { target: { value: "model:tag" } });
  fireEvent.click(screen.getByRole("button", { name: "读取 Library 模型" }));
  const layersRegion = await screen.findByRole("region", { name: "Ollama 文件层，可键盘滚动" });
  expect(layersRegion).toHaveAttribute("tabindex", "0");
  expect(layersRegion).toHaveClass("focus-windows");
  expect(within(layersRegion).getByRole("listitem")).toHaveTextContent(`sha256:${"b".repeat(64)}`);
});

it("keeps the acceleration fallback explanation visible after HTTP progress and completion", async () => {
  api.mockImplementation(async (request, progress) => {
    if (request.action === "hf-list")
      return { sha: "a".repeat(40), siblings: [{ rfilename: "weights.bin", size: 200 }] };
    if (request.action === "hf-download") {
      progress({ status: "http-fallback", message: "当前代理模式使用标准 HTTP 下载。" });
      progress({ status: "downloading", completed: 200, total: 200 });
      return { snapshotDirectory: "D:\\models\\snapshot", transferEngine: "http" };
    }
    return [];
  });
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /weights.bin/ }));
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("所选文件已下载并校验"));
  expect(screen.getByRole("status")).toHaveTextContent("当前代理模式使用标准 HTTP 下载。");
});

it("requires visible deletion preview and confirmation before mutation", async () => {
  const user = userEvent.setup();
  api.mockImplementation(async (request) => {
    if (request.action === "ollama-list") return { models: [{ name: "actual-model", digest: "digest-a", size: 2048 }] };
    if (request.action === "ollama-delete-plan")
      return {
        endpoint: "http://localhost:11434",
        model: "actual-model",
        digest: "digest-a",
        size: 2048,
        token: "one-time-token",
        effect: "删除该模型引用",
      };
    return true;
  });
  renderPage();
  await user.click(screen.getByRole("tab", { name: "本机模型" }));
  fireEvent.change(formControl(screen.getByLabelText("Ollama 服务地址")), {
    target: { value: "http://localhost:11434" },
  });
  await user.click(screen.getByRole("button", { name: "检测服务并读取模型" }));
  await user.click(await screen.findByRole("button", { name: "预览删除影响" }));
  await screen.findByRole("alertdialog");
  expect(api.mock.calls.some(([request]) => request.action === "ollama-delete")).toBe(false);
  await user.click(screen.getByRole("button", { name: "确认删除" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith({
      action: "ollama-delete",
      endpoint: "http://localhost:11434",
      model: "actual-model",
      confirmedToken: "one-time-token",
    }),
  );
});

it("reports cancelled downloads as status and keeps failure alerts for errors", async () => {
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list")
      return { sha: "a".repeat(40), siblings: [{ rfilename: "weights.bin", size: 200 }] };
    if (request.action === "hf-download") throw new Error("任务已取消；已下载内容保留");
    return [];
  });
  renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.change(formControl(screen.getByLabelText("仓库版本")), { target: { value: "main" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /weights.bin/ }));
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  expect(await screen.findByRole("status")).toHaveTextContent("任务已取消");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("reads model records once when the model list tab is first opened", async () => {
  const user = userEvent.setup();
  const record = {
    id: "record-1",
    repository: "team/model",
    revision: "main",
    file: "weights.bin",
    size: 10,
    path: "D:/models/weights.bin",
    status: "sha256-verified",
  };
  api.mockImplementation(async (request) => {
    if (request.action === "records") return [record];
    if (request.action === "asset-tags") return {};
    return [];
  });
  const recordsCalls = () => api.mock.calls.filter(([request]) => request.action === "records");
  renderPage();

  await user.click(screen.getByRole("tab", { name: "模型列表" }));
  expect(await screen.findByRole("heading", { name: "team/model" })).toBeInTheDocument();
  expect(recordsCalls()).toHaveLength(1);
  expect(screen.queryByText("本机还没有模型记录")).not.toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: "下载模型" }));
  await user.click(screen.getByRole("tab", { name: "模型列表" }));
  expect(recordsCalls()).toHaveLength(1);
});

it("explains the empty model list and offers a way back to downloads", async () => {
  const user = userEvent.setup();
  api.mockImplementation(async (request) => {
    if (request.action === "records") return [];
    if (request.action === "asset-tags") return {};
    return [];
  });
  renderPage();

  await user.click(screen.getByRole("tab", { name: "模型列表" }));
  expect(await screen.findByText("本机还没有模型记录")).toBeInTheDocument();
  expect(screen.queryByText(STATE_COPY["no-results"].title)).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "去下载模型" }));
  expect(screen.getByRole("tab", { name: "下载模型" })).toHaveAttribute("aria-selected", "true");
});

it("shows a retry path when model records cannot be read", async () => {
  const user = userEvent.setup();
  let fail = true;
  api.mockImplementation(async (request) => {
    if (request.action === "records") {
      if (fail) throw new Error("模型目录不可读");
      return [];
    }
    if (request.action === "asset-tags") return {};
    return [];
  });
  renderPage();

  await user.click(screen.getByRole("tab", { name: "模型列表" }));
  expect(await screen.findByText("无法读取本机模型记录")).toBeInTheDocument();
  expect(screen.getByText("模型目录不可读")).toBeInTheDocument();

  fail = false;
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByText("本机还没有模型记录")).toBeInTheDocument();
});

it("confirms before leaving an active download and keeps or cancels the job accordingly", async () => {
  const user = userEvent.setup();
  const sha = "a".repeat(40);
  api.mockImplementation(async (request) => {
    if (request.action === "hf-list") return { sha, siblings: [{ rfilename: "weights.bin", size: 10 }] };
    if (request.action === "hf-download") return new Promise(() => {});
    return [];
  });
  const { router } = renderPage();
  fireEvent.change(screen.getByRole("textbox", { name: "模型仓库" }), { target: { value: "team/model" } });
  fireEvent.click(screen.getByRole("button", { name: "读取仓库并固定版本" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /weights.bin/ }));
  fireEvent.click(screen.getByRole("button", { name: /下载 \/ 恢复所选文件/ }));
  await screen.findByRole("button", { name: "取消当前任务" });

  await user.click(screen.getByRole("link", { name: "离开模型页" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText("离开会取消当前下载")).toBeInTheDocument();
  expect(within(dialog).getByText(/已下载的分片会保留/)).toBeInTheDocument();

  await user.click(within(dialog).getByRole("button", { name: "留在本页" }));
  expect(router.state.location.pathname).toBe("/");
  expect(screen.getByRole("button", { name: "取消当前任务" })).toBeInTheDocument();
  expect(api.mock.calls.some(([request]) => request.action === "cancel")).toBe(false);

  await user.click(screen.getByRole("link", { name: "离开模型页" }));
  await user.click(await screen.findByRole("button", { name: "取消下载并离开" }));
  expect(await screen.findByText("其他页面")).toBeInTheDocument();
  await waitFor(() => expect(api).toHaveBeenCalledWith({ action: "cancel", id: `team/model@${sha}/weights.bin` }));
});

it("leaves without a confirmation when no download is running", async () => {
  api.mockResolvedValue([]);
  renderPage();
  await userEvent.setup().click(screen.getByRole("link", { name: "离开模型页" }));
  expect(await screen.findByText("其他页面")).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(api.mock.calls.some(([request]) => request.action === "cancel")).toBe(false);
});
