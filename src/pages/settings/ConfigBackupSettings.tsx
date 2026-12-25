import { useCallback, useMemo, useState } from "react";
import { useTheme } from "next-themes";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Copy, Download, Eye, Upload } from "@/components/ui/fluent-icons";
import { toast } from "@/lib/toast";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useModals } from "@/components/layout/ConfirmProvider";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { RadioOptionGroup } from "@/components/settings/RadioOptionGroup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { useConfigBackupSectionsQuery } from "@/hooks/useQueries";
import {
  useExportConfigBackupMutation,
  useImportConfigBackupMutation,
  usePreviewConfigBackupMutation,
} from "@/hooks/useMutations";
import type { BackupPreviewDto, ImportBackupResultDto } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { applyImportedFrontendPrefs, collectBackupFrontendPrefs } from "@/lib/backup-frontend-prefs";

type ImportMode = "merge" | "replace";

interface ImportResultView {
  message: string;
  backupPath: string | null;
  frontendPrefsCount: number;
  themeMode: string | null;
}

/**
 * 把导入结果中的前端偏好写回 localStorage，并同步 next-themes 的实时主题状态。
 * 返回应传给 next-themes setTheme 的目标主题（无同步需求时为 null）。
 */
function applyBackupResultPrefs(result: ImportBackupResultDto, mode: ImportMode): string | null {
  const prefs = result.imported_frontend_prefs ?? {};
  if (Object.keys(prefs).length === 0 && !result.imported_theme_mode) return null;
  applyImportedFrontendPrefs(mode, prefs, result.imported_theme_mode ?? undefined);
  const themeKey = "lml-tool-theme";
  const explicitTheme = prefs[themeKey];
  const importedThemeMode = result.imported_theme_mode;
  if (typeof explicitTheme === "string" && explicitTheme.length > 0) return explicitTheme;
  if (importedThemeMode === "light" || importedThemeMode === "dark" || importedThemeMode === "system") {
    return importedThemeMode;
  }
  return null;
}

const PRE_IMPORT_BACKUP_HINT = "%USERPROFILE%\\.lml-tool\\backups";

function resolvePath(pathOrRef: string | { path?: string } | null | undefined): string {
  if (typeof pathOrRef === "string") return pathOrRef;
  if (pathOrRef && typeof pathOrRef === "object" && pathOrRef.path != null) return String(pathOrRef.path);
  return String(pathOrRef ?? "");
}

