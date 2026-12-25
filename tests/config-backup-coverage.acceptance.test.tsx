import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import ConfigBackupSettings from "@/pages/settings/ConfigBackupSettings";

/**
 * 黑盒验收测试：配置备份导出覆盖面补齐与合并/体积对称性设计契约（rev 2）。
 * - AC-03 ui_preferences 往返（导出采集白名单、导入按模式写回、白名单外键不受影响）
 * - AC-04 theme_mode 与 lml-tool-theme 冲突修复
 * - AC-06 frontend_prefs 的 Merge 递归深合并（前端部分）
 *
 * 只通过真实 ConfigBackupSettings + localStorage + mock invoke 驱动，
 * 不依赖尚未创建的新 helper 文件名。
 */

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
  exportBackup: vi.fn(),
  preview: vi.fn(),
  importBackup: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open, save: mocks.save }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: () => true }));
vi.mock("@/hooks/useQueries", () => ({ useConfigBackupSectionsQuery: mocks.query }));
vi.mock("@/hooks/useMutations", () => ({
  useExportConfigBackupMutation: () => ({ mutateAsync: mocks.exportBackup, isPending: false }),
  usePreviewConfigBackupMutation: () => ({ mutateAsync: mocks.preview, isPending: false }),
  useImportConfigBackupMutation: () => ({ mutateAsync: mocks.importBackup, isPending: false }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const WHITELIST = [
  "lml-tool-enabled-tools",
  "lml-pinned-tools",
  "lml-always-show-table-actions",
  "lml-tool-theme",
  "lml-windows-accent",
  "lml-tool-todo-inbox",
  "doc-lint-disabled-rules",
  "doc-lint-rule-presets",
  "doc-lint-unified-fonts",
  "lml-tool.image-gen.models.v1",
  "lml-nlp-source",
  "model-memory:params",
];

function resetLocalStorage() {
  window.localStorage.clear();
}

describe("配置备份验收（AC-03 / AC-04）", () => {
  beforeEach(() => {
    resetLocalStorage();
    mocks.query.mockReturnValue({
      data: [
        { id: "general", label: "通用设置" },
        { id: "ui_preferences", label: "界面与工具偏好" },
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
    mocks.save.mockResolvedValue("C:\\backups\\ac.lml-backup");
    mocks.open.mockResolvedValue("C:\\backups\\ac.lml-backup");
    mocks.exportBackup.mockResolvedValue(undefined);
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["general", "ui_preferences"],
      pre_import_backup: null,
      message: "导入完成",
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    resetLocalStorage();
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

  async function fillExportPassword(user: ReturnType<typeof userEvent.setup>) {
    const exportInputs = screen.getAllByLabelText("备份密码", { selector: "input" });
    await user.type(exportInputs[0], "backup-pw");
    await user.type(screen.getByLabelText("确认密码"), "backup-pw");
  }

  it("AC-03 导出调用 export_config_backup 时携带白名单内已存在的 localStorage 键，不携带白名单外键", async () => {
    window.localStorage.setItem("lml-tool-enabled-tools", JSON.stringify(["a", "b"]));
    window.localStorage.setItem("lml-tool-theme", "dark");
    window.localStorage.setItem("lml-tool-temp-history", "transient");
    window.localStorage.setItem("lml-tool-panel-widths", "12,34");

    const user = userEvent.setup();
    renderPage();
    await fillExportPassword(user);
    await user.click(screen.getByRole("button", { name: "导出 .lml-backup" }));

    await vi.waitFor(() => expect(mocks.exportBackup).toHaveBeenCalled());
    const args = mocks.exportBackup.mock.calls[0][0];
    expect(args.path).toBe("C:\\backups\\ac.lml-backup");
    expect(args.password).toBe("backup-pw");
    expect(args.sections).toContain("ui_preferences");
    // 新增前端偏好载荷：frontend_prefs 为已存在白名单键的映射。
    const prefs = args.frontend_prefs ?? args.frontendPrefs;
    expect(prefs, "导出参数必须携带 frontend_prefs").toBeTruthy();
    expect(Object.keys(prefs)).toEqual(expect.arrayContaining(["lml-tool-enabled-tools", "lml-tool-theme"]));
    expect(prefs).not.toHaveProperty("lml-tool-temp-history");
    expect(prefs).not.toHaveProperty("lml-tool-panel-widths");
    for (const key of Object.keys(prefs)) {
      expect(WHITELIST).toContain(key);
    }
  });

  it("AC-03 导入（Merge）按 imported_frontend_prefs 写回 localStorage，白名单外键不受影响", async () => {
    window.localStorage.setItem("lml-tool-temp-history", "keep-me");
    mocks.preview.mockResolvedValue({
      format_version: 2,
      app_version: "3.2.0",
      created_at: "2026-12-24T00:00:00Z",
      machine_hint: "test",
      exported_sections: ["general", "ui_preferences"],
      sections: [
        { id: "general", label: "通用设置", included: true, secret_hints: [] },
        { id: "ui_preferences", label: "界面与工具偏好", included: true, secret_hints: [] },
      ],
    });
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["general", "ui_preferences"],
      pre_import_backup: null,
      message: "导入完成",
      imported_frontend_prefs: {
        "lml-tool-theme": "dark",
        "lml-tool-enabled-tools": JSON.stringify(["x"]),
      },
      imported_theme_mode: "dark",
    });

    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-pw");
    await user.click(screen.getByRole("button", { name: "预览备份" }));
    await screen.findByText("来源版本：3.2.0");
    await user.click(screen.getByRole("button", { name: "确认合并导入" }));

    await vi.waitFor(() => expect(mocks.importBackup).toHaveBeenCalled());
    await vi.waitFor(() => {
      expect(window.localStorage.getItem("lml-tool-theme")).toBe("dark");
      expect(window.localStorage.getItem("lml-tool-enabled-tools")).toBe(JSON.stringify(["x"]));
    });
    expect(window.localStorage.getItem("lml-tool-temp-history")).toBe("keep-me");
  });

  it("AC-03/06 Merge 模式保留备份中不存在的本地白名单键，JSON 对象递归深合并，数组/标量整体替换", async () => {
    window.localStorage.setItem(
      "lml-tool-enabled-tools",
      JSON.stringify({ a: 1, nested: { x: 10, y: 20 }, arr: [1, 2], scalar: "old" }),
    );
    window.localStorage.setItem("lml-tool-todo-inbox", "local-only");

    mocks.preview.mockResolvedValue({
      format_version: 2,
      app_version: "3.2.0",
      created_at: "2026-12-24T00:00:00Z",
      machine_hint: "test",
      exported_sections: ["ui_preferences"],
      sections: [{ id: "ui_preferences", label: "界面与工具偏好", included: true, secret_hints: [] }],
    });
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["ui_preferences"],
      pre_import_backup: null,
      message: "导入完成",
      imported_frontend_prefs: {
        "lml-tool-enabled-tools": JSON.stringify({
          b: 99,
          nested: { y: 200, z: 300 },
          arr: [3],
          scalar: "new",
        }),
      },
    });

    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-pw");
    await user.click(screen.getByRole("button", { name: "预览备份" }));
    await screen.findByText("来源版本：3.2.0");
    await user.click(screen.getByRole("button", { name: "确认合并导入" }));

    await vi.waitFor(() => {
      const merged = JSON.parse(window.localStorage.getItem("lml-tool-enabled-tools") ?? "{}");
      expect(merged.a).toBe(1);
      expect(merged.b).toBe(99);
      expect(merged.nested.x).toBe(10);
      expect(merged.nested.y).toBe(200);
      expect(merged.nested.z).toBe(300);
      expect(merged.arr).toEqual([3]);
      expect(merged.scalar).toBe("new");
    });
    expect(window.localStorage.getItem("lml-tool-todo-inbox")).toBe("local-only");
  });

  it("AC-03 Replace 模式移除备份中不存在的白名单键，白名单外键保留", async () => {
    window.localStorage.setItem("lml-tool-todo-inbox", "stale-whitelist-key");
    window.localStorage.setItem("lml-tool-temp-history", "outside-whitelist");

    mocks.preview.mockResolvedValue({
      format_version: 2,
      app_version: "3.2.0",
      created_at: "2026-12-24T00:00:00Z",
      machine_hint: "test",
      exported_sections: ["ui_preferences"],
      sections: [{ id: "ui_preferences", label: "界面与工具偏好", included: true, secret_hints: [] }],
    });
    mocks.importBackup.mockResolvedValue({
      mode: "replace",
      sections: ["ui_preferences"],
      pre_import_backup: null,
      message: "导入完成",
      imported_frontend_prefs: { "lml-tool-theme": "light" },
    });

    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-pw");
    await user.click(screen.getByRole("button", { name: "预览备份" }));
    await screen.findByText("来源版本：3.2.0");
    await user.click(screen.getByRole("radio", { name: /^覆盖/ }));
    await user.click(screen.getByRole("button", { name: "确认覆盖导入" }));
    // 覆盖模式弹出确认框，确认后执行导入。
    const confirm = await screen.findByRole("button", { name: "覆盖导入" });
    await user.click(confirm);

    await vi.waitFor(() => {
      expect(window.localStorage.getItem("lml-tool-theme")).toBe("light");
      expect(window.localStorage.getItem("lml-tool-todo-inbox")).toBeNull();
    });
    expect(window.localStorage.getItem("lml-tool-temp-history")).toBe("outside-whitelist");
  });

  it("AC-04 导入 general.theme_mode 且 ui_preferences 未携带不同 lml-tool-theme 时同步 localStorage 主题", async () => {
    window.localStorage.setItem("lml-tool-theme", "light");
    mocks.preview.mockResolvedValue({
      format_version: 2,
      app_version: "3.2.0",
      created_at: "2026-12-24T00:00:00Z",
      machine_hint: "test",
      exported_sections: ["general"],
      sections: [{ id: "general", label: "通用设置", included: true, secret_hints: [] }],
    });
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["general"],
      pre_import_backup: null,
      message: "导入完成",
      imported_theme_mode: "dark",
    });

    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-pw");
    await user.click(screen.getByRole("button", { name: "预览备份" }));
    await screen.findByText("来源版本：3.2.0");
    await user.click(screen.getByRole("button", { name: "确认合并导入" }));

    await vi.waitFor(() => {
      expect(mocks.importBackup).toHaveBeenCalled();
      expect(window.localStorage.getItem("lml-tool-theme")).toBe("dark");
    });
  });

  it("AC-04 ui_preferences 显式携带不同 lml-tool-theme 时尊重显式值", async () => {
    window.localStorage.setItem("lml-tool-theme", "light");
    mocks.preview.mockResolvedValue({
      format_version: 2,
      app_version: "3.2.0",
      created_at: "2026-12-24T00:00:00Z",
      machine_hint: "test",
      exported_sections: ["general", "ui_preferences"],
      sections: [
        { id: "general", label: "通用设置", included: true, secret_hints: [] },
        { id: "ui_preferences", label: "界面与工具偏好", included: true, secret_hints: [] },
      ],
    });
    mocks.importBackup.mockResolvedValue({
      mode: "merge",
      sections: ["general", "ui_preferences"],
      pre_import_backup: null,
      message: "导入完成",
      imported_theme_mode: "dark",
      imported_frontend_prefs: { "lml-tool-theme": "system" },
    });

    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.type(screen.getAllByLabelText("备份密码", { selector: "input" })[1], "backup-pw");
    await user.click(screen.getByRole("button", { name: "预览备份" }));
    await screen.findByText("来源版本：3.2.0");
    await user.click(screen.getByRole("button", { name: "确认合并导入" }));

    await vi.waitFor(() => {
      expect(mocks.importBackup).toHaveBeenCalled();
      expect(window.localStorage.getItem("lml-tool-theme")).toBe("system");
    });
  });
});
