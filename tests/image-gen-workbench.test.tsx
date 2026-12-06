import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ImageGenPage from "@/pages/ImageGenPage";
import { newlyCompletedTasks } from "@/components/image-gen/imageGenResults";
import type { QueuedImageRequest, QueuedImageTask } from "@/lib/image-gen-queue";
import { getVisualValue } from "@/lib/visual/workspace";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  read: vi.fn(),
  enqueue: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  notify: vi.fn(),
  tasks: [] as import("@/lib/image-gen-queue").QueuedImageTask[],
  query: {
    data: { services: [{ id: "service", model: "gpt-image-2" }], active: "service" } as unknown,
    isLoading: false,
    error: null as Error | null,
  },
}));

vi.mock("@/hooks/useQueries", () => ({
  useImageGenServicesQuery: () => ({ ...mocks.query, refetch: vi.fn() }),
}));
vi.mock("@/lib/image-gen-queue", async (original) => ({
  ...(await original<object>()),
  listImageGenTasks: mocks.list,
  readImageGenTaskResults: mocks.read,
  enqueueImageGenTask: mocks.enqueue,
  listImageGenFavorites: vi.fn().mockResolvedValue([]),
  readImageGenThumbnail: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
}));
vi.mock("@/lib/tauri-commands", () => ({
  stageVisualImage: vi.fn().mockResolvedValue("staged-mask.png"),
  syncFileReadAllowlist: vi.fn().mockResolvedValue(undefined),
  encodeFileAsBase64: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
}));
vi.mock("@/lib/feedback", async (original) => ({
  ...(await original<object>()),
  notifyOperationError: mocks.error,
  notifyOperationSuccess: mocks.success,
}));
vi.mock("@/lib/system-notification", () => ({ showSystemNotification: mocks.notify }));
vi.mock("@/components/image-gen/ImageGenPreview", () => ({
  ImageGenPreview: ({
    results,
    selectedIndex,
    onSelectedIndexChange,
    onDelete,
    deleteDisabled,
  }: {
    results: unknown[];
    selectedIndex: number;
    onSelectedIndexChange: (index: number) => void;
    onDelete?: () => void;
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
  ImageGenSidebar: (props: {
    mode: string;
    serviceId: string;
    model: string;
    quality: string;
    aspectRatio: string;
    count: string;
    background: string;
    outputFormat: string;
    imagePaths: string[];
  }) => (
    <div>
      <span data-testid="param-mode">{props.mode}</span>
      <span data-testid="param-service">{props.serviceId}</span>
      <span data-testid="param-model">{props.model}</span>
      <span data-testid="param-quality">{props.quality}</span>
      <span data-testid="param-aspect">{props.aspectRatio}</span>
      <span data-testid="param-count">{props.count}</span>
      <span data-testid="param-background">{props.background}</span>
      <span data-testid="param-format">{props.outputFormat}</span>
      <span data-testid="param-images">{props.imagePaths.join("|")}</span>
    </div>
  ),
}));
vi.mock("@/components/image-gen/ImageGenPromptBar", () => ({
  ImageGenPromptBar: ({
    value,
    onChange,
    onSubmit,
  }: {
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
  }) => (
    <>
      <span data-testid="prompt-value">{value}</span>
      <button onClick={() => onChange("draft prompt")}>填写提示词</button>
      <button onClick={onSubmit}>提交</button>
    </>
  ),
}));
vi.mock("@/components/image-gen/ImageGenMaskEditor", () => ({
  ImageGenMaskEditor: () => null,
}));

afterEach(cleanup);

function makeTask({
  id,
  state = "succeeded",
  finishedAt = 2,
  resultCount = 1,
  request,
}: {
  id: string;
  state?: QueuedImageTask["state"];
  finishedAt?: number | null;
  resultCount?: number;
  request?: QueuedImageRequest;
}): QueuedImageTask {
  return {
    id,
    state,
    created_at: 1,
    started_at: 1,
    finished_at: finishedAt,
    error: null,
    retry_of: null,
    request: request ?? {
      mode: "generate",
      request: { service_id: "service", prompt: "saved prompt", quality: "high", aspect_ratio: "16:9", count: 2 },
    },
    results: Array.from({ length: resultCount }, (_, index) => ({
      path: `D:/history/${id}/${index}.png`,
      output_format: "png",
      revised_prompt: null,
    })),
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ImageGenPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks = [];
  mocks.list.mockImplementation(async () => [...mocks.tasks]);
  mocks.read.mockImplementation(async (id: string) => {
    const task = mocks.tasks.find((item) => item.id === id);
    return (task?.results ?? []).map((_, index) => ({ b64: `AAAA${index}`, output_format: "png" }));
  });
  mocks.enqueue.mockImplementation(async (id: string, request: QueuedImageRequest) => {
    const task = makeTask({ id, request });
    mocks.tasks.unshift(task);
    return task;
  });
  mocks.query = {
    data: { services: [{ id: "service", model: "gpt-image-2" }], active: "service" },
    isLoading: false,
    error: null,
  };
});

it("selects only tasks that just finished, oldest first", () => {
  const previous = new Map<string, QueuedImageTask["state"]>([
    ["running-1", "running"],
    ["queued-1", "queued"],
    ["done-1", "succeeded"],
  ]);
  const tasks = [
    makeTask({ id: "done-1", finishedAt: 10 }),
    makeTask({ id: "queued-1", finishedAt: 20 }),
    makeTask({ id: "running-1", finishedAt: 30 }),
    makeTask({ id: "fast-1", finishedAt: 5 }),
    makeTask({ id: "failed-1", state: "failed", resultCount: 0 }),
  ];
  const selected = newlyCompletedTasks(tasks, previous, new Set(["fast-1"]));
  expect(selected.map((task) => task.id)).toEqual(["fast-1", "queued-1", "running-1"]);
  expect(newlyCompletedTasks([makeTask({ id: "old-1" })], new Map(), new Set())).toEqual([]);
});

it("adopts the results of a task that just succeeded and exposes workbench actions", async () => {
  mocks.tasks = [makeTask({ id: "running-1", state: "running", finishedAt: null, resultCount: 0 })];
  renderPage();
  expect(await screen.findByRole("button", { name: "刷新历史" })).toBeInTheDocument();
  expect(screen.getByText("结果预览：0 张")).toBeInTheDocument();
  mocks.tasks = [makeTask({ id: "running-1", resultCount: 2 })];
  await userEvent.click(screen.getByRole("button", { name: "刷新历史" }));
  expect(await screen.findByText("结果预览：2 张")).toBeInTheDocument();
  expect(getVisualValue("image-gen", "resultTask", null)).toEqual({
    id: "running-1",
    paths: ["D:/history/running-1/0.png", "D:/history/running-1/1.png"],
  });
  expect(mocks.read).toHaveBeenCalledWith("running-1");
  expect(mocks.success).toHaveBeenCalledWith("生成完成", "2 张图片已显示在工作台。");
  expect(mocks.notify).toHaveBeenCalledWith("生图任务完成", "2 张图片已显示在工作台。");
  expect(screen.getByRole("button", { name: "删除当前图片" })).toBeEnabled();
});

it("adopts concurrent completions in finish order without losing either result", async () => {
  mocks.tasks = [
    makeTask({ id: "older", state: "running", finishedAt: null, resultCount: 0 }),
    makeTask({ id: "newer", state: "running", finishedAt: null, resultCount: 0 }),
  ];
  renderPage();
  await screen.findByRole("button", { name: "刷新历史" });
  mocks.tasks = [
    makeTask({ id: "newer", finishedAt: 200, resultCount: 1 }),
    makeTask({ id: "older", finishedAt: 100, resultCount: 2 }),
  ];
  await userEvent.click(screen.getByRole("button", { name: "刷新历史" }));
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
  expect(mocks.read.mock.calls.map(([id]) => id)).toEqual(["older", "newer"]);
  expect(await screen.findByText("结果预览：1 张")).toBeInTheDocument();
  expect(getVisualValue<{ id: string } | null>("image-gen", "resultTask", null)?.id).toBe("newer");
  expect(mocks.success).toHaveBeenNthCalledWith(1, "生成完成", "2 张图片已显示在工作台。");
  expect(mocks.success).toHaveBeenNthCalledWith(2, "生成完成", "1 张图片已显示在工作台。");
  expect(screen.getAllByRole("button", { name: "查看结果" })).toHaveLength(2);
});

it("adopts a submitted task that succeeds before its first history poll", async () => {
  renderPage();
  await userEvent.click(await screen.findByRole("button", { name: "填写提示词" }));
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(mocks.enqueue).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("结果预览：1 张")).toBeInTheDocument();
  expect(mocks.success).toHaveBeenCalledWith("生成完成", "1 张图片已显示在工作台。");
});

it("reuses saved parameters, reports it and returns to the workbench", async () => {
  const request: QueuedImageRequest = {
    mode: "generate",
    request: {
      service_id: "service",
      prompt: "saved prompt",
      quality: "high",
      aspect_ratio: "16:9",
      count: 3,
      background: "transparent",
      output_format: "webp",
      reference_image_paths: ["D:/ref-1.png"],
    },
  };
  mocks.tasks = [makeTask({ id: "saved-1", request })];
  renderPage();
  await userEvent.click(await screen.findByRole("button", { name: "图库" }));
  await waitFor(() => expect(getVisualValue("image-gen", "view", "workspace")).toBe("gallery"));
  await userEvent.click(screen.getByRole("button", { name: "复用参数" }));
  await waitFor(() => expect(getVisualValue("image-gen", "view", "workspace")).toBe("workspace"));
  expect(screen.getByTestId("prompt-value")).toHaveTextContent("saved prompt");
  expect(screen.getByTestId("param-quality")).toHaveTextContent("high");
  expect(screen.getByTestId("param-aspect")).toHaveTextContent("16:9");
  expect(screen.getByTestId("param-count")).toHaveTextContent("3");
  expect(screen.getByTestId("param-background")).toHaveTextContent("transparent");
  expect(screen.getByTestId("param-format")).toHaveTextContent("webp");
  expect(screen.getByTestId("param-images")).toHaveTextContent("D:/ref-1.png");
  expect(mocks.success).toHaveBeenCalledWith("已填入生成参数");
});
