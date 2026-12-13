import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ImageGenPage from "@/pages/ImageGenPage";
import { encodeFileAsBase64 } from "@/lib/tauri-commands";
import { getVisualValue } from "@/lib/visual/workspace";
import { STATE_COPY } from "@/lib/state-copy";

const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  list: vi.fn(),
  cancel: vi.fn(),
  read: vi.fn(),
  planDelete: vi.fn(),
  deleteHistory: vi.fn(),
  tasks: [] as import("@/lib/image-gen-queue").QueuedImageTask[],
  query: {
    data: { services: [{ id: "service", model: "gpt-image-2" }], active: "service" } as unknown,
    isLoading: false,
    error: null as Error | null,
  },
  refetch: vi.fn(),
  desktopRuntime: true,
}));
vi.mock("@/lib/tools", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isTauriRuntime: () => mocks.desktopRuntime,
}));
vi.mock("@/hooks/useQueries", () => ({ useImageGenServicesQuery: () => ({ ...mocks.query, refetch: mocks.refetch }) }));
vi.mock("@/lib/image-gen-queue", async (original) => ({
  ...(await original<object>()),
  enqueueImageGenTask: mocks.enqueue,
  listImageGenTasks: mocks.list,
  cancelImageGenTask: mocks.cancel,
  readImageGenTaskResults: mocks.read,
  planImageGenDeletion: mocks.planDelete,
  deleteImageGenHistory: mocks.deleteHistory,
  listImageGenFavorites: vi.fn().mockResolvedValue([]),
  readImageGenThumbnail: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
}));
vi.mock("@/hooks/useNativeWatch", () => ({
  useNativeWatch: () => ({ ready: false, visible: true, error: "" }),
}));
vi.mock("@/lib/tauri-commands", () => ({
  stageVisualImage: vi.fn().mockResolvedValue("staged-mask.png"),
  syncFileReadAllowlist: vi.fn().mockResolvedValue(undefined),
  encodeFileAsBase64: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
}));
vi.mock("@/lib/system-notification", () => ({ showSystemNotification: vi.fn() }));
vi.mock("@/lib/desktop-tasks", () => ({ setDesktopTask: vi.fn() }));
vi.mock("@/components/image-gen/ImageGenPreview", () => ({
  ImageGenPreview: ({
    results,
    onDelete,
    selectedIndex,
    onSelectedIndexChange,
    deleteDisabled,
  }: {
    results: unknown[];
    onDelete?: () => void;
    selectedIndex: number;
    onSelectedIndexChange: (index: number) => void;
    deleteDisabled?: boolean;
  }) => (
    <div>
      <span>结果预览：{results.length} 张</span>
      <span>当前图片：{selectedIndex + 1}</span>
      {onDelete && (
        <button disabled={deleteDisabled} onClick={onDelete}>
          删除当前图片
        </button>
      )}
      {selectedIndex < results.length - 1 && (
        <button onClick={() => onSelectedIndexChange(selectedIndex + 1)}>下一张图片</button>
      )}
    </div>
  ),
}));
vi.mock("@/components/image-gen/ImageGenSidebar", () => ({
  ImageGenSidebar: ({
    serviceId,
    model,
    onModelChange,
    onImagePathsChange,
  }: {
    serviceId: string;
    model: string;
    onModelChange: (value: string) => void;
    onImagePathsChange: (paths: string[]) => void;
  }) => (
    <>
      <span data-testid="selected-service">{serviceId}</span>
      <input aria-label="模型" value={model} onChange={(event) => onModelChange(event.target.value)} />
      <button onClick={() => onImagePathsChange(["original.png"])}>选择原图</button>
      <button onClick={() => onImagePathsChange(["other.png"])}>更换原图</button>
    </>
  ),
}));
vi.mock("@/components/image-gen/ImageGenPromptBar", () => ({
  ImageGenPromptBar: ({
    onChange,
    onSubmit,
    disabled,
    busy,
  }: {
    onChange: (value: string) => void;
    onSubmit: () => void;
    disabled: boolean;
    busy: boolean;
  }) => (
    <>
      <button onClick={() => onChange("edit this")}>填写提示词</button>
      <button disabled={disabled || busy} onClick={onSubmit}>
        提交
      </button>
    </>
  ),
}));
vi.mock("@/components/image-gen/ImageGenMaskEditor", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    ImageGenMaskEditor: forwardRef(function Editor(
      { strokes, onStrokesChange }: { strokes: unknown[]; onStrokesChange: (strokes: unknown[]) => void },
      ref,
    ) {
      useImperativeHandle(ref, () => ({ exportMaskBase64: async () => (strokes.length ? "saved-mask" : null) }));
      return (
        <>
          <span>笔画数：{strokes.length}</span>
          <button
            onClick={() => onStrokesChange([{ id: "stroke", tool: "brush", points: [0, 0, 1, 1], strokeWidth: 2 }])}
          >
            绘制蒙版
          </button>
        </>
      );
    }),
  };
});
beforeEach(() => {
  vi.clearAllMocks();
  // The page distinguishes a missing Tauri bridge from a failed query; these tests model the desktop app.
  mocks.desktopRuntime = true;
  mocks.tasks = [];
  mocks.list.mockImplementation(async () => [...mocks.tasks]);
  mocks.read.mockResolvedValue([{ b64: "AAAA", output_format: "png" }]);
  mocks.enqueue.mockImplementation(async (id, request, retryOf) => {
    const task = {
      id,
      request,
      retry_of: retryOf,
      state: "queued" as const,
      created_at: 1,
      started_at: null,
      finished_at: null,
      error: null,
      results: [],
    };
    mocks.tasks.unshift(task);
    return task;
  });
  mocks.cancel.mockImplementation(async (id) => {
    mocks.tasks = mocks.tasks.map((task) => (task.id === id ? { ...task, state: "cancelled" } : task));
  });
  mocks.query = {
    data: { services: [{ id: "service", model: "gpt-image-2" }], active: "service" },
    isLoading: false,
    error: null,
  };
});
afterEach(cleanup);

