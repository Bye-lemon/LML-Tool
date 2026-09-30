import { useCallback, useMemo, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, Eye, Upload } from "lucide-react";
import { toast } from "@/lib/toast";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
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
import type { BackupPreviewDto } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

type ImportMode = "merge" | "replace";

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
      await exportBackup.mutateAsync({
        path,
        password: exportPassword,
        sections: Array.from(exportSections),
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
  }, []);

  const handlePreview = useCallback(async () => {
    if (!importPath || !importPassword) {
      toast.error("请选择备份文件并输入密码");
      return;
    }
    setPreview(null);
    setImportSections(new Set());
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
      toast.success(result.message);
      if (result.pre_import_backup) {
        toast.info(`导入前已自动备份至：${result.pre_import_backup}`);
      }
    } catch (e) {
      toast.error(String(e));
    }
  }, [importPath, importPassword, importMode, importSections, preview, importBackup]);

  if (isLoading) {
    return (
      <>
        <ToolPageHead title="备份与恢复" lead="加密导出与导入 lml-tool 配置（含密钥）。" />
        <SettingsFormSkeleton />
      </>
    );
  }

  return (
    <>
      <ToolPageHead
        title="备份与恢复"
        lead="将配置（含凭据管理器中的密钥）导出为加密 .lml-backup 文件，或从备份合并/覆盖导入。"
      />

      <div className="responsive-panels items-start gap-6">
        <SettingsSection
          title="导出备份"
          hint="导出前会从凭据管理器加载完整密钥，备份文件使用 Argon2id + AES-256-GCM 加密。"
        >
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
          hint="默认合并模式：仅覆盖所选配置段。导入前会自动在 ~/.lml-tool/backups/ 保存一份当前配置的加密备份。"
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
              <Button
                type="button"
                disabled={!preview || importSections.size === 0 || previewBackup.isPending || importBackup.isPending}
                onClick={() => void handleImport()}
              >
                {importBackup.isPending ? <Spinner size="sm" className="mr-2" /> : <Upload className="mr-2 h-4 w-4" />}
                {importBackup.isPending ? "导入中…" : importMode === "replace" ? "确认覆盖导入" : "确认合并导入"}
              </Button>
              {importBackup.isPending ? (
                <p className="text-muted-foreground text-sm" role="status" aria-live="polite">
                  正在写入配置并同步密钥…
                </p>
              ) : null}
            </div>
          ) : null}
        </SettingsSection>
      </div>
    </>
  );
}
