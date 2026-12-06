import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import ConfigBackupSettings from "@/pages/settings/ConfigBackupSettings";

const mocks = vi.hoisted(() => ({ query: vi.fn(), open: vi.fn(), preview: vi.fn(), import: vi.fn() }));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open, save: vi.fn() }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/hooks/useQueries", () => ({ useConfigBackupSectionsQuery: mocks.query }));
vi.mock("@/hooks/useMutations", () => ({
  useExportConfigBackupMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviewConfigBackupMutation: () => ({ mutateAsync: mocks.preview, isPending: false }),
  useImportConfigBackupMutation: () => ({ mutateAsync: mocks.import, isPending: false }),
}));

beforeEach(() => {
  mocks.query.mockReturnValue({
    data: [
      { id: "general", label: "通用设置" },
      { id: "network", label: "网络配置" },
    ],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  mocks.open.mockResolvedValue("C:/backups/settings.lml-backup");
  mocks.preview.mockResolvedValue({
    format_version: 1,
    app_version: "3.0.0",
    created_at: "2026-09-29T00:00:00Z",
    machine_hint: "工作站",
    exported_sections: ["general", "network"],
    sections: [
      { id: "general", label: "通用设置", included: true, secret_hints: [] },
      { id: "network", label: "网络配置", included: true, secret_hints: [] },
      { id: "appearance", label: "外观设置", included: false, secret_hints: [] },
    ],
  });
  mocks.import.mockResolvedValue({
    mode: "replace",
    sections: ["general"],
    pre_import_backup: "C:/Users/me/.lml-tool/backups/pre-import.lml-backup",
    message: "已导入 1 个配置段（通用设置）",
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage() {
  return render(
    <TooltipProvider>
      <ConfirmProvider>
        <ConfigBackupSettings />
      </ConfirmProvider>
    </TooltipProvider>,
  );
}

async function preparePreview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "选择文件" }));
  await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-password");
  await user.click(screen.getByRole("button", { name: "预览备份" }));
  await screen.findByText("来源版本：3.0.0");
}

it("覆盖导入需要二次确认，取消不写入，确认后调用一次", async () => {
  const user = userEvent.setup();
  renderPage();
  await preparePreview(user);
  await user.click(screen.getByRole("radio", { name: /^覆盖/ }));
  await user.click(screen.getByRole("button", { name: "确认覆盖导入" }));

  expect(await screen.findByRole("alertdialog")).toBeVisible();
  expect(screen.getByText("覆盖导入配置")).toBeVisible();
  expect(screen.getByText(/外观设置/)).toBeVisible();
  expect(screen.getByText(/自动备份到/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "取消" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(mocks.import).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "确认覆盖导入" }));
  await screen.findByRole("alertdialog");
  await user.click(screen.getByRole("button", { name: "覆盖导入" }));
  await waitFor(() => expect(mocks.import).toHaveBeenCalledOnce());
  expect(mocks.import.mock.calls[0][0]).toEqual(
    expect.objectContaining({ mode: "replace", sections: ["general", "network"] }),
  );
});

it("合并导入不弹确认，成功后页内保留自动备份路径", async () => {
  mocks.import.mockResolvedValue({
    mode: "merge",
    sections: ["general", "network"],
    pre_import_backup: "C:/Users/me/.lml-tool/backups/pre-import.lml-backup",
    message: "已导入 2 个配置段（通用设置、网络配置）",
  });
  const user = userEvent.setup();
  renderPage();
  await preparePreview(user);
  await user.click(screen.getByRole("button", { name: "确认合并导入" }));

  await waitFor(() => expect(mocks.import).toHaveBeenCalledOnce());
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(await screen.findByText("已导入 2 个配置段（通用设置、网络配置）")).toBeInTheDocument();
  expect(screen.getByText("C:/Users/me/.lml-tool/backups/pre-import.lml-backup")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "复制路径" })).toBeInTheDocument();
});