it("snapshots painted masks for every queued edit and preserves the editable draft", async () => {
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("tab", { name: "修改" }));
  await userEvent.click(screen.getByRole("button", { name: "选择原图" }));
  await userEvent.click(await screen.findByRole("button", { name: "绘制蒙版" }));
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(1));
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(2));
  for (const [, payload] of mocks.enqueue.mock.calls) {
    expect(payload).toMatchObject({
      mode: "edit",
      request: { image_paths: ["original.png"], mask_base64: "saved-mask" },
    });
  }

  expect(screen.getByText("笔画数：1")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "更换原图" }));
  expect(await screen.findByText("笔画数：0")).toBeVisible();
});

it("shows a recoverable query failure instead of claiming no services exist", async () => {
  mocks.query.data = undefined;
  mocks.query.error = new Error("configuration unavailable");
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  expect(screen.getByText("加载生图服务失败")).toBeInTheDocument();
  expect(screen.queryByText(STATE_COPY.unconfigured.title)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
});

it("points to the desktop app when the browser has no Tauri bridge", async () => {
  mocks.desktopRuntime = false;
  mocks.query.data = undefined;
  mocks.query.error = new Error("Cannot read properties of undefined (reading 'invoke')");
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  expect(screen.getByText("此环境无法加载生图服务")).toBeInTheDocument();
  expect(screen.getByText(/请从桌面端打开/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "重试" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
});

it("reloads backend history across navigation and permits another submission while a request runs", async () => {
  mocks.tasks = [
    {
      id: "running-1",
      request: {
        mode: "generate",
        request: { service_id: "service", prompt: "old prompt", quality: "auto", aspect_ratio: "auto", count: 1 },
      },
      state: "running",
      created_at: 1,
      started_at: 1,
      finished_at: null,
      error: null,
      results: [],
      retry_of: null,
    },
  ];
  const first = render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  expect(await screen.findByText(/请求已提交/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  expect(screen.getByRole("button", { name: "提交" })).toBeEnabled();
  first.unmount();
  mocks.tasks[0] = {
    ...mocks.tasks[0],
    state: "succeeded",
    finished_at: 1000,
    results: [{ path: "mock.png", output_format: "png", revised_prompt: null }],
  };
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "查看结果" }));
  expect(await screen.findByText("结果预览：1 张")).toBeInTheDocument();
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("recovers a removed service and clears selection when the configured list becomes empty", async () => {
  const view = render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByTestId("selected-service")).toHaveTextContent("service"));
  mocks.query.data = { services: [{ id: "new-service" }], active: "new-service" };
  view.rerender(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByTestId("selected-service")).toHaveTextContent("new-service"));
  mocks.query.data = { services: [], active: "" };
  view.rerender(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByTestId("selected-service")).toHaveTextContent(""));
  expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("requires explicit retry confirmation and retains the source task identity", async () => {
  mocks.tasks = [
    {
      id: "failed-1",
      request: {
        mode: "generate",
        request: { service_id: "service", prompt: "failed prompt", quality: "auto", aspect_ratio: "auto", count: 1 },
      },
      state: "failed",
      created_at: 1,
      started_at: 1,
      finished_at: 100,
      error: "mock failure",
      results: [],
      retry_of: null,
    },
  ];
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  expect(await screen.findByText("mock failure")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.enqueue).not.toHaveBeenCalled();
  expect(screen.getByText(/重试会重新向服务提交/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "确认重新提交" }));
  await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledWith(expect.any(String), expect.any(Object), "failed-1"));
});
it("preserves invocation ID after ambiguous enqueue failure", async () => {
  mocks.enqueue.mockRejectedValueOnce(new Error("IPC disconnected"));
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "提交" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(2));
  expect(mocks.enqueue.mock.calls[0][0]).toBe(mocks.enqueue.mock.calls[1][0]);
});
it("cancels only a queued task through the queue API", async () => {
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await userEvent.click(await screen.findByRole("button", { name: "取消排队" }));
  expect(mocks.cancel).toHaveBeenCalledOnce();
  expect(await screen.findByText(/已取消/)).toBeInTheDocument();
});

