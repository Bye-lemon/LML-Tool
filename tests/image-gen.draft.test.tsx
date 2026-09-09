import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ImageGenPage from "@/pages/ImageGenPage";

const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  list: vi.fn(),
  cancel: vi.fn(),
  read: vi.fn(),
  tasks: [] as import("@/lib/image-gen-queue").QueuedImageTask[],
  edit: vi.fn(),
  generate: vi.fn(),
  query: {
    data: { services: [{ id: "service" }], active: "service" } as unknown,
    isLoading: false,
    error: null as Error | null,
  },
  refetch: vi.fn(),
}));
vi.mock("@/hooks/useQueries", () => ({ useImageGenServicesQuery: () => ({ ...mocks.query, refetch: mocks.refetch }) }));
vi.mock("@/hooks/useMutations", () => ({
  useEditGptImagesMutation: () => ({ mutateAsync: mocks.edit, isPending: false }),
  useGenerateGptImagesMutation: () => ({ mutateAsync: mocks.generate, isPending: false }),
}));
vi.mock("@/lib/image-gen-queue", async (original) => ({
  ...(await original<object>()),
  enqueueImageGenTask: mocks.enqueue,
  listImageGenTasks: mocks.list,
  cancelImageGenTask: mocks.cancel,
  readImageGenTaskResults: mocks.read,
}));
vi.mock("@/lib/tauri-commands", () => ({
  stageVisualImage: vi.fn().mockResolvedValue("staged-mask.png"),
  syncFileReadAllowlist: vi.fn().mockResolvedValue(undefined),
  encodeFileAsBase64: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
}));
vi.mock("@/lib/system-notification", () => ({ showSystemNotification: vi.fn() }));
vi.mock("@/lib/desktop-tasks", () => ({ setDesktopTask: vi.fn() }));
vi.mock("@/components/image-gen/ImageGenPreview", () => ({
  ImageGenPreview: ({ results }: { results: unknown[] }) => <div>结果预览：{results.length} 张</div>,
}));
vi.mock("@/components/image-gen/ImageGenSidebar", () => ({
  ImageGenSidebar: ({
    serviceId,
    onImagePathsChange,
  }: {
    serviceId: string;
    onImagePathsChange: (paths: string[]) => void;
  }) => (
    <>
      <span data-testid="selected-service">{serviceId}</span>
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
  mocks.query = { data: { services: [{ id: "service" }], active: "service" }, isLoading: false, error: null };
  mocks.edit.mockResolvedValue([{ b64: "AAAA", output_format: "png" }]);
  mocks.generate.mockResolvedValue([{ b64: "AAAA", output_format: "png" }]);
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
  expect(screen.queryByText("尚未配置服务")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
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
  expect(mocks.generate).not.toHaveBeenCalled();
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
