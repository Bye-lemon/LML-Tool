import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STATE_COPY } from "@/lib/state-copy";
import Ec2Page from "@/pages/Ec2Page";
import { MemoryRouter } from "react-router-dom";
import { clearEc2Tracking } from "@/lib/ec2-tracking";

const mocks = vi.hoisted(() => ({
  tenants: vi.fn(),
  instances: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  reboot: vi.fn(),
  detail: vi.fn(),
  confirm: vi.fn(),
  showDetail: vi.fn(),
  error: vi.fn(),
  refetch: vi.fn(),
  success: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@/hooks/useQueries", () => ({ useEc2Tenants: mocks.tenants, useEc2Instances: mocks.instances }));
vi.mock("@/hooks/useMutations", () => ({
  useEc2StartMutation: () => ({ mutateAsync: mocks.start }),
  useEc2StopMutation: () => ({ mutateAsync: mocks.stop }),
  useEc2RebootMutation: () => ({ mutateAsync: mocks.reboot }),
}));
vi.mock("@/lib/tauri-commands", () => ({ getEc2InstanceDetail: mocks.detail }));
vi.mock("@/lib/feedback", () => ({ notifyOperationError: mocks.error, notifyOperationSuccess: mocks.success }));
vi.mock("@/lib/toast", () => ({
  toast: { info: mocks.info, success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("@/hooks/useSshConfigQueries", () => ({ useSshConfigQuery: () => ({ data: { content: "" } }) }));
vi.mock("@/hooks/useEc2Ssh", () => ({
  useEc2SshBindings: () => ({ data: [] }),
  useEc2SshPreview: () => ({ data: null, isFetching: false, error: null }),
  useBindEc2Ssh: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUnbindEc2Ssh: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSyncEc2Ssh: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSyncAllEc2Ssh: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateEc2SshHost: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/components/layout/ConfirmProvider", () => ({
  useModals: () => ({ showConfirm: mocks.confirm, showEc2Detail: mocks.showDetail }),
}));
vi.mock("@/lib/toolbox-storage", () => ({ getAlwaysShowTableActions: () => true }));

const row = { key: "one", id: "i-mock", alias: "Mock machine", type: "t3.micro", state: "running", ip: "10.0.0.1" };
beforeEach(() => {
  clearEc2Tracking();
  vi.resetAllMocks();
  mocks.tenants.mockReturnValue({ data: [{ tenant_id: "mock-a", aws: { alias: "Mock A" } }], isLoading: false });
  mocks.instances.mockReturnValue({ data: [row], isLoading: false, isFetching: false, refetch: mocks.refetch });
  mocks.confirm.mockResolvedValue(true);
});
afterEach(cleanup);

const page = () => (
  <MemoryRouter>
    <Ec2Page />
  </MemoryRouter>
);

it("surfaces a failed list request without claiming the tenant is empty and supports retry", async () => {
  mocks.instances.mockReturnValue({
    data: [],
    error: new Error("UnauthorizedOperation: denied"),
    refetch: mocks.refetch,
  });
  render(page());
  expect(screen.getByText("AWS 凭证问题")).toBeInTheDocument();
  expect(screen.queryByText(STATE_COPY.empty.title)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "刷新" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
});

it("replaces a selected tenant removed from configuration", async () => {
  const view = render(page());
  await waitFor(() => expect(mocks.instances).toHaveBeenLastCalledWith("mock-a"));
  mocks.tenants.mockReturnValue({ data: [{ tenant_id: "mock-b", aws: { alias: "Mock B" } }], isLoading: false });
  view.rerender(page());
  await waitFor(() => expect(mocks.instances).toHaveBeenLastCalledWith("mock-b"));
  mocks.tenants.mockReturnValue({ data: [], isLoading: false });
  view.rerender(page());
  await waitFor(() => expect(mocks.instances).toHaveBeenLastCalledWith(""));
});

it("filters instances by IP address without changing row operations", async () => {
  mocks.instances.mockReturnValue({
    data: [row, { ...row, key: "two", id: "i-second", alias: "Worker node", ip: "10.0.0.22" }],
    isLoading: false,
    isFetching: false,
    refetch: mocks.refetch,
  });
  render(page());

  await userEvent.type(screen.getByRole("textbox", { name: "搜索实例" }), "10.0.0.22");

  expect(screen.getByText("Worker node")).toBeInTheDocument();
  expect(screen.queryByText("Mock machine")).not.toBeInTheDocument();
  expect(screen.getByText("显示 1 / 2 台")).toBeInTheDocument();
});

it("names the instance table and exposes each alias as its row header", () => {
  render(page());
  const table = screen.getByRole("table", { name: "EC2 实例列表" });
  const scrollRegion = screen.getByRole("region", { name: "EC2 实例列表，可键盘滚动" });
  expect(scrollRegion).toHaveAttribute("tabindex", "0");
  expect(scrollRegion).toHaveClass("focus-windows");
  expect(table.parentElement).toBe(scrollRegion);
  expect(within(table).getByRole("columnheader", { name: "实例 ID" })).toHaveAttribute("scope", "col");
  expect(within(table).getByRole("rowheader", { name: "Mock machine" })).toBeInTheDocument();
});

it("keeps the virtualized instance table inside the same keyboard scroll region", () => {
  mocks.instances.mockReturnValue({
    data: Array.from({ length: 60 }, (_, index) => ({ ...row, key: String(index), id: `i-${index}` })),
    isLoading: false,
    isFetching: false,
    refetch: mocks.refetch,
  });
  render(page());
  const scrollRegion = screen.getByRole("region", { name: "EC2 实例列表，可键盘滚动" });
  const table = within(scrollRegion).getByRole("table", { name: "EC2 实例列表" });
  expect(scrollRegion).toHaveAttribute("tabindex", "0");
  expect(scrollRegion).toHaveClass("focus-windows", "max-h-[70dvh]", "overflow-auto");
  expect(table.parentElement).toBe(scrollRegion);
});

it("hides diagnostics and terminal for an instance that is not running", async () => {
  mocks.instances.mockReturnValue({
    data: [{ ...row, state: "stopped" }],
    isLoading: false,
    isFetching: false,
    refetch: mocks.refetch,
  });
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  expect(screen.queryByRole("menuitem", { name: "远程诊断" })).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: "打开终端" })).not.toBeInTheDocument();
});

it("asks for a binding before running diagnostics", async () => {
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "远程诊断" }));
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith("先绑定 SSH 主机", expect.any(String)));
});

it("asks for a binding before opening a terminal", async () => {
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "打开终端" }));
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith("先绑定 SSH 主机", expect.any(String)));
});

