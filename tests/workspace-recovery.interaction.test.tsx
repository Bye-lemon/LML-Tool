import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OverlayHost } from "@ui-sdk/react/overlays";
import { toast } from "@/lib/toast";
import { WorkspaceRecovery } from "@/components/layout/WorkspaceRecovery";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  resolve: vi.fn(),
  restore: vi.fn(),
  error: "",
}));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: mocks.confirm }) }));
vi.mock("@/lib/workspace-recovery", () => ({
  useWorkspaceRecovery: () => ({ pending: { savedAt: 1000, text: "草稿", drafts: {}, tasks: [] }, error: mocks.error }),
  resolveRecovery: mocks.resolve,
}));
vi.mock("@/lib/nlp-workspace", () => ({ restoreNlpDrafts: mocks.restore }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.error = "";
  mocks.confirm.mockResolvedValue(true);
});
afterEach(() => {
  toast.dismiss();
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

function mount() {
  return render(
    <>
      <WorkspaceRecovery />
      <OverlayHost />
    </>,
  );
}

function visibleToastText(text: string) {
  return screen.queryAllByText(text).filter((element) => !element.closest("[data-ui-sdk-announcer]"));
}

it.each([
  ["使用本次内容", "继续使用本次工作内容。"],
  ["恢复草稿", "已恢复未编辑页面的草稿；历史任务未自动重启。"],
])("dismisses the notification after choosing %s", async (button, message) => {
  mount();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: button }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(screen.getByText(message)).toBeInTheDocument();
  const recovery = screen.getByRole("region", { name: "恢复上次工作" });
  expect(within(recovery).queryByRole("status")).not.toBeInTheDocument();
  expect(mocks.resolve).toHaveBeenCalledOnce();
  if (button === "恢复草稿") expect(mocks.restore).toHaveBeenCalledOnce();
  else expect(mocks.restore).not.toHaveBeenCalled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(visibleToastText(message)).toHaveLength(0);
});

it("does not resolve recovery or show a completion notification when confirmation is cancelled", async () => {
  mocks.confirm.mockResolvedValue(false);
  mount();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "使用本次内容" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(mocks.resolve).not.toHaveBeenCalled();
  expect(visibleToastText("继续使用本次工作内容。")).toHaveLength(0);
});

it("keeps storage errors visible after the temporary notification expires", async () => {
  mocks.error = "本机草稿保存失败；本次修改未保存，请先导出重要内容。";
  mount();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "使用本次内容" }));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(screen.getByText("继续使用本次工作内容。")).toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(screen.getByText(mocks.error)).toBeInTheDocument();
  expect(visibleToastText("继续使用本次工作内容。")).toHaveLength(0);
});
