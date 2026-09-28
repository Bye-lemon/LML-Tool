import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import ConfigBackupSettings from "@/pages/settings/ConfigBackupSettings";

const mocks = vi.hoisted(() => ({ query: vi.fn(), refetch: vi.fn() }));
vi.mock("@/hooks/useQueries", () => ({ useConfigBackupSectionsQuery: mocks.query }));
vi.mock("@/hooks/useMutations", () => ({
  useExportConfigBackupMutation: () => ({}),
  useImportConfigBackupMutation: () => ({}),
  usePreviewConfigBackupMutation: () => ({}),
}));
afterEach(cleanup);

it("shows a retryable error instead of an empty export form and recovers", async () => {
  mocks.query.mockReturnValue({ isError: true, error: new Error("读取配置失败"), refetch: mocks.refetch });
  const page = (
    <TooltipProvider>
      <ConfigBackupSettings />
    </TooltipProvider>
  );
  const view = render(page);
  await waitFor(() => expect(screen.getByText("加载备份配置失败")).toBeVisible());
  expect(screen.queryByRole("button", { name: "导出 .lml-backup" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "选择文件" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "重试" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
  mocks.query.mockReturnValue({ data: [{ id: "network", label: "网络配置" }], isError: false });
  view.rerender(
    <TooltipProvider>
      <ConfigBackupSettings />
    </TooltipProvider>,
  );
  expect(screen.queryByText("加载备份配置失败")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "网络配置" })).toBeChecked();
});
