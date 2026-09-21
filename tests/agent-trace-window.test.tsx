import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { invokeCommand } from "@/lib/command-error";
import CodexWorkbenchWindow from "@/pages/agent-trace/CodexWorkbenchWindow";

vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@/lib/command-error", () => ({ invokeCommand: vi.fn() }));
vi.mock("@/components/layout/MicaBackdrop", () => ({ MicaBackdrop: () => null }));
vi.mock("@/pages/agent-trace/CodexTracePage", () => ({
  default: function Page() {
    const [params, setParams] = useSearchParams();
    return (
      <>
        <output aria-label="窗口范围">{params.toString()}</output>
        <button onClick={() => setParams({ session: "local", tab: "diagnostics" })}>切换本地视图</button>
      </>
    );
  },
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it("restores startup context once, preserves local navigation and accepts later window requests", async () => {
  const off = vi.fn();
  vi.mocked(listen).mockResolvedValue(off);
  vi.mocked(invokeCommand).mockResolvedValue("session=initial&tab=timeline");
  const root = render(
    <MemoryRouter>
      <CodexWorkbenchWindow />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByLabelText("窗口范围")).toHaveTextContent("session=initial"));
  await userEvent.setup().click(screen.getByRole("button", { name: "切换本地视图" }));
  expect(screen.getByLabelText("窗口范围")).toHaveTextContent("session=local&tab=diagnostics");
  expect(listen).toHaveBeenCalledTimes(1);
  expect(invokeCommand).toHaveBeenCalledTimes(1);
  const callback = vi.mocked(listen).mock.calls[0][1];
  act(() => callback({ event: "codex-workbench-context", id: 1, payload: "session=remote&turn=a&tab=agents" }));
  expect(screen.getByLabelText("窗口范围")).toHaveTextContent("session=remote&turn=a&tab=agents");
  root.unmount();
  await waitFor(() => expect(off).toHaveBeenCalledTimes(1));
});
