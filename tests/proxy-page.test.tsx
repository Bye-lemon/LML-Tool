import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import ProxyPage from "@/pages/net/ProxyPage";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  state: vi.fn(),
  apply: vi.fn(),
  disable: vi.fn(),
  refresh: vi.fn(),
  retryConfig: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("@/hooks/useQueries", () => ({ useProxyConfigQuery: mocks.config, useProxyStateQuery: mocks.state }));
vi.mock("@/hooks/useMutations", () => ({
  useApplyProxyMutation: () => ({ mutateAsync: mocks.apply, isPending: false }),
  useDisableProxyMutation: () => ({ mutateAsync: mocks.disable, isPending: false }),
}));
vi.mock("@/lib/feedback", () => ({
  queryErrorDescription: (error: unknown) => String(error),
  notifyOperationError: mocks.error,
  notifyOperationSuccess: mocks.success,
}));
// Fail closed if a page accidentally bypasses the mocked hooks and invokes native commands.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: () => {
    throw new Error("Native calls forbidden in proxy tests");
  },
}));
const config = {
  server_profiles: [{ profile_id: "mock", name: "Mock", server: "127.0.0.1:9999" }],
  bypass_profiles: [],
  default_bypass_profiles: [],
  bypass_local: true,
};
function state(enabled = false, error?: Error) {
  mocks.state.mockReturnValue({
    data: { enabled, server: "127.0.0.1:9999", proxy_override: "" },
    error,
    isFetching: false,
    refetch: mocks.refresh,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({ data: config, isLoading: false, refetch: mocks.retryConfig });
  state();
  mocks.refresh.mockResolvedValue({ data: {} });
  mocks.apply.mockResolvedValue("mock applied");
  mocks.disable.mockResolvedValue("mock disabled");
});
afterEach(cleanup);

it("shows configuration failures and retries without applying anything", async () => {
  mocks.config.mockReturnValue({ error: new Error("mock config unreadable"), refetch: mocks.retryConfig });
  render(<ProxyPage />);
  expect(screen.getByText("初始化失败")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.retryConfig).toHaveBeenCalledOnce();
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("shows state failures instead of displaying a cached enabled status", async () => {
  state(true, new Error("mock state read denied"));
  render(<ProxyPage />);
  expect(screen.getByText("读取代理状态失败")).toBeInTheDocument();
  expect(screen.queryByText("已启用")).not.toBeInTheDocument();
  expect(screen.queryByRole("switch", { name: "关闭系统代理" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.refresh).toHaveBeenCalledOnce();
});

it.each(["应用", "启用系统代理", "关闭系统代理"])(
  "reports %s failure, refreshes actual state and unlocks",
  async (action) => {
    state(action === "关闭系统代理");
    mocks.apply.mockRejectedValue(new Error("mock write denied"));
    mocks.disable.mockRejectedValue(new Error("mock write denied"));
    render(<ProxyPage />);
    await userEvent.click(screen.getByRole(action === "应用" ? "button" : "switch", { name: action }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("失败"), expect.any(Error)));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "应用" })).toBeEnabled();
    expect(mocks.success).not.toHaveBeenCalled();
  },
);

it("prevents toggle/apply overlap and keeps locked until status reread completes", async () => {
  let finish!: (value: string) => void;
  let finishRefresh!: (value: object) => void;
  mocks.apply.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  mocks.refresh.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishRefresh = resolve;
      }),
  );
  render(<ProxyPage />);
  const toggle = screen.getByRole("switch", { name: "启用系统代理" });
  const apply = screen.getByRole("button", { name: "应用" });
  act(() => {
    fireEvent.click(toggle);
    fireEvent.click(apply);
    fireEvent.click(toggle);
  });
  expect(mocks.apply).toHaveBeenCalledOnce();
  expect(apply).toBeDisabled();
  expect(toggle).toBeDisabled();
  await act(async () => finish("mock applied"));
  expect(apply).toBeDisabled();
  await act(async () => finishRefresh({ data: {} }));
  expect(screen.getByRole("button", { name: "应用" })).toBeEnabled();
});

it("prevents apply while disabling and allows retry after failure", async () => {
  state(true);
  let fail!: (reason: Error) => void;
  mocks.disable.mockImplementation(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "关闭系统代理" }));
  const apply = screen.getByRole("button", { name: /应用中/ });
  expect(apply).toBeDisabled();
  fireEvent.click(apply);
  expect(mocks.apply).not.toHaveBeenCalled();
  await act(async () => fail(new Error("mock disable failed")));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledOnce();
});

it("releases lock if the post-write status read also rejects", async () => {
  mocks.refresh.mockRejectedValue(new Error("mock read failed"));
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("读取代理状态失败", expect.any(Error)));
  expect(screen.getByRole("button", { name: "应用" })).toBeEnabled();
});

it("shows unknown actual comparison values without false change markers when state cannot be read", () => {
  state(true, new Error("mock actual unknown"));
  render(<ProxyPage />);
  const table = screen.getByRole("table", { name: "系统代理实际值与待应用值" });
  expect(within(table).getAllByRole("rowheader")).toHaveLength(3);
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((head) => head.getAttribute("scope") === "col"),
  ).toBe(true);
  expect(within(table).getAllByText("状态未知")).toHaveLength(3);
  expect(within(table).queryByText("有变更")).not.toBeInTheDocument();
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("previews merged bypass profiles in native selection order with exact deduplication", async () => {
  mocks.config.mockReturnValue({
    data: {
      ...config,
      default_bypass_profiles: ["second", "first"],
      bypass_profiles: [
        {
          profile_id: "first",
          name: "First",
          entries: [
            { pattern: "localhost", comment: "" },
            { pattern: "10.*", comment: "" },
          ],
        },
        {
          profile_id: "second",
          name: "Second",
          entries: [
            { pattern: "10.*", comment: "" },
            { pattern: "LOCALHOST", comment: "" },
          ],
        },
      ],
    },
    isLoading: false,
    refetch: mocks.retryConfig,
  });
  render(<ProxyPage />);
  const table = screen.getByRole("table");
  expect(await within(table).findByText(/10\.\*;LOCALHOST;localhost;<local>/)).toBeInTheDocument();
  expect(mocks.apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith({
    serverProfileId: "mock",
    bypassProfileIds: ["second", "first"],
    bypassLocal: true,
  });
});

it("groups and labels each bypass profile switch by its profile name", () => {
  mocks.config.mockReturnValue({
    data: {
      ...config,
      bypass_profiles: [
        { profile_id: "private", name: "内网地址", entries: [{ pattern: "10.*", comment: "" }] },
        { profile_id: "local", name: "本机服务", entries: [{ pattern: "localhost", comment: "" }] },
      ],
    },
    isLoading: false,
    refetch: mocks.retryConfig,
  });
  render(<ProxyPage />);
  const group = screen.getByRole("group", { name: "排除 Profile（可多选组合）" });
  expect(within(group).getByRole("switch", { name: "使用排除 Profile 内网地址" })).toBeInTheDocument();
  expect(within(group).getByRole("switch", { name: "使用排除 Profile 本机服务" })).toBeInTheDocument();
});

it("links empty proxy profiles to proxy settings without writing system state", () => {
  mocks.config.mockReturnValue({
    data: { ...config, server_profiles: [] },
    isLoading: false,
    refetch: mocks.retryConfig,
  });
  render(
    <MemoryRouter>
      <ProxyPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: "配置代理 Profile" })).toHaveAttribute("href", "/net/proxy/manage");
  expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
  expect(mocks.apply).not.toHaveBeenCalled();
  expect(mocks.disable).not.toHaveBeenCalled();
});