it("reports a mocked start failure and releases the action lock", async () => {
  mocks.instances.mockReturnValue({ data: [{ ...row, state: "stopped" }], refetch: mocks.refetch });
  mocks.start.mockRejectedValue(new Error("实例不在配置中"));
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "开机" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("开机失败", expect.any(Error)));
  expect(mocks.start).toHaveBeenCalledWith({ tenantId: "mock-a", instanceId: "i-mock" });
  expect(screen.getByRole("button", { name: "开机" })).toBeEnabled();
});

it.each(["关机", "重启", "强制关机"])("does not dispatch %s when confirmation is cancelled", async (action) => {
  mocks.confirm.mockResolvedValue(false);
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  await userEvent.click(screen.getByRole("menuitem", { name: action }));
  expect(mocks.confirm).toHaveBeenCalledOnce();
  expect(mocks.stop).not.toHaveBeenCalled();
  expect(mocks.reboot).not.toHaveBeenCalled();
});

it.each(["关机", "重启", "强制关机"])("reports mocked %s request failure", async (action) => {
  mocks.stop.mockRejectedValue(new Error("AccessDenied"));
  mocks.reboot.mockRejectedValue(new Error("AccessDenied"));
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  await userEvent.click(screen.getByRole("menuitem", { name: action }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "更多操作" })).toBeEnabled();
});

it("reports detail failure without opening the details dialog", async () => {
  mocks.detail.mockRejectedValue(new Error("实例不在配置中"));
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "查看详情" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("获取详情失败", expect.any(Error)));
  expect(mocks.showDetail).not.toHaveBeenCalled();
});

it("labels cached rows and disables operations after a failed refresh", () => {
  mocks.instances.mockReturnValue({
    data: [{ ...row, state: "stopped" }],
    error: new Error("timeout"),
    refetch: mocks.refetch,
  });
  render(page());
  expect(screen.getByText(/当前显示上次成功结果/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "开机" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "更多操作" })).toBeDisabled();
});

it("reports reboot acceptance as info rather than claiming completion", async () => {
  mocks.reboot.mockResolvedValue("accepted");
  render(page());
  await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "重启" }));
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith("重启请求已受理", expect.stringContaining("已提交")));
  expect(mocks.success).not.toHaveBeenCalled();
});
