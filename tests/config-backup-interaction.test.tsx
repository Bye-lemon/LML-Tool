import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import ConfigBackupSettings from "@/pages/settings/ConfigBackupSettings";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  open: vi.fn(),
  preview: vi.fn(),
  import: vi.fn(),
  previewPending: false,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open, save: vi.fn() }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/hooks/useQueries", () => ({ useConfigBackupSectionsQuery: mocks.query }));
vi.mock("@/hooks/useMutations", () => ({
  useExportConfigBackupMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviewConfigBackupMutation: () => ({
    mutateAsync: mocks.preview,
    get isPending() {
      return mocks.previewPending;
    },
  }),
  useImportConfigBackupMutation: () => ({ mutateAsync: mocks.import, isPending: false }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.previewPending = false;
});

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
  mocks.open.mockResolvedValue("C:\\backups\\settings.lml-backup");
  mocks.preview.mockResolvedValue({
    format_version: 1,
    app_version: "3.0.0",
    created_at: "2026-09-29T00:00:00Z",
    machine_hint: "工作站",
    exported_sections: ["general", "network"],
    sections: [
      { id: "general", label: "通用设置", included: true, secret_hints: ["API 密钥"] },
      { id: "network", label: "网络配置", included: false, secret_hints: [] },
    ],
  });
  mocks.import.mockResolvedValue({ mode: "merge", sections: ["general"], message: "导入完成" });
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

it("invalidates the preview when its password changes and names the selected import consequence", async () => {
  const user = userEvent.setup();
  renderPage();
  await preparePreview(user);

  expect(screen.getByRole("button", { name: "确认合并导入" })).toBeEnabled();
  await user.click(screen.getByRole("radio", { name: /^覆盖/ }));
  expect(screen.getByRole("button", { name: "确认覆盖导入" })).toBeEnabled();

  await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "-changed");
  expect(screen.queryByText("来源版本：3.0.0")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /确认.*导入/ })).not.toBeInTheDocument();
});

it("locks the file and password while a preview is being decoded", async () => {
  let resolvePreview!: (value: Awaited<ReturnType<typeof mocks.preview>>) => void;
  const pending = new Promise((resolve) => {
    resolvePreview = resolve;
  });
  mocks.preview.mockImplementation(() => {
    mocks.previewPending = true;
    return pending.finally(() => {
      mocks.previewPending = false;
    });
  });

  const user = userEvent.setup();
  renderPage();
  await user.click(screen.getByRole("button", { name: "选择文件" }));
  const password = screen.getAllByLabelText("备份密码", { selector: "input" })[1];
  await user.type(password, "backup-password");
  await user.click(screen.getByRole("button", { name: "预览备份" }));

  await waitFor(() => {
    expect(screen.getByRole("button", { name: "选择文件" })).toBeDisabled();
    expect(password).toBeDisabled();
  });
  expect(screen.queryByRole("button", { name: /确认.*导入/ })).not.toBeInTheDocument();

  resolvePreview({
    format_version: 1,
    app_version: "3.0.0",
    created_at: "2026-09-29T00:00:00Z",
    machine_hint: "工作站",
    exported_sections: ["general"],
    sections: [{ id: "general", label: "通用设置", included: true, secret_hints: [] }],
  });
  await screen.findByText("来源版本：3.0.0");
  expect(screen.getByRole("button", { name: "选择文件" })).toBeEnabled();
  expect(password).toBeEnabled();
});