export default function ConfigBackupSettings() {
  const { data: sections = [], isLoading, isError, error, refetch } = useConfigBackupSectionsQuery();
  const exportBackup = useExportConfigBackupMutation();
  const previewBackup = usePreviewConfigBackupMutation();
  const importBackup = useImportConfigBackupMutation();
  // next-themes 在无 ThemeProvider 时（如单测直接渲染本组件）返回 no-op setTheme，不会抛错。
  const { setTheme } = useTheme();

  const [exportSections, setExportSections] = useState<Set<string>>(
    () => new Set(sections.map((section) => section.id)),
  );
  const [importSections, setImportSections] = useState<Set<string>>(new Set());
  const [exportPassword, setExportPassword] = useState("");
  const [exportPasswordConfirm, setExportPasswordConfirm] = useState("");
  const [importPath, setImportPath] = useState("");
  const [importPassword, setImportPassword] = useState("");
  const [importMode, setImportMode] = useState<ImportMode>("merge");
  const [preview, setPreview] = useState<BackupPreviewDto | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportResultView | null>(null);
  const [backupCopied, setBackupCopied] = useState(false);

  const sectionKey = sections.map((section) => section.id).join("\0");
  const [previousSections, setPreviousSections] = useState(sectionKey);
  if (previousSections !== sectionKey) {
    setPreviousSections(sectionKey);
    if (sections.length > 0) {
      setExportSections(new Set(sections.map((r) => r.id)));
    }
  }

  const exportReady = useMemo(
    () => exportSections.size > 0 && exportPassword.length > 0 && exportPassword === exportPasswordConfirm,
    [exportSections.size, exportPassword, exportPasswordConfirm],
  );

  const toggleExportSection = useCallback((id: string, checked: boolean) => {
    setExportSections((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const toggleImportSection = useCallback((id: string, checked: boolean) => {
    setImportSections((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const handleExport = useCallback(async () => {
    if (!isTauriRuntime()) {
      toast.error("请在桌面应用中使用备份功能");
      return;
    }
    if (!exportReady) return;

    setExporting(true);
    setExportStatus("请选择保存位置…");
    try {
      let picked: string | { path?: string } | null = null;
      try {
        picked = await saveDialog({
          title: "导出配置备份",
          defaultPath: `lml-tool-backup-${new Date().toISOString().slice(0, 10)}.lml-backup`,
          filters: [{ name: "lml-tool 备份", extensions: ["lml-backup"] }],
        });
      } catch (e) {
        toast.error(`无法打开保存对话框：${String(e)}`);
        return;
      }

      const path = resolvePath(picked);
      if (!path) return;

      setExportStatus("正在加载密钥并加密配置…");
      const frontendPrefs = exportSections.has("ui_preferences") ? collectBackupFrontendPrefs() : undefined;
      await exportBackup.mutateAsync({
        path,
        password: exportPassword,
        sections: Array.from(exportSections),
        frontend_prefs: frontendPrefs,
      });
      toast.success("配置备份已导出");
    } catch (e) {
      toast.error(String(e));
    } finally {
      setExporting(false);
      setExportStatus(null);
    }
  }, [exportReady, exportPassword, exportSections, exportBackup]);

  const handlePickImportFile = useCallback(async () => {
    if (!isTauriRuntime()) {
      toast.error("请在桌面应用中使用备份功能");
      return;
    }
    const picked = await openDialog({
      title: "选择配置备份文件",
      multiple: false,
      filters: [{ name: "lml-tool 备份", extensions: ["lml-backup"] }],
    });
    const path = resolvePath(picked);
    if (!path) return;
    setImportPath(path);
    setPreview(null);
    setImportSections(new Set());
    setImportResult(null);
    setBackupCopied(false);
  }, []);

  const handlePreview = useCallback(async () => {
    if (!importPath || !importPassword) {
      toast.error("请选择备份文件并输入密码");
      return;
    }
    setPreview(null);
    setImportSections(new Set());
    setImportResult(null);
    try {
      const data = await previewBackup.mutateAsync({ path: importPath, password: importPassword });
      setPreview(data);
      const included = data.sections.filter((s) => s.included).map((s) => s.id);
      setImportSections(new Set(included));
    } catch (e) {
      setPreview(null);
      toast.error(String(e));
    }
  }, [importPath, importPassword, previewBackup]);

  const handleImport = useCallback(async () => {
    if (!importPath || !importPassword) {
      toast.error("请选择备份文件并输入密码");
      return;
    }
    if (!preview) {
      toast.error("请先预览备份内容");
      return;
    }
    try {
      const result = await importBackup.mutateAsync({
        path: importPath,
        password: importPassword,
        mode: importMode,
        sections: Array.from(importSections),
      });
      const nextTheme = applyBackupResultPrefs(result, importMode);
      if (nextTheme) setTheme(nextTheme);
      toast.success(result.message);
      setImportResult({
        message: result.message,
        backupPath: result.pre_import_backup ?? null,
        frontendPrefsCount: Object.keys(result.imported_frontend_prefs ?? {}).length,
        themeMode: result.imported_theme_mode ?? null,
      });
      setBackupCopied(false);
    } catch (e) {
      toast.error(String(e));
    }
  }, [importPath, importPassword, importMode, importSections, preview, importBackup, setTheme]);

  const copyBackupPath = useCallback(async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      setBackupCopied(true);
    } catch {
      toast.error("复制失败，请手动选择路径。");
    }
  }, []);

  if (isLoading) {
    return (
      <>
        <ToolPageHead title="备份与恢复" />
        <SettingsFormSkeleton />
      </>
    );
  }

  return (
    <>
      <ToolPageHead title="备份与恢复" />

      <div className="responsive-panels items-start gap-4">
        <SettingsSection title="导出备份" hint="备份含凭据管理器中的完整密钥，需要密码才能还原。">
          {isError ? (
            <QueryErrorState title="加载备份配置失败" error={error} onRetry={() => void refetch()} />
          ) : sections.length === 0 ? (
            <p className="text-muted-foreground text-sm">没有可导出的配置段。</p>
          ) : (
            <>
              <div className="space-y-3">
                <Label>包含配置段</Label>
                <div className="responsive-fields gap-2">
                  {sections.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={exportSections.has(s.id)}
                        onCheckedChange={(checked) => toggleExportSection(s.id, checked === true)}
                        aria-label={s.label}
                      />
                      {s.label}
                    </label>
                  ))}
                </div>
              </div>
              <div className="responsive-fields">
                <div className="space-y-2">
                  <Label htmlFor="export-password">备份密码</Label>
                  <Input
                    id="export-password"
                    type="password"
                    autoComplete="new-password"
                    value={exportPassword}
                    onChange={(e) => setExportPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="export-password-confirm">确认密码</Label>
                  <Input
                    id="export-password-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={exportPasswordConfirm}
                    onChange={(e) => setExportPasswordConfirm(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Button type="button" disabled={!exportReady || exporting} onClick={() => void handleExport()}>
                  {exporting ? <Spinner size="sm" className="mr-2" /> : <Download className="mr-2 h-4 w-4" />}
                  {exporting ? "导出中…" : "导出 .lml-backup"}
                </Button>
                {exportStatus ? (
                  <p className="text-muted-foreground text-sm" role="status" aria-live="polite">
                    {exportStatus}
                  </p>
                ) : null}
              </div>
            </>
          )}
        </SettingsSection>

        <SettingsSection
          title="导入备份"
          hint="默认合并模式仅覆盖所选配置段；导入前自动在当前配置目录的 backups/ 保存一份加密备份。"
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <Label>备份文件</Label>
              <Input readOnly value={importPath} placeholder="尚未选择文件" />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={previewBackup.isPending || importBackup.isPending}
              onClick={() => void handlePickImportFile()}
            >
              选择文件
            </Button>
          </div>
          <div className="space-y-2">
            <Label htmlFor="import-password">备份密码</Label>
            <Input
              id="import-password"
              type="password"
              autoComplete="current-password"
              value={importPassword}
              disabled={previewBackup.isPending || importBackup.isPending}
              onChange={(e) => {
                setImportPassword(e.target.value);
                setPreview(null);
                setImportSections(new Set());
                setImportResult(null);
                setBackupCopied(false);
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!importPath || !importPassword || previewBackup.isPending}
              onClick={() => void handlePreview()}
            >
              {previewBackup.isPending ? <Spinner size="sm" className="mr-2" /> : <Eye className="mr-2 h-4 w-4" />}
              {previewBackup.isPending ? "解析中…" : "预览备份"}
            </Button>
            {previewBackup.isPending ? (
              <p className="text-muted-foreground text-sm" role="status" aria-live="polite">
                正在解密并解析备份文件…
              </p>
            ) : null}
          </div>

          {preview ? (
            <div className="bg-muted/30 space-y-4 rounded-md border p-4 text-sm">
              <div className="text-muted-foreground grid gap-1">
                <div>创建时间：{preview.created_at || "—"}</div>
                <div>来源版本：{preview.app_version || "—"}</div>
                <div>来源机器：{preview.machine_hint || "—"}</div>
              </div>
              <div className="space-y-2">
                <Label>导入配置段</Label>
                <div className="grid gap-2">
                  {preview.sections
                    .filter((s) => s.included)
                    .map((s) => (
                      <div key={s.id} className="bg-background rounded border p-3">
                        <label className="flex items-center gap-2 font-medium">
                          <Checkbox
                            checked={importSections.has(s.id)}
                            disabled={importBackup.isPending}
                            onCheckedChange={(checked) => toggleImportSection(s.id, checked === true)}
                            aria-label={s.label}
                          />
                          {s.label}
                        </label>
                        {s.secret_hints.length > 0 ? (
                          <ul className="text-muted-foreground mt-2 list-inside list-disc text-xs">
                            {s.secret_hints.map((h) => (
                              <li key={h}>{h}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ))}
                </div>
              </div>
              <RadioOptionGroup<ImportMode>
                name="import-mode"
                aria-label="导入模式"
                value={importMode}
                disabled={importBackup.isPending}
                onChange={setImportMode}
                options={[
                  {
                    value: "merge",
                    label: "合并（推荐）",
                    description: "保留未导入的配置段，仅覆盖所选段。",
                  },
                  {
                    value: "replace",
                    label: "覆盖",
                    description: "仅保留所选段，其余配置将被清空。",
                  },
                ]}
              />
              <ImportConfirmButton
                preview={preview}
                selectedSections={importSections}
                mode={importMode}
                disabled={importSections.size === 0 || previewBackup.isPending || importBackup.isPending}
                pending={importBackup.isPending}
                onImport={() => void handleImport()}
              />
              {importBackup.isPending ? (
                <p className="text-muted-foreground text-sm" role="status" aria-live="polite">
                  正在写入配置并同步密钥…
                </p>
              ) : null}
            </div>
          ) : null}
          {importResult ? (
            <div className="bg-muted/30 space-y-3 rounded-md border p-4 text-sm" role="status" aria-live="polite">
              <p className="font-medium">{importResult.message}</p>
              {importResult.frontendPrefsCount > 0 || importResult.themeMode ? (
                <p className="text-muted-foreground">
                  {importResult.frontendPrefsCount > 0
                    ? `已同步 ${importResult.frontendPrefsCount} 项前端偏好到本机`
                    : "已同步主题设置到本机"}
                  {importResult.themeMode ? `（主题：${importResult.themeMode}）` : ""}
                </p>
              ) : null}
              {importResult.backupPath ? (
                <div className="space-y-2">
                  <p className="text-muted-foreground">导入前的自动备份</p>
                  <div className="flex items-start gap-2">
                    <code className="min-w-0 flex-1 break-all">{importResult.backupPath}</code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => importResult.backupPath && void copyBackupPath(importResult.backupPath)}
                    >
                      <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      {backupCopied ? "已复制" : "复制路径"}
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground">本次导入前没有可备份的配置文件。</p>
              )}
            </div>
          ) : null}
        </SettingsSection>
      </div>
    </>
  );
}

function ImportConfirmButton({
  preview,
  selectedSections,
  mode,
  disabled,
  pending,
  onImport,
}: {
  preview: BackupPreviewDto;
  selectedSections: ReadonlySet<string>;
  mode: ImportMode;
  disabled: boolean;
  pending: boolean;
  onImport: () => void;
}) {
  const { showConfirm } = useModals();
  const handleClick = async () => {
    if (mode === "replace") {
      const kept = preview.sections
        .filter((section) => selectedSections.has(section.id))
        .map((section) => section.label);
      const cleared = preview.sections
        .filter((section) => !selectedSections.has(section.id))
        .map((section) => section.label);
      const confirmed = await showConfirm(
        "覆盖导入配置",
        [
          "将用备份中的 " + kept.length + " 个配置段替换当前配置：" + kept.join("、") + "。",
          cleared.length > 0
            ? "以下 " + cleared.length + " 个配置段将被清空：" + cleared.join("、") + "。"
            : "未选中的配置段将被清空。",
          "导入前会先把当前配置自动备份到 " + PRE_IMPORT_BACKUP_HINT + "。",
        ].join("\n"),
        { danger: true, confirmText: "覆盖导入" },
      );
      if (!confirmed) return;
    }
    onImport();
  };

  return (
    <Button type="button" disabled={disabled} onClick={() => void handleClick()}>
      {pending ? <Spinner size="sm" className="mr-2" /> : <Upload className="mr-2 h-4 w-4" />}
      {pending ? "导入中…" : mode === "replace" ? "确认覆盖导入" : "确认合并导入"}
    </Button>
  );
}