it("polls only while tasks are pending and stops again when they finish", async () => {
  const interval = vi.spyOn(globalThis, "setInterval");
  const clear = vi.spyOn(globalThis, "clearInterval");
  try {
    render(
      <MemoryRouter>
        <ImageGenPage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
    expect(interval.mock.calls.filter(([, delay]) => delay === 2000)).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    await waitFor(() => expect(interval.mock.calls.filter(([, delay]) => delay === 2000)).toHaveLength(1));
    const timerIndex = interval.mock.calls.findIndex(([, delay]) => delay === 2000);
    const timer = interval.mock.results[timerIndex].value;
    await userEvent.click(await screen.findByRole("button", { name: "取消排队" }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith(timer));
  } finally {
    interval.mockRestore();
    clear.mockRestore();
  }
});

function completedTask() {
  return {
    id: "history-0001",
    request: {
      mode: "generate" as const,
      request: { service_id: "service", prompt: "saved prompt", quality: "auto", aspect_ratio: "auto", count: 2 },
    },
    state: "succeeded" as const,
    created_at: 1,
    started_at: 1,
    finished_at: 2,
    error: null,
    retry_of: null,
    results: [0, 1].map((index) => ({
      path: `D:/history/history-0001/${index}.png`,
      output_format: "png",
      revised_prompt: null,
    })),
  };
}
function setupDeletion() {
  mocks.tasks = [completedTask()];
  mocks.read.mockImplementation(async (id) =>
    mocks.tasks.find((task) => task.id === id)?.results.map(() => ({ b64: "AAAA", output_format: "png" })),
  );
  mocks.planDelete.mockImplementation(async (id, resultPath) => {
    const task = mocks.tasks.find((item) => item.id === id)!;
    return {
      id,
      result_path: resultPath,
      remove_history: !resultPath || task.results.length === 1,
      image_count: resultPath ? 1 : task.results.length,
      files: [{ path: resultPath ?? "D:/history/history-0001.json", bytes: 12 }],
      revision: "revision",
    };
  });
  mocks.deleteHistory.mockImplementation(async (plan) => {
    const task = plan.remove_history
      ? null
      : { ...mocks.tasks[0], results: mocks.tasks[0].results.filter((result) => result.path !== plan.result_path) };
    mocks.tasks = task ? [task] : [];
    return { task, warning: null };
  });
  return render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
}

it("previews deletion, supports cancel, and removes history with the last image", async () => {
  setupDeletion();
  await userEvent.click(await screen.findByRole("button", { name: "查看结果" }));
  expect(await screen.findByText("结果预览：2 张")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "下一张图片" }));
  await userEvent.click(screen.getByRole("button", { name: "删除当前图片" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("其余图片与历史保留");
  expect(mocks.planDelete).toHaveBeenLastCalledWith("history-0001", "D:/history/history-0001/1.png");
  expect(mocks.deleteHistory).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.getByText("结果预览：2 张")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "删除当前图片" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));
  expect(await screen.findByText("结果预览：1 张")).toBeInTheDocument();
  expect(within(screen.getByRole("dialog", { name: "图片预览" })).getByText("当前图片：1")).toBeInTheDocument();
  expect(mocks.tasks[0].results).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "删除当前图片" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("这是最后一张图片");
  await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
  expect((await screen.findAllByText(STATE_COPY.empty.title)).length).toBeGreaterThan(0);
  expect(screen.getByText("结果预览：0 张")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "删除当前图片" })).not.toBeInTheDocument();
});

