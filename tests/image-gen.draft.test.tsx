import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ImageGenPage from "@/pages/ImageGenPage";

const mocks = vi.hoisted(() => ({
  edit: vi.fn(),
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
  useGenerateGptImagesMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/tauri-commands", () => ({
  syncFileReadAllowlist: vi.fn().mockResolvedValue(undefined),
  encodeFileAsBase64: vi.fn().mockResolvedValue("data:image/png;base64,AAAA"),
}));
vi.mock("@/lib/system-notification", () => ({ showSystemNotification: vi.fn() }));
vi.mock("@/components/image-gen/ImageGenPreview", () => ({ ImageGenPreview: () => <div>结果预览</div> }));
vi.mock("@/components/image-gen/ImageGenSidebar", () => ({
  ImageGenSidebar: ({ onImagePathsChange }: { onImagePathsChange: (paths: string[]) => void }) => (
    <>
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
  mocks.query = { data: { services: [{ id: "service" }], active: "service" }, isLoading: false, error: null };
  mocks.edit.mockResolvedValue([{ b64: "AAAA", output_format: "png" }]);
});
afterEach(cleanup);

it("preserves painted masks through successful edits, result view and return to editing", async () => {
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
  await screen.findByRole("button", { name: "返回编辑" });
  await userEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledTimes(2));
  for (const [request] of mocks.edit.mock.calls) {
    expect(request).toMatchObject({ image_paths: ["original.png"], mask_base64: "saved-mask" });
  }
  await userEvent.click(screen.getByRole("button", { name: "返回编辑" }));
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
