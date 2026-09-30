import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import HealthCheckSettings from "@/pages/settings/HealthCheckSettings";
const mock = vi.hoisted(() => ({
  save: vi.fn(),
  export: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  health: vi.fn(),
  credentials: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mock.save }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/lib/desktop-tasks", () => ({ setDesktopTask: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ exportDiagnosticBundle: mock.export }));
vi.mock("@/lib/toast", () => ({ toast: { error: mock.error, success: mock.success } }));
vi.mock("@/hooks/useSystemQueries", () => ({
  useHealthStatusQuery: () => ({
    data: mock.health(),
    isLoading: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useCredentialStatusQuery: () => ({ data: mock.credentials(), isLoading: false }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mock.export.mockResolvedValue("D:/diagnostic.zip");
  mock.health.mockReturnValue({
    app_version: "3.0.4",
    config_dir: "D:/config",
    close_behavior: "exit",
    credential_manager: "Windows 凭据管理器",
    credential_keys_stored: 0,
    credential_keys_total: 0,
    ec2_tenant_count: 0,
    checks: [],
  });
  mock.credentials.mockReturnValue([]);
});
afterEach(cleanup);
const mount = () =>
  render(
    <TooltipProvider>
      <HealthCheckSettings />
    </TooltipProvider>,
  );
it("guards duplicate clicks before the save dialog settles and does not fabricate a percentage", async () => {
  let resolve!: (path: string) => void;
  mock.save.mockReturnValue(
    new Promise<string>((done) => {
      resolve = done;
    }),
  );
  mount();
  const button = screen.getByRole("button", { name: "导出诊断包" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(mock.save).toHaveBeenCalledOnce();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(button).toBeDisabled();
  await act(async () => {
    resolve("D:/diagnostic.zip");
  });
  expect(mock.export).toHaveBeenCalledWith("D:/diagnostic.zip");
  expect(button).toBeEnabled();
});
it("does not start a native export if the picker returns after leaving the page", async () => {
  let resolve!: (path: string) => void;
  mock.save.mockReturnValue(
    new Promise<string>((done) => {
      resolve = done;
    }),
  );
  const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "导出诊断包" }));
  view.unmount();
  await act(async () => {
    resolve("D:/late.zip");
  });
  expect(mock.export).not.toHaveBeenCalled();
  expect(mock.error).not.toHaveBeenCalled();
});
it("handles picker errors and makes retry available", async () => {
  mock.save.mockRejectedValue(new Error("picker failed"));
  mount();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "导出诊断包" }));
  });
  expect(mock.error).toHaveBeenCalledWith("Error: picker failed");
  expect(screen.getByRole("button", { name: "导出诊断包" })).toBeEnabled();
});
it("localizes health statuses and wraps long credential labels without squeezing their state", () => {
  const longLabel = `Env ${"项目/profile/".repeat(18)}TOKEN`;
  mock.health.mockReturnValue({
    app_version: "3.0.4",
    config_dir: "D:/config",
    close_behavior: "exit",
    credential_manager: "Windows 凭据管理器",
    credential_keys_stored: 0,
    credential_keys_total: 1,
    ec2_tenant_count: 0,
    checks: [{ id: "network", label: "外网连通", status: "warn", detail: "无法访问 AWS" }],
  });
  mock.credentials.mockReturnValue([{ key: "env/long", label: longLabel, stored: false }]);
  mount();

  expect(screen.getByLabelText("外网连通：需要注意")).toHaveTextContent("需要注意");
  expect(screen.queryByText("warn")).not.toBeInTheDocument();
  const credentials = screen.getByRole("region", { name: "凭据项状态列表，可键盘滚动" });
  expect(credentials).toHaveAttribute("tabindex", "0");
  expect(credentials).toHaveClass("focus-windows");
  expect(screen.getByText(longLabel)).toHaveClass("min-w-0", "break-all");
  expect(screen.getByText("未存储")).toHaveClass("shrink-0");
});
