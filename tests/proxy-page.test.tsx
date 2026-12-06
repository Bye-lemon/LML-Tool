import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMemoryRouter, Link, MemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import ProxyPage from "@/pages/net/ProxyPage";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { UnsavedChangesProvider } from "@/components/settings/UnsavedChangesProvider";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  state: vi.fn(),
  apply: vi.fn(),
  refresh: vi.fn(),
  retryConfig: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("@/hooks/useQueries", () => ({ useProxyConfigQuery: mocks.config, useProxyStateQuery: mocks.state }));
vi.mock("@/hooks/useMutations", () => ({
  useApplyProxyMutation: () => ({ mutateAsync: mocks.apply, isPending: false }),
}));
vi.mock("@/lib/feedback", () => ({
  queryErrorDescription: (error: unknown) => String(error),
  notifyOperationError: mocks.error,
  notifyOperationSuccess: mocks.success,
}));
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
const actual = {
  enabled: true,
  server: "127.0.0.1:9999",
  proxy_override: "",
  use_setup_script: false,
  setup_script_url: "",
  auto_detect: true,
};
function state(overrides = {}, error?: Error) {
  mocks.state.mockReturnValue({ data: { ...actual, ...overrides }, error, isFetching: false, refetch: mocks.refresh });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({ data: config, isLoading: false, refetch: mocks.retryConfig });
  state();
  mocks.refresh.mockResolvedValue({ data: actual });
  mocks.apply.mockResolvedValue("mock applied");
});
afterEach(cleanup);

it("keeps apply disabled and shows actual values until a section is edited", async () => {
  state({ server: "127.0.0.1:8888", proxy_override: "*.internal" });
  render(<ProxyPage />);
  const apply = screen.getByRole("button", { name: "应用" });
  expect(apply).toBeDisabled();
  fireEvent.click(apply);
  expect(mocks.apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByText("查看应用前后对照"));
  expect(within(screen.getByRole("table")).queryByText("有变更")).not.toBeInTheDocument();
});

it("applies only PAC even when the active manual proxy has no configured profile", async () => {
  mocks.config.mockReturnValue({ data: { ...config, server_profiles: [] } });
  state({ server: "127.0.0.1:8888", proxy_override: "*.internal" });
  render(
    <MemoryRouter>
      <ProxyPage />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
  fireEvent.change(screen.getByLabelText("脚本地址"), { target: { value: "https://proxy.example/pac" } });
  await userEvent.click(screen.getByText("查看应用前后对照"));
  expect(within(screen.getByRole("table")).getAllByText("127.0.0.1:8888")).toHaveLength(2);
  expect(within(screen.getByRole("table")).getAllByText("*.internal")).toHaveLength(2);
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith(
    expect.objectContaining({ settings: expect.objectContaining({ apply_manual: false, apply_setup_script: true }) }),
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "应用" })).toBeDisabled());
});

it("does not validate or rewrite an untouched PAC when applying manual changes", async () => {
  state({ use_setup_script: true, setup_script_url: "file:///C:/existing.pac" });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith(
    expect.objectContaining({
      settings: expect.objectContaining({ enabled: false, apply_manual: true, apply_setup_script: false }),
    }),
  );
});

it("applies both sections when both are edited", async () => {
  state({ enabled: false });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
  fireEvent.change(screen.getByLabelText("脚本地址"), { target: { value: "https://proxy.example/pac" } });
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith(
    expect.objectContaining({ settings: expect.objectContaining({ apply_manual: true, apply_setup_script: true }) }),
  );
});

