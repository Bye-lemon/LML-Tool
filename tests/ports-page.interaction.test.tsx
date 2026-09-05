import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PortsPage from "@/pages/PortsPage";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), listeners: vi.fn(), kill: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({
  lookupPort: mocks.lookup,
  listPortListeners: mocks.listeners,
  killPortProcess: mocks.kill,
}));
vi.mock("@/hooks/useQueries", () => ({ useGeneralSettingsQuery: () => ({ data: { mcp_port: 12806 } }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listeners.mockResolvedValue([
    { pid: 1234, port: 5173, process_name: "node", local_address: "127.0.0.1", protocol: "TCP" },
  ]);
});
afterEach(cleanup);
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PortsPage />
    </QueryClientProvider>,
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
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" })).toBeDisabled();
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
