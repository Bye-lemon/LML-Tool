import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PortsPage from "@/pages/PortsPage";

const mocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  listeners: vi.fn(),
  kill: vi.fn(),
  preview: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/lib/tauri-commands", () => ({
  lookupPort: mocks.lookup,
  listPortListeners: mocks.listeners,
  killPortProcess: mocks.kill,
  previewKillPortProcess: mocks.preview,
}));
vi.mock("@/hooks/useQueries", () => ({ useGeneralSettingsQuery: () => ({ data: { mcp_port: 12806 } }) }));
vi.mock("@/lib/feedback", async (original) => ({
  ...(await original<typeof import("@/lib/feedback")>()),
  notifyOperationSuccess: mocks.success,
  notifyOperationError: mocks.error,
}));

beforeEach(() => {
  vi.clearAllMocks();
  let previewNumber = 0;
  mocks.preview.mockImplementation(async (listener) => ({
    confirm_token: `mock-confirmation-${++previewNumber}`,
    pid: listener.pid,
    executable_path: "C:\\tools\\node.exe",
    started_at: "123",
    listeners: [listener],
  }));
  mocks.listeners.mockResolvedValue([
    { pid: 1234, port: 5173, process_name: "node", local_address: "127.0.0.1", protocol: "TCP" },
  ]);
});

it("does not execute when preview fails or confirmation is cancelled", async () => {
  mocks.preview.mockRejectedValueOnce(new Error("进程身份已变化"));
  mount();
  const kill = await screen.findByRole("button", { name: "结束进程" });
  expect(kill).toHaveAttribute("data-agent-confirm", "结束进程 PID 1234（node）");
  await userEvent.click(kill);
  await waitFor(() => expect(mocks.preview).toHaveBeenCalledOnce());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(mocks.kill).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "结束进程" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("C:\\tools\\node.exe")).toBeInTheDocument();
  const listenerScrollRegion = within(dialog).getByRole("region", {
    name: "此进程占用的监听端口，可键盘滚动",
  });
  expect(listenerScrollRegion).toHaveAttribute("tabindex", "0");
  expect(within(listenerScrollRegion).getByRole("list")).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(mocks.kill).not.toHaveBeenCalled();
});

it("names the port listeners table and announces filtered result counts", async () => {
  mount();

  const table = await screen.findByRole("table", { name: "端口监听列表" });
  const scrollRegion = screen.getByRole("region", { name: "端口监听列表，可横向滚动" });
  expect(scrollRegion).toHaveAttribute("tabindex", "0");
  expect(scrollRegion).toHaveClass("focus-windows");
  expect(table.parentElement).toBe(scrollRegion);
  expect(within(table).getByRole("rowheader", { name: "5173" })).toHaveAttribute("scope", "row");
  const headers = within(table).getAllByRole("columnheader");
  expect(headers).toHaveLength(8);
  expect(headers[0]).toHaveAttribute("scope", "col");
  expect(headers[0]).toHaveTextContent("协议");

  const filter = screen.getByLabelText("筛选");
  await userEvent.type(filter, "5173");
  expect(await screen.findByRole("status")).toHaveTextContent("共 1 条");
});

it("retains paging focus when navigating the two listener pages", async () => {
  mocks.listeners.mockResolvedValue(
    Array.from({ length: 31 }, (_, i) => ({
      pid: 1000 + i,
      port: 5000 + i,
      process_name: "fixture",
      local_address: "127.0.0.1",
      protocol: "TCP",
    })),
  );
  mount();
  const next = await screen.findByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  expect(next).toBeDisabled();
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  expect(screen.getByRole("status")).toHaveTextContent("共 31 条");
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
});

it("exposes risk reasons to keyboard users through a named focusable tooltip trigger", async () => {
  mocks.listeners.mockResolvedValueOnce([
    {
      pid: 4321,
      port: 5432,
      process_name: "postgres",
      local_address: "0.0.0.0",
      protocol: "TCP",
      risk_level: "warning",
      risk_reason: "监听所有网卡，请确认防火墙策略。",
    },
  ]);
  mount();

  const trigger = await screen.findByRole("button", { name: "风险原因：警告" });
  expect(trigger).toHaveAttribute("type", "button");
  for (let index = 0; index < 40 && document.activeElement !== trigger; index += 1) {
    await userEvent.tab();
  }
  expect(trigger).toHaveFocus();
  expect(await screen.findByRole("tooltip")).toHaveTextContent("监听所有网卡，请确认防火墙策略。");
});