it("shows configuration failures and retries without applying anything", async () => {
  mocks.config.mockReturnValue({ error: new Error("mock config unreadable"), refetch: mocks.retryConfig });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.retryConfig).toHaveBeenCalledOnce();
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("fails closed when actual state cannot be read", async () => {
  state({}, new Error("mock read denied"));
  render(<ProxyPage />);
  expect(screen.getByText("读取代理状态失败")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
  expect(screen.getByRole("switch", { name: "使用设置脚本" })).toBeDisabled();
  await userEvent.click(screen.getByText("查看应用前后对照"));
  const table = screen.getByRole("table", { name: "系统代理实际值与待应用值" });
  expect(within(table).getAllByRole("rowheader")).toHaveLength(5);
  expect(within(table).getAllByText("状态未知")).toHaveLength(5);
  expect(within(table).queryByText("有变更")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.refresh).toHaveBeenCalledOnce();
});
it("only edits drafts until apply and preserves the script address when switching off", async () => {
  state({ use_setup_script: true, setup_script_url: "https://proxy.example/config" });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://proxy.example/config");
  expect(screen.getByLabelText("脚本地址")).toBeDisabled();
  expect(mocks.apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith({
    serverProfileId: "mock",
    bypassProfileIds: [],
    bypassLocal: true,
    settings: {
      enabled: true,
      use_setup_script: false,
      setup_script_url: "https://proxy.example/config",
      apply_manual: false,
      apply_setup_script: true,
    },
  });
});
it("uses actual PAC settings rather than absent or conflicting saved defaults", () => {
  mocks.config.mockReturnValue({
    data: { ...config, use_setup_script: false, setup_script_url: "https://old.example" },
  });
  state({ enabled: false, use_setup_script: true, setup_script_url: "http://localhost/config" });
  render(<ProxyPage />);
  expect(screen.getByRole("switch", { name: "使用设置脚本" })).toBeChecked();
  expect(screen.getByRole("switch", { name: "使用代理服务器" })).not.toBeChecked();
  expect(screen.getByLabelText("脚本地址")).toHaveValue("http://localhost/config");
  expect(screen.getByLabelText("设置脚本开启")).toBeInTheDocument();
});
it("applies PAC without server profiles or bypass rules", async () => {
  mocks.config.mockReturnValue({ data: { ...config, server_profiles: [], bypass_local: false } });
  state({ enabled: false });
  render(
    <MemoryRouter>
      <ProxyPage />
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
  expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
  await userEvent.type(screen.getByLabelText("脚本地址"), "http://127.0.0.1:8080/config");
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith({
    serverProfileId: "",
    bypassProfileIds: [],
    bypassLocal: false,
    settings: {
      enabled: false,
      use_setup_script: true,
      setup_script_url: "http://127.0.0.1:8080/config",
      apply_manual: false,
      apply_setup_script: true,
    },
  });
});
it.each(["ftp://proxy.example/config", "https://alice:secret@proxy.example/config", "not-a-url"])(
  "blocks invalid script address %s",
  async (address) => {
    render(<ProxyPage />);
    await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
    fireEvent.change(screen.getByLabelText("脚本地址"), { target: { value: address } });
    expect(screen.getByLabelText("脚本地址")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
    expect(mocks.apply).not.toHaveBeenCalled();
  },
);
it("allows manual proxy with empty bypass rules", async () => {
  mocks.config.mockReturnValue({ data: { ...config, bypass_local: false } });
  state({ enabled: false });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith(expect.objectContaining({ bypassProfileIds: [], bypassLocal: false }));
});
it("keeps an explicitly empty bypass selection after preferences are reread", async () => {
  const profile = { profile_id: "local", name: "Local", entries: [{ pattern: "localhost", comment: "" }] };
  mocks.config.mockReturnValue({
    data: { ...config, bypass_local: false, default_bypass_profiles: ["local"], bypass_profiles: [profile] },
  });
  const view = render(<ProxyPage />);
  await userEvent.click(screen.getByLabelText("选择排除规则"));
  await userEvent.click(screen.getByRole("switch", { name: "使用排除 Profile Local" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith(expect.objectContaining({ bypassProfileIds: [], bypassLocal: false }));
  mocks.config.mockReturnValue({
    data: { ...config, bypass_local: false, default_bypass_profiles: [], bypass_profiles: [profile] },
  });
  view.rerender(<ProxyPage />);
  expect(screen.getByRole("switch", { name: "使用排除 Profile Local" })).not.toBeChecked();
});
it("disables manual configuration when manual proxy is off", async () => {
  state({ enabled: false });
  render(<ProxyPage />);
  expect(screen.getByRole("combobox", { name: "代理 Profile" })).toBeDisabled();
  expect(screen.getByRole("switch", { name: "本地(Intranet)地址不走代理" })).toBeDisabled();
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  expect(screen.getByRole("combobox", { name: "代理 Profile" })).toBeEnabled();
  expect(mocks.apply).not.toHaveBeenCalled();
});
it("reports apply failures, refreshes actual state and unlocks", async () => {
  mocks.apply.mockRejectedValue(new Error("mock write denied"));
  state({ enabled: false });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("应用失败", expect.any(Error)));
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "应用" })).toBeEnabled();
  expect(mocks.success).not.toHaveBeenCalled();
});
it("prevents overlapping writes and freezes drafts until reread completes", async () => {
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
  state({ enabled: false });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  const apply = screen.getByRole("button", { name: "应用" });
  act(() => {
    fireEvent.click(apply);
    fireEvent.click(apply);
  });
  expect(mocks.apply).toHaveBeenCalledOnce();
  expect(apply).toBeDisabled();
  expect(screen.getByRole("switch", { name: "使用设置脚本" })).toBeDisabled();
  await act(async () => finish("mock applied"));
  expect(apply).toBeDisabled();
  await act(async () => finishRefresh({ data: actual }));
  expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
});
it.each(["reject", "query-error"])("reports post-write reread failure: %s", async (mode) => {
  if (mode === "reject") mocks.refresh.mockRejectedValue(new Error("mock read failed"));
  else mocks.refresh.mockResolvedValue({ error: new Error("mock read failed") });
  state({ enabled: false });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("读取代理状态失败", expect.any(Error)));
  expect(screen.getByRole("button", { name: "应用" })).toBeDisabled();
});
it("updates draft switches and address when refreshed system values change", () => {
  const view = render(<ProxyPage />);
  state({ enabled: false, use_setup_script: true, setup_script_url: "https://new.example/pac" });
  view.rerender(<ProxyPage />);
  expect(screen.getByRole("switch", { name: "使用代理服务器" })).not.toBeChecked();
  expect(screen.getByRole("switch", { name: "使用设置脚本" })).toBeChecked();
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://new.example/pac");
});
it("preserves selected order and merged bypass preview", async () => {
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
  });
  state({ enabled: false });
  render(<ProxyPage />);
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  await userEvent.click(screen.getByText("查看应用前后对照"));
  expect(within(screen.getByRole("table")).getByText(/10\.\*;LOCALHOST;localhost;<local>/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "应用" }));
  expect(mocks.apply).toHaveBeenCalledWith(expect.objectContaining({ bypassProfileIds: ["second", "first"] }));
});
it("keeps the system proxy status to one compact row and marks auto-detect as read-only", () => {
  render(<ProxyPage />);
  const strip = screen.getByRole("region", { name: "当前系统代理" });
  expect(within(strip).getByText("手动代理")).toBeInTheDocument();
  expect(within(strip).getByText("PAC 设置脚本")).toBeInTheDocument();
  expect(within(strip).getByText("自动检测")).toBeInTheDocument();
  expect(within(strip).getByText("本页不修改")).toBeInTheDocument();
  expect(within(strip).getByRole("button", { name: "刷新代理状态" })).toBeInTheDocument();
});
it("summarizes which sections the apply bar will write", async () => {
  state({ enabled: false });
  render(<ProxyPage />);
  expect(screen.getByText("没有待应用的更改")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("switch", { name: "使用代理服务器" }));
  expect(screen.getByText("将应用：手动代理")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
  expect(screen.getByText("将应用：手动代理、设置脚本")).toBeInTheDocument();
});
it("explains PAC precedence and that exclusions only apply to the manual proxy", () => {
  render(<ProxyPage />);
  expect(screen.getByText(/Windows 优先使用设置脚本/)).toBeInTheDocument();
  expect(screen.getByText(/仅在使用代理服务器时生效/)).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "排除规则" })).toBeInTheDocument();
});

