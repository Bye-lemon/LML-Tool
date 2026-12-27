import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import ConfigBackupSettings from "@/pages/settings/ConfigBackupSettings";
import { __testing } from "@/lib/backup-frontend-prefs";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  open: vi.fn(),
  preview: vi.fn(),
  importBackup: vi.fn(),
  setTheme: vi.fn(),
}));

vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ setTheme: mocks.setTheme }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open, save: vi.fn() }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/hooks/useQueries", () => ({ useConfigBackupSectionsQuery: mocks.query }));
vi.mock("@/hooks/useMutations", () => ({
  useExportConfigBackupMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviewConfigBackupMutation: () => ({ mutateAsync: mocks.preview, isPending: false }),
  useImportConfigBackupMutation: () => ({ mutateAsync: mocks.importBackup, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

describe("AC-04 theme 同步与 system 解析", () => {
  beforeEach(() => {
    window.localStorage.clear();
    mocks.query.mockReturnValue({
      data: [{ id: "general", label: "通用设置" }],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    mocks.open.mockResolvedValue("C:\\backups\\theme.lml-backup");
    mocks.preview.mockResolvedValue({
      format_version: 2,
      app_version: "3.2.0",
      created_at: "2026-12-24T00:00:00Z",
      machine_hint: "test",
      exported_sections: ["general"],
      sections: [{ id: "general", label: "通用设置", included: true, secret_hints: [] }],
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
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

  async function importGeneral(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-pw");
    await user.click(screen.getByRole("button", { name: "预览备份" }));
    await screen.findByText("来源版本：3.2.0");
    await user.click(screen.getByRole("button", { name: "确认合并导入" }));
  }

  it("导入 imported_theme_mode 时调用 next-themes setTheme 同步实时主题状态", async () => {
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["general"],
      pre_import_backup: null,
      message: "导入完成",
      imported_theme_mode: "dark",
    });
    const user = userEvent.setup();
    renderPage();
    await importGeneral(user);
    await vi.waitFor(() => expect(mocks.setTheme).toHaveBeenCalled());
    expect(mocks.setTheme).toHaveBeenCalledWith("dark");
    expect(window.localStorage.getItem("lml-tool-theme")).toBe("dark");
  });

  it("导入 ui_preferences 显式主题时以显式值为准调用 setTheme", async () => {
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["ui_preferences"],
      pre_import_backup: null,
      message: "导入完成",
      imported_frontend_prefs: { "lml-tool-theme": "system" },
      imported_theme_mode: "dark",
    });
    const user = userEvent.setup();
    renderPage();
    await importGeneral(user);
    await vi.waitFor(() => expect(mocks.setTheme).toHaveBeenCalledWith("system"));
  });

  it("system 模式按 matchMedia 解析 data-theme，不硬编码 dark", () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: false }));
    __testing.notifyThemeChanged("system");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");

    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    __testing.notifyThemeChanged("system");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    vi.stubGlobal("matchMedia", undefined);
    __testing.notifyThemeChanged("system");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  it("resolveEffectiveTheme 对 light/dark 直接返回原值", () => {
    expect(__testing.resolveEffectiveTheme("light")).toBe("light");
    expect(__testing.resolveEffectiveTheme("dark")).toBe("dark");
  });
});