it("passes the preview token and requires a new preview after identity rejection", async () => {
  mocks.kill.mockRejectedValueOnce(new Error("进程身份已变化"));
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "结束进程" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "结束进程" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(mocks.kill).toHaveBeenCalledWith(1234, false, "mock-confirmation-1");
  await userEvent.click(screen.getByRole("button", { name: "结束进程" }));
  await screen.findByRole("dialog");
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});
afterEach(cleanup);
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <PortsPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

it("does not let Enter launch a second lookup while the submitted lookup is pending", async () => {
  let finish!: (value: unknown) => void;
  mocks.lookup.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mocks.lookup.mockResolvedValue({ port: 8080, in_use: false, listeners: [] });
  mount();
  const input = await screen.findByLabelText("按端口查询");
  fireEvent.change(input, { target: { value: "5173" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(mocks.lookup).toHaveBeenCalledOnce());
  fireEvent.change(input, { target: { value: "8080" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(mocks.lookup).toHaveBeenCalledTimes(1);
  await act(async () => finish({ port: 5173, in_use: false, listeners: [] }));
  await waitFor(() => expect(screen.getByRole("button", { name: /查询/ })).toBeEnabled());
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(mocks.lookup).toHaveBeenLastCalledWith(8080));
  await waitFor(() => expect(screen.getByText("8080")).toBeInTheDocument());
});

it("keeps the process dialog open through the command and list refresh", async () => {
  let finishKill!: (value: unknown) => void;
  let finishRefresh!: (value: unknown[]) => void;
  mocks.kill.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishKill = resolve;
      }),
  );
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "结束进程" }));
  mocks.listeners.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRefresh = resolve;
      }),
  );
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "结束进程" }));
  await userEvent.keyboard("{Escape}");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await act(async () => finishKill({ message: "done" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "关闭" })).toBeDisabled();
  await act(async () => finishRefresh([]));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("commits a terminated process even when the follow-up refresh fails", async () => {
  mocks.kill.mockResolvedValue({ success: true, pid: 1234, message: "done" });
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "结束进程" }));
  mocks.listeners.mockRejectedValueOnce(new Error("refresh failed"));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "结束进程" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(await screen.findByText("刷新端口失败，显示上次已知状态")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "结束进程" })).not.toBeInTheDocument();
  expect(mocks.kill).toHaveBeenCalledOnce();
});

it.each(["success", "failure"])("resets force for the next confirmation after a %s", async (outcome) => {
  if (outcome === "success") mocks.kill.mockResolvedValueOnce({ success: true, pid: 1234, message: "mock done" });
  else mocks.kill.mockRejectedValueOnce(new Error("mock end denied"));
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "结束进程" }));
  const dialog = await screen.findByRole("dialog");
  const checkbox = within(dialog).getByRole("checkbox", { name: /强制结束/ });
  expect(checkbox).not.toBeChecked();
  await userEvent.click(checkbox);
  expect(checkbox).toBeChecked();
  await userEvent.click(within(dialog).getByRole("button", { name: "结束进程" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(mocks.kill).toHaveBeenCalledWith(1234, true, "mock-confirmation-1");
  await userEvent.click(await screen.findByRole("button", { name: "结束进程" }));
  const next = await screen.findByRole("dialog");
  expect(within(next).getByRole("checkbox", { name: /强制结束/ })).not.toBeChecked();
  expect(mocks.preview).toHaveBeenCalledTimes(2);
});

it("does not announce success when exit is unconfirmed and requires a new preview", async () => {
  const error = new Error("已发送退出请求，但尚未确认退出");
  mocks.kill.mockRejectedValueOnce(error);
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "结束进程" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "结束进程" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(mocks.kill).toHaveBeenCalledWith(1234, false, "mock-confirmation-1");
  expect(mocks.listeners).toHaveBeenCalledTimes(1);
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledWith("结束进程失败", error);
  await userEvent.click(screen.getByRole("button", { name: "结束进程" }));
  await screen.findByRole("dialog");
  expect(mocks.preview).toHaveBeenCalledTimes(2);
  expect(mocks.kill).toHaveBeenCalledTimes(1);
});