it("whole-history deletion clears the active preview and survives remount", async () => {
  const view = setupDeletion();
  await userEvent.click(await screen.findByRole("button", { name: "查看结果" }));
  await screen.findByText("结果预览：2 张");
  await userEvent.click(screen.getByRole("button", { name: "关闭" }));
  await userEvent.click(screen.getByRole("button", { name: "删除历史" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("2 张结果图片");
  await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
  expect((await screen.findAllByText(STATE_COPY.empty.title)).length).toBeGreaterThan(0);
  view.unmount();
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  expect((await screen.findAllByText(STATE_COPY.empty.title)).length).toBeGreaterThan(0);
  expect(screen.getByText("结果预览：0 张")).toBeInTheDocument();
});

it("failed deletion preserves both history and the loaded preview", async () => {
  setupDeletion();
  mocks.deleteHistory.mockRejectedValueOnce(new Error("file locked"));
  await userEvent.click(await screen.findByRole("button", { name: "查看结果" }));
  await screen.findByText("结果预览：2 张");
  await userEvent.click(screen.getByRole("button", { name: "删除当前图片" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(screen.getByText("结果预览：2 张")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "进入修改模式" })).toBeEnabled();
});

it("a late deletion response does not clear a different history opened after navigation", async () => {
  const oldView = setupDeletion();
  const other = {
    ...completedTask(),
    id: "history-0002",
    results: [{ path: "D:/history/history-0002/0.png", output_format: "png", revised_prompt: null }],
  };
  mocks.tasks.push(other);
  let finishDeletion!: () => void;
  mocks.deleteHistory.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishDeletion = () => {
          mocks.tasks = mocks.tasks.filter((task) => task.id !== "history-0001");
          resolve({ task: null, warning: null });
        };
      }),
  );
  await userEvent.click(screen.getByRole("button", { name: "刷新历史" }));
  await waitFor(() => expect(screen.getAllByRole("button", { name: "查看结果" })).toHaveLength(2));
  await userEvent.click(screen.getAllByRole("button", { name: "查看结果" })[0]);
  await screen.findByText("结果预览：2 张");
  await userEvent.click(screen.getByRole("button", { name: "删除当前图片" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(mocks.deleteHistory).toHaveBeenCalledOnce());
  oldView.unmount();
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getAllByRole("button", { name: "查看结果" })).toHaveLength(2));
  await userEvent.click(screen.getAllByRole("button", { name: "查看结果" })[1]);
  await screen.findByText("结果预览：1 张");
  await act(async () => finishDeletion());
  expect(screen.getByText("结果预览：1 张")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "进入修改模式" }));
  await waitFor(() =>
    expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual(["D:/history/history-0002/0.png"]),
  );
});

it("deleting reused history clears owned input references with Windows canonical paths", async () => {
  setupDeletion();
  const snapshot = "D:/history/history-0001/input-0.png";
  mocks.tasks[0].request.request = { ...mocks.tasks[0].request.request, reference_image_paths: [snapshot] };
  mocks.planDelete.mockResolvedValue({
    id: "history-0001",
    result_path: null,
    remove_history: true,
    image_count: 2,
    files: [{ path: String.raw`\\?\D:\history\history-0001\input-0.png`, bytes: 12 }],
    revision: "revision",
  });
  await userEvent.click(await screen.findByRole("button", { name: "复用参数" }));
  await waitFor(() => expect(getVisualValue("image-gen", "referenceImagePaths", [])).toEqual([snapshot]));
  await userEvent.click(screen.getByRole("button", { name: "删除历史" }));
  await userEvent.click(await screen.findByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(getVisualValue("image-gen", "referenceImagePaths", [])).toEqual([]));
});