function renderProxyTabs() {
  const router = createMemoryRouter(
    [
      {
        element: (
          <ConfirmProvider>
            <UnsavedChangesProvider>
              <Outlet />
            </UnsavedChangesProvider>
          </ConfirmProvider>
        ),
        children: [
          {
            path: "/net/proxy",
            element: (
              <>
                <Link to="/net/proxy/manage">代理与排除规则</Link>
                <ProxyPage embedded />
              </>
            ),
          },
          { path: "/net/proxy/manage", element: <p>代理配置管理</p> },
        ],
      },
    ],
    { initialEntries: ["/net/proxy"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
it("keeps the PAC draft when leaving the edited proxy page is cancelled", async () => {
  const router = renderProxyTabs();
  await userEvent.click(screen.getByRole("switch", { name: "使用设置脚本" }));
  fireEvent.change(screen.getByLabelText("脚本地址"), { target: { value: "https://proxy.example/pac" } });
  expect(screen.getByText("未保存")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "代理与排除规则" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(within(dialog).getByText(/当前修改尚未保存/)).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(router.state.location.pathname).toBe("/net/proxy");
  expect(screen.getByLabelText("脚本地址")).toHaveValue("https://proxy.example/pac");
  expect(screen.getByText("未保存")).toBeInTheDocument();
});
it("leaves the proxy page without prompting when nothing was edited", async () => {
  const router = renderProxyTabs();
  expect(screen.queryByText("未保存")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "代理与排除规则" }));
  expect(await screen.findByText("代理配置管理")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/net/proxy/manage");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});
