import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import { latestVersion, managerFor, providerFor, versionRows } from "@/components/development/workbench-model";
import { providersForTool } from "@/lib/development-workbench";
import { parseVersionRows, versionActions, type ManagedVersion } from "@/lib/development-versions";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchFact, WorkbenchOperation, WorkbenchPlan, WorkbenchTool } from "@/lib/generated/specta-bindings";

/** 面板与详情共用的版本状态：同一份推导、同一套预览确认流程。 */
export interface PendingVersionAction {
  operation: string;
  version: string;
}

export function useToolVersions({
  tool,
  tools,
  facts,
  running,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  running: boolean;
}) {
  const client = useQueryClient();
  const provider = providerFor(tool, tools);
  const manager = managerFor(tool, tools);
  const winget = tools.find((item) => item.id === "winget");
  const managerReady = provider === "winget" ? winget?.status === "ready" : !!manager && manager.status === "ready";
  const [scope, setScope] = useState("user");
  const [versions, setVersions] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<PendingVersionAction | null>(null);
  const [plan, setPlan] = useState<WorkbenchPlan | null>(null);
  const installation = useQuery({
    queryKey: [...developmentKeys.installations, tool.id, scope],
    queryFn: () => api.checkDevelopmentInstallation(tool.id, scope),
    enabled: provider === "winget" && managerReady && !running,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const check =
    provider === "winget" && !installation.isFetching && !installation.isError ? installation.data : undefined;
  const scopeLabel = scope === "user" ? "当前用户" : "计算机";
  const confirmed =
    check?.status === "verified"
      ? check.versions.map((version) => ({ version, label: "WinGet 已登记 · " + scopeLabel }))
      : [];
  const available =
    versions === null
      ? []
      : parseVersionRows(provider, provider === "rustup" ? "stable\nbeta\nnightly" : versions, false);
  const detectedLabel =
    provider === "winget"
      ? !managerReady
        ? "本机检测到 · WinGet 不可用"
        : installation.isFetching
          ? "本机检测到 · 核验中"
          : installation.isError
            ? "本机检测到 · 核验失败"
            : check?.status === "unparsed"
              ? "本机检测到 · 记录无法识别"
              : check
                ? "本机检测到 · 作用域内无登记"
                : "本机检测到"
      : undefined;
  const rows = versionRows({
    provider,
    tool,
    facts,
    confirmed,
    detectedLabel,
    available: versions === null ? [] : available,
  });
  const installable = rows.installable;
  const wingetVerified = check?.status === "verified";
  const missing = rows.rows.length === 0;
  const supported = providersForTool(tool.id).flatMap((item) => item.operations);

  function actionsFor(row: ManagedVersion) {
    let actions = versionActions(provider, row, supported);
    // WinGet 的升级与移除要有该作用域的安装记录作依据；核验未通过时只放安装。
    if (provider === "winget" && check?.status !== "verified")
      actions = actions.filter((action) => action === "install");
    // 已经在本机的版本不再给安装或升级入口；单版本工具的升级走面板底部。
    if (row.installed || row.detected)
      actions = actions.filter((action) => action !== "install" && action !== "upgrade");
    // 当前使用的版本不需要再切换。
    if (row.active || row.default) actions = actions.filter((action) => action !== "use");
    return actions;
  }
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      setVersions(await api.listDevelopmentVersions(tool.id, provider));
    } catch (cause) {
      setError(String(cause).trim() || "查询可用版本失败，管理器没有返回可读原因。");
    } finally {
      setBusy(false);
    }
  }
  async function act(operation: string, version: string) {
    setError("");
    setPending({ operation, version });
    setPlan(null);
    setBusy(true);
    try {
      setPlan(
        await api.previewDevelopmentAction({
          tool: tool.id,
          provider,
          operation,
          version,
          scope: provider === "winget" ? scope : "user",
        }),
      );
    } catch (cause) {
      setError(String(cause));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }
  /** 单版本工具没有候选列表：只取最高版本做一次升级预览。 */
  async function upgradeLatest() {
    setBusy(true);
    setError("");
    try {
      const output = await api.listDevelopmentVersions(tool.id, "winget");
      const latest = latestVersion(parseVersionRows("winget", output));
      if (!latest) throw new Error("WinGet 没有返回可安装的版本号。");
      await act(missing ? "install" : "upgrade", latest);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function run() {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      const operation = await api.startDevelopmentAction(plan.token);
      client.setQueryData<WorkbenchOperation[]>(developmentKeys.operations, (previous = []) => [
        operation,
        ...previous.filter((item) => item.id !== operation.id),
      ]);
      setPlan(null);
      setPending(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: developmentKeys.scan }),
        client.invalidateQueries({ queryKey: [...developmentKeys.installations, tool.id] }),
      ]);
    } catch (cause) {
      setError(String(cause));
      setPlan(null);
      setPending(null);
    } finally {
      setBusy(false);
    }
  }
  function dismiss() {
    setPlan(null);
    setPending(null);
  }
  return {
    provider,
    manager,
    managerReady,
    scope,
    setScope,
    scopeLabel,
    installation,
    check,
    versions,
    busy,
    error,
    setError,
    pending,
    plan,
    rows,
    installable,
    wingetVerified,
    missing,
    supported,
    actionsFor,
    refresh,
    act,
    upgradeLatest,
    run,
    dismiss,
  };
}
