/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded credential list is focusable for keyboard scrolling. */
import { useRef, useState } from "react";
import { useLatestTask } from "@/hooks/useLatestTask";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { save } from "@tauri-apps/plugin-dialog";
import { Download, RefreshCw } from "@/components/ui/fluent-icons";
import { toast } from "@/lib/toast";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useCredentialStatusQuery, useHealthStatusQuery } from "@/hooks/useSystemQueries";
import { exportDiagnosticBundle } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

function checkBadge(status: string) {
  if (status === "ok") return "success" as const;
  if (status === "error") return "destructive" as const;
  if (status === "warn") return "warning" as const;
  return "secondary" as const;
}

function checkLabel(status: string) {
  if (status === "ok") return "正常";
  if (status === "error") return "异常";
  if (status === "warn") return "需要注意";
  if (status === "idle") return "未启用";
  return "状态未知";
}

export default function HealthCheckSettings() {
  const { data, isLoading, isError, error, refetch, isFetching } = useHealthStatusQuery();
  const creds = useCredentialStatusQuery();
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const { begin } = useLatestTask();
  useDesktopTask(exporting);

  const handleExport = async () => {
    if (exportingRef.current) return;
    if (!isTauriRuntime()) {
      toast.error("诊断包导出仅在桌面端可用");
      return;
    }
    exportingRef.current = true;
    const signal = begin();
    setExporting(true);
    try {
      const path = await save({
        defaultPath: `lml-tool-diagnostic-${new Date().toISOString().slice(0, 10)}.zip`,
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      });
      signal.throwIfAborted();
      if (!path) return;
      const out = await exportDiagnosticBundle(path);
      signal.throwIfAborted();
      toast.success(`诊断包已导出：${out}`);
    } catch (e) {
      if (!signal.aborted) toast.error(String(e));
    } finally {
      exportingRef.current = false;
      if (!signal.aborted) setExporting(false);
    }
  };

  if (isLoading) return <SettingsFormSkeleton />;
  if (isError || !data) {
    return <QueryErrorState title="健康检查失败" error={error} onRetry={() => refetch()} />;
  }

  return (
    <div>
      <ToolPageHead
        headingLevel={2}
        title="健康检查"
        help="导出前脱敏；诊断包含配置、凭据、MCP 与网络连通检查结果。"
        actions={
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={isFetching} onClick={() => refetch()}>
              <RefreshCw className={`mr-1.5 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
              刷新
            </Button>
            <Button type="button" size="sm" disabled={exporting} onClick={() => void handleExport()}>
              {exporting ? <Spinner size="sm" /> : <Download className="mr-1.5 h-4 w-4" />}
              导出诊断包
            </Button>
          </div>
        }
      />

      {exporting && (
        <p role="status" className="text-muted-foreground mb-4 text-xs">
          等待保存位置或正在打包诊断数据…
        </p>
      )}

      <SettingsSection title="概览" note={`应用 v${data.app_version}`}>
        <dl className="responsive-fields gap-3">
          <div>
            <dt className="text-muted-foreground text-xs">配置目录</dt>
            <dd className="font-mono text-sm break-all">{data.config_dir}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">关闭行为</dt>
            <dd className="text-sm">{data.close_behavior === "to_tray" ? "最小化到托盘" : "退出应用"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">凭据管理器</dt>
            <dd className="text-sm">
              {data.credential_manager}（{data.credential_keys_stored}/{data.credential_keys_total} 已存储）
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">EC2 租户</dt>
            <dd className="text-sm">{data.ec2_tenant_count} 个</dd>
          </div>
        </dl>
      </SettingsSection>

      <div className="mt-4">
        <SettingsSection title="检查项">
          <ul className="space-y-2">
            {data.checks.map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 rounded-lg border px-3 py-2">
                <div>
                  <p className="text-sm font-medium">{c.label}</p>
                  <p className="text-muted-foreground text-xs">{c.detail}</p>
                </div>
                {c.status === "ok" ? (
                  <span
                    aria-label={`${c.label}：${checkLabel(c.status)}`}
                    className="text-muted-foreground shrink-0 text-xs"
                  >
                    {checkLabel(c.status)}
                  </span>
                ) : (
                  <Badge aria-label={`${c.label}：${checkLabel(c.status)}`} variant={checkBadge(c.status)}>
                    {checkLabel(c.status)}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        </SettingsSection>
      </div>

      {!creds.isLoading && (creds.data?.length ?? 0) > 0 && (
        <div className="mt-4">
          <SettingsSection title="凭据项状态" note="敏感值存于 Windows 凭据管理器，此处只显示是否已存储。">
            <div
              role="region"
              aria-label="凭据项状态列表，可键盘滚动"
              tabIndex={0}
              className="focus-windows max-h-64 overflow-y-auto rounded-lg border p-2"
            >
              <ul className="space-y-1">
                {creds.data!.map((c) => (
                  <li key={c.key} className="flex min-w-0 items-start justify-between gap-2 px-2 py-1 text-sm">
                    <span className="min-w-0 break-all">{c.label}</span>
                    <Badge className="shrink-0" variant={c.stored ? "success" : "outline"}>
                      {c.stored ? "已存储" : "未存储"}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          </SettingsSection>
        </div>
      )}
    </div>
  );
}