it("supports the delete confirmation while history is open in the right drawer", async () => {
  setupDeletion();
  await screen.findByRole("button", { name: "删除历史" });
  await userEvent.click(screen.getByRole("button", { name: /队列与历史/ }));
  const drawer = await screen.findByRole("dialog", { name: "生图历史" });
  await userEvent.click(within(drawer).getByRole("button", { name: "删除历史" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("删除这条历史");
  await userEvent.click(screen.getByRole("button", { name: "确认删除" }));
  await waitFor(() => expect(within(drawer).getAllByText(STATE_COPY.empty.title).length).toBeGreaterThan(0));
});

it("previews Gallery images in a dialog and edits the selected result only on request", async () => {
  setupDeletion();
  await screen.findByRole("button", { name: "查看结果" });
  await userEvent.click(screen.getByRole("button", { name: "图库" }));
  expect(await screen.findByRole("region", { name: "图片 Gallery" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "查看结果图片 2" }));
  expect(await screen.findByText("结果预览：2 张")).toBeInTheDocument();
  expect(screen.getByText("当前图片：2")).toBeInTheDocument();
  expect(getVisualValue("image-gen", "view", "workspace")).toBe("gallery");
  expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: "进入修改模式" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "工作台" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("tab", { name: "修改" })).toHaveAttribute("aria-selected", "true");
  expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual(["D:/history/history-0001/1.png"]);
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("history preview preserves the draft until editing and clears the old mask", async () => {
  setupDeletion();
  await userEvent.click(screen.getByRole("tab", { name: "修改" }));
  await userEvent.click(screen.getByRole("button", { name: "选择原图" }));
  await userEvent.click(await screen.findByRole("button", { name: "绘制蒙版" }));
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  await userEvent.click(screen.getByRole("button", { name: "查看结果" }));
  await screen.findByRole("dialog", { name: "图片预览" });
  expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual(["original.png"]);
  expect(getVisualValue("image-gen", "maskStrokes", [])).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(screen.getByText("笔画数：1")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "查看结果" }));
  await userEvent.click(await screen.findByRole("button", { name: "下一张图片" }));
  await userEvent.click(screen.getByRole("button", { name: "进入修改模式" }));
  await waitFor(() =>
    expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual(["D:/history/history-0001/1.png"]),
  );
  expect(getVisualValue("image-gen", "maskStrokes", [])).toEqual([]);
  expect(getVisualValue("image-gen", "maskPath", null)).toBeNull();
  expect(getVisualValue("image-gen", "prompt", "")).toBe("edit this");
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("opens a preview above the history drawer and returns to the drawer on close", async () => {
  setupDeletion();
  await screen.findByRole("button", { name: "查看结果" });
  await userEvent.click(screen.getByRole("button", { name: /队列与历史/ }));
  const drawer = screen.getByRole("dialog", { name: "生图历史" });
  await userEvent.click(within(drawer).getByRole("button", { name: "查看结果" }));
  const preview = await screen.findByRole("dialog", { name: "图片预览" });
  await userEvent.click(within(preview).getByRole("button", { name: "关闭" }));
  expect(screen.getByRole("dialog", { name: "生图历史" })).toBeVisible();
});

it("keeps the preview and draft when its source file cannot be read for editing", async () => {
  setupDeletion();
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  await userEvent.click(await screen.findByRole("button", { name: "查看结果" }));
  await screen.findByRole("dialog", { name: "图片预览" });
  vi.mocked(encodeFileAsBase64).mockRejectedValueOnce(new Error("file missing"));
  await userEvent.click(screen.getByRole("button", { name: "进入修改模式" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "进入修改模式" })).toBeEnabled());
  expect(screen.getByRole("dialog", { name: "图片预览" })).toBeVisible();
  expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual([]);
  expect(getVisualValue("image-gen", "mode", "generate")).toBe("generate");
  expect(getVisualValue("image-gen", "prompt", "")).toBe("edit this");
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("shows saved reference images even without results and can edit a selected reference", async () => {
  mocks.tasks = [
    {
      ...completedTask(),
      state: "failed",
      results: [],
      request: {
        mode: "generate",
        request: {
          ...completedTask().request.request,
          reference_image_paths: ["saved-reference-1.png", "saved-reference-2.webp"],
        },
      },
    },
  ];
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "查看提示词与参数" }));
  expect(await screen.findByRole("dialog", { name: "图片提示词" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "参考图 2" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "进入修改模式" })).toBeEnabled());
  expect(encodeFileAsBase64).toHaveBeenLastCalledWith("saved-reference-2.webp", true);
  await userEvent.click(screen.getByRole("button", { name: "进入修改模式" }));
  await waitFor(() => expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual(["saved-reference-2.webp"]));
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("opens an edit task's saved mask directly and lets users switch to its originals", async () => {
  mocks.tasks = [
    {
      ...completedTask(),
      request: {
        mode: "edit",
        request: {
          ...completedTask().request.request,
          image_paths: ["snapshot-original.png"],
          mask_path: "snapshot-mask.png",
        },
      },
    },
  ];
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "查看提示词与参数" });
  await userEvent.click(screen.getByRole("button", { name: /队列与历史/ }));
  await userEvent.click(screen.getByRole("button", { name: "查看提示词与参数" }));
  expect(await screen.findByRole("button", { name: "原图 1" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "蒙版" }));
  expect(await screen.findByRole("dialog", { name: "图片提示词" })).toBeVisible();
  expect(await screen.findByRole("img", { name: "蒙版" })).toBeVisible();
  expect(encodeFileAsBase64).toHaveBeenLastCalledWith("snapshot-mask.png", true);
  expect(screen.queryByRole("button", { name: "进入修改模式" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "原图 1" }));
  expect(await screen.findByRole("img", { name: "原图 1" })).toBeVisible();
  expect(encodeFileAsBase64).toHaveBeenLastCalledWith("snapshot-original.png", true);
  await userEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual([]);
});

it("reports an unreadable history attachment and supports retry", async () => {
  mocks.tasks = [
    {
      ...completedTask(),
      request: {
        mode: "generate",
        request: { ...completedTask().request.request, reference_image_paths: ["saved-reference.png"] },
      },
    },
  ];
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  vi.mocked(encodeFileAsBase64).mockRejectedValueOnce(new Error("missing file"));
  await userEvent.click(await screen.findByRole("button", { name: "查看提示词与参数" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("无法读取历史附件");
  expect(screen.getByRole("button", { name: "进入修改模式" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "重试读取" }));
  expect(await screen.findByRole("img", { name: "参考图 1" })).toBeVisible();
});

it("Gallery shares the prompt and input dialog and edits the saved source", async () => {
  mocks.tasks = [
    {
      ...completedTask(),
      request: {
        mode: "edit",
        request: {
          ...completedTask().request.request,
          image_paths: ["gallery-source.png"],
          mask_path: "gallery-mask.png",
        },
      },
    },
  ];
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  await screen.findByRole("button", { name: "查看提示词与参数" });
  await userEvent.click(screen.getByRole("button", { name: "图库" }));
  const gallery = screen.getByRole("region", { name: "图片 Gallery" });
  await userEvent.click(within(gallery).getAllByRole("button", { name: "查看提示词与参数" })[0]);
  expect(await screen.findByRole("textbox", { name: "完整提示词" })).toHaveValue("saved prompt");
  expect(await screen.findByRole("img", { name: "原图 1" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "蒙版" }));
  expect(await screen.findByRole("img", { name: "蒙版" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "原图 1" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "进入修改模式" })).toBeEnabled());
  await userEvent.click(screen.getByRole("button", { name: "进入修改模式" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "图片提示词" })).not.toBeInTheDocument());
  expect(getVisualValue("image-gen", "editImagePaths", [])).toEqual(["gallery-source.png"]);
  expect(getVisualValue("image-gen", "view", "gallery")).toBe("workspace");
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

it("persists the model override and snapshots it into new tasks", async () => {
  const view = render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  const model = screen.getByRole("textbox", { name: "模型" });
  await userEvent.clear(model);
  await userEvent.type(model, "gpt-image-2.5");
  await userEvent.click(screen.getByRole("button", { name: "填写提示词" }));
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(mocks.enqueue).toHaveBeenCalled());
  expect(mocks.enqueue.mock.calls.at(-1)?.[1].request.model).toBe("gpt-image-2.5");
  view.unmount();
  render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole("textbox", { name: "模型" })).toHaveValue("gpt-image-2.5");
});
