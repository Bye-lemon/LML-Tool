import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { List, ArrowRight } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { STATE_COPY } from "@/lib/state-copy";
import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { ToolInstances } from "@/components/development/WorkbenchStatus";
import { VersionPicker } from "@/components/development/VersionPicker";
import { developmentKeys, useDevelopmentOperations } from "@/hooks/useDevelopmentWorkbench";
import {
  defaultProvider,
  isDevelopmentOperationActive,
  managerLabel,
  OPERATION_LABELS,
  OPERATION_STATES,
  providersForTool,
  toolVersion,
} from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";
import { installedVersionRows, parseVersionRows, versionActions } from "@/lib/development-versions";
import type { WorkbenchFact, WorkbenchOperation, WorkbenchPlan, WorkbenchTool } from "@/lib/generated/ipc-types";

function VersionManager({
  tool,
  tools,
  facts,
  running,
  onOpenTool,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  running: boolean;
  onOpenTool: (id: string) => void;
}) {
  const client = useQueryClient();
  const providers = providersForTool(tool.id);
  const [provider, setProvider] = useState(() => defaultProvider(tool, tools));
  const [operation, setOperation] = useState("");
  const [version, setVersion] = useState("");
  const [scope, setScope] = useState("user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [versions, setVersions] = useState<string | null>(null);
  const [plan, setPlan] = useState<WorkbenchPlan | null>(null);
  const selected = providers.find((p) => p.id === provider);
  const manager = tools.find((t) => t.id === provider);
  const managerReady = manager?.status === "ready";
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
      ? check.versions.map((version) => ({
          version,
          installed: true,
          active: false,
          default: false,
          statusLabel: "WinGet 已登记 · " + scopeLabel,
        }))
      : [];
  const installed = installedVersionRows(provider, facts);
  const available = parseVersionRows(provider, provider === "rustup" ? "stable\nbeta\nnightly" : (versions ?? ""));
  const detected =
    provider === "winget"
      ? [
          ...new Set(
            tool.instances
              .filter((item) => item.status === "ready")
              .flatMap(
                (item) =>
                  item.version?.match(/(?:^|\s)(?:go|v)?(\d+\.\d+(?:\.\d+)+(?:[-+][a-zA-Z0-9.-]+)?)(?:\s|$)/)?.[1] ??
                  [],
              ),
          ),
        ]
          .filter((version) => !confirmed.some((row) => row.version === version))
          .map((version) => ({
            version,
            installed: false,
            active: false,
            default: false,
            detected: true,
            unmanaged: check?.status === "not_found" || check?.status === "verified",
            statusLabel: !managerReady
              ? "检测到 · WinGet 不可用"
              : installation.isFetching
                ? "检测到 · 核验中"
                : installation.isError
                  ? "检测到 · 核验失败"
                  : check?.status === "unparsed"
                    ? "检测到 · 记录无法识别"
                    : check
                      ? "检测到 · 所选作用域无匹配记录"
                      : "检测到 · 待核验",
          }))
      : [];
  const rows = [
    ...confirmed,
    ...detected,
    ...installed.rows,
    ...available.filter(
      (row) => ![...confirmed, ...installed.rows, ...detected].some((local) => local.version === row.version),
    ),
  ];
  const selectedVersion = rows.find((row) => row.version === version.trim());
  const actions = versionActions(provider, selectedVersion, selected?.operations ?? []);
  const effectiveOperation = actions.includes(operation) ? operation : "";
  const verificationBlocked =
    provider === "winget" &&
    ["upgrade", "uninstall"].includes(effectiveOperation) &&
    (installation.isFetching || installation.isError || check?.status !== "verified");
  function selectVersion(value: string) {
    setVersion(value);
    setOperation("");
    setPlan(null);
    setError("");
  }

  async function preview() {
    setBusy(true);
    setError("");
    try {
      setPlan(
        await api.previewDevelopmentAction({
          tool: tool.id,
          provider,
          operation: effectiveOperation,
          version: version.trim(),
          scope: provider === "winget" ? scope : "user",
        }),
      );
    } catch (error) {
      setError(String(error).trim() || "查询可用版本失败，管理器没有返回可读原因。");
    } finally {
      setBusy(false);
    }
  }
  async function start() {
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
    } catch (error) {
      setError(String(error));
      setPlan(null);
    } finally {
      setBusy(false);
    }
  }
  async function listVersions() {
    setBusy(true);
    setError("");
    try {
      setVersions(await api.listDevelopmentVersions(tool.id, provider));
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  if (!providers.length) {
    const owner = tool.id === "cargo" ? "rustc" : tool.id === "pip" ? "python" : "node";
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground text-sm">
          {tool.id === "winget"
            ? "WinGet 由 Windows App Installer 提供；请通过 Microsoft Store 管理。"
            : `${tool.label} 的生命周期由对应运行时或包管理器负责。`}
        </p>
        {tool.id !== "winget" && (
          <Button variant="outline" size="sm" onClick={() => onOpenTool(owner)}>
            管理 {owner}
          </Button>
        )}
      </div>
    );
  }
  return (
    <section className="space-y-3" aria-labelledby="development-version-manager">
      <h2 id="development-version-manager" className="text-sm font-semibold">
        版本管理
      </h2>
      <fieldset disabled={busy || running} className="space-y-3">
        <div className="responsive-fields gap-3">
          <div className="space-y-2">
            <Label htmlFor="development-provider">管理器</Label>
            <Select
              value={provider}
              onValueChange={(value) => {
                setProvider(value);
                setOperation("");
                setVersions(null);
                setVersion("");
                setPlan(null);
                setError("");
              }}
              disabled={busy || running}
            >
              <SelectTrigger id="development-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button
              variant="outline"
              disabled={!managerReady || busy || running || provider === "rustup"}
              onClick={() => void listVersions()}
            >
              {busy ? <Spinner size="sm" /> : <List className="h-4 w-4" />}
              {versions === null ? "查询可用版本" : "刷新可用版本"}
            </Button>
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          {provider === "rustup"
            ? "渠道在执行时解析；已安装工具链按完整名称区分。"
            : "已安装版本来自最近一次环境检测；查询可用版本可能连接管理器的软件源。"}
        </p>
        {provider === "winget" && (
          <div className="space-y-2">
            <Label htmlFor="development-scope">安装作用域</Label>
            <Select
              value={scope}
              onValueChange={(value) => {
                setScope(value);
                setOperation("");
                setPlan(null);
              }}
              disabled={busy || running}
            >
              <SelectTrigger id="development-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="user">当前用户</SelectItem>
                <SelectItem value="machine">计算机 · 可能需要管理员权限</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">
              仅使用所选作用域；包不支持该作用域时由 WinGet 报告，不自动扩大权限。
            </p>
          </div>
        )}
        {provider === "winget" && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs" role="status">
                {installation.isFetching
                  ? "正在核验 WinGet 安装记录…"
                  : !managerReady
                    ? "WinGet 不可用，无法核验安装记录。"
                    : check?.status === "verified"
                      ? scopeLabel + "范围内已确认安装记录"
                      : check?.status === "not_found"
                        ? `${scopeLabel}范围：${STATE_COPY["no-results"].title}`
                        : check?.status === "unparsed"
                          ? "安装记录格式无法识别，请查看核验输出。"
                          : "安装记录尚未确认"}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                disabled={!managerReady || installation.isFetching || busy || running}
                onClick={() => void installation.refetch()}
              >
                重新核验
              </Button>
              {check && (
                <RawOutputDialog
                  title={"WinGet 安装核验 · " + check.packageId + " · " + scopeLabel}
                  label="核验输出"
                  output={check.evidence}
                />
              )}
            </div>
            {installation.isError && (
              <p role="alert" className="text-destructive text-sm">
                {String(installation.error)}
              </p>
            )}
          </div>
        )}
        {provider !== "winget" && !installed.known && (
          <p className="text-muted-foreground text-sm">尚未取得该管理器的已安装版本记录，请刷新检测。</p>
        )}
        <VersionPicker key={provider} rows={rows} value={version} onSelect={selectVersion} output={versions} />
        <details className="text-sm">
          <summary className="cursor-pointer">手动指定版本{provider === "rustup" ? "或工具链" : ""}</summary>
          <div className="mt-2 space-y-2">
            <Label htmlFor="development-version">目标版本{provider === "rustup" ? "或工具链" : ""}</Label>
            <Input
              id="development-version"
              value={version}
              onChange={(event) => selectVersion(event.target.value)}
              maxLength={80}
              className="font-mono"
            />
            <p className="text-muted-foreground text-xs">
              填写完整版本号{provider === "rustup" ? "、渠道或完整工具链名称" : ""}；安装记录在预览时核验。
            </p>
          </div>
        </details>
        {version.trim() && (
          <div className="space-y-2">
            <p className="text-sm">
              已选版本：<strong className="font-mono">{version.trim()}</strong>
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="版本操作">
              {actions.map((id) => (
                <Button
                  key={id}
                  variant={effectiveOperation === id ? "secondary" : "outline"}
                  aria-pressed={effectiveOperation === id}
                  onClick={() => {
                    setOperation(id);
                    setPlan(null);
                  }}
                >
                  {OPERATION_LABELS[id]}
                </Button>
              ))}
            </div>
            {effectiveOperation === "uninstall" && selectedVersion?.active && (
              <p className="text-destructive text-sm">所选版本正在使用，移除后依赖它的终端或项目可能无法运行。</p>
            )}
            {!actions.length && <p className="text-muted-foreground text-sm">该版本当前没有可用操作。</p>}
          </div>
        )}
        {!managerReady && (
          <Alert variant="warning">
            <AlertDescription>
              {selected?.label} 当前不可用。
              {manager && manager.id !== tool.id ? (
                <Button
                  type="button"
                  variant="link"
                  size="bare"
                  className="ml-1"
                  onClick={() => onOpenTool(manager.id)}
                >
                  查看管理器安装
                </Button>
              ) : (
                "请先检查管理器路径或安装 Windows App Installer。"
              )}
            </AlertDescription>
          </Alert>
        )}
        <Button
          onClick={() => void preview()}
          disabled={busy || running || !managerReady || !version.trim() || !effectiveOperation || verificationBlocked}
        >
          {busy ? <Spinner size="sm" /> : <ArrowRight className="h-4 w-4" />}预览变更
        </Button>
        {running && <p className="text-muted-foreground text-sm">另一个管理操作正在执行，完成后可提交新计划。</p>}
      </fieldset>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Dialog
        open={!!plan}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setPlan(null);
        }}
      >
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>
              {plan ? OPERATION_LABELS[plan.request.operation] : "变更"} · {tool.label}
            </DialogTitle>
            <DialogDescription>核对命令与影响范围后执行；预览五分钟内有效，执行只接受该计划的令牌。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {plan && (
              <>
                <div className="space-y-2 text-sm">
                  <p>目标：{plan.request.version || "所选作用域内的已安装包"}</p>
                  <p>
                    工作目录：<span className="font-mono text-xs break-all">{plan.directory}</span>
                  </p>
                  <pre className="bg-muted max-h-40 overflow-auto rounded-md p-3 font-mono text-xs break-all whitespace-pre-wrap">
                    {plan.program}
                    {"\n"}
                    {plan.args.join(" ")}
                  </pre>
                </div>
                <ul className="list-disc space-y-2 pl-5 text-sm">
                  {plan.impact.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <details className="rounded-md border p-3">
                  <summary className="cursor-pointer text-sm">安装记录</summary>
                  <pre className="mt-3 font-mono text-xs break-all whitespace-pre-wrap">
                    {plan.evidence || "管理器未返回内容。"}
                  </pre>
                </details>
              </>
            )}
          </DialogBody>
          {plan && (
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setPlan(null)}>
                取消
              </Button>
              <Button
                variant={plan.request.operation === "uninstall" ? "destructive" : "default"}
                disabled={busy || running}
                onClick={() => void start()}
              >
                {busy && <Spinner size="sm" />}确认执行
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RecentOperations({ tool }: { tool: WorkbenchTool }) {
  const query = useDevelopmentOperations();
  const rows = (query.data ?? []).filter((operation) => operation.tool === tool.id).slice(0, 5);
  if (!rows.length) return null;
  return (
    <section className="space-y-2" aria-labelledby="development-recent-operations">
      <h2 id="development-recent-operations" className="text-sm font-semibold">
        最近操作
      </h2>
      <div className="space-y-1.5">
        {rows.map((operation) => (
          <details key={operation.id} className="rounded-md border px-3 py-2">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
              <span>{OPERATION_LABELS[operation.operation] ?? operation.operation}</span>
              <span
                className={
                  operation.state === "succeeded"
                    ? "text-success text-xs"
                    : operation.state === "failed"
                      ? "text-destructive text-xs"
                      : "text-muted-foreground text-xs"
                }
              >
                {OPERATION_STATES[operation.state] ?? operation.state}
              </span>
              <span className="text-muted-foreground ml-auto text-xs">
                {new Date(operation.startedAtMs).toLocaleString()}
              </span>
            </summary>
            <pre
              className="bg-muted/40 mt-2 max-h-56 overflow-auto rounded-md p-2 font-mono text-xs break-all whitespace-pre-wrap"
              aria-label={`${operation.tool} 执行日志`}
            >
              {operation.logs || "等待命令输出…"}
            </pre>
            {operation.verification && (
              <pre className="mt-2 max-h-40 overflow-auto text-xs break-all whitespace-pre-wrap">
                {operation.verification}
              </pre>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}

export function ToolDetailSheet({
  tool,
  tools,
  facts,
  running,
  onOpenTool,
  onClose,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  running: boolean;
  onOpenTool: (id: string) => void;
  onClose: () => void;
}) {
  const latest = useDevelopmentOperations();
  const busy = latest.data?.some(isDevelopmentOperationActive) ?? false;
  const active = tool.instances.find((instance) => instance.active);
  const toolFacts = facts.filter((fact) => fact.toolId === tool.id);
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-6 sm:max-w-[38rem]">
        <SheetHeader>
          <SheetTitle>{tool.label}</SheetTitle>
          <SheetDescription className="font-mono text-xs break-all">
            {toolVersion(tool) ?? "版本待确认"}
            {active ? ` · ${managerLabel(active.manager)}` : ""}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          <section className="space-y-2" aria-labelledby="development-install-instances">
            <h2 id="development-install-instances" className="text-sm font-semibold">
              安装实例 · {tool.instances.length}
            </h2>
            <ToolInstances tool={tool} />
          </section>
          <RecentOperations tool={tool} />
          <VersionManager tool={tool} tools={tools} facts={facts} running={running || busy} onOpenTool={onOpenTool} />
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm font-medium">检测证据 · {toolFacts.length}</summary>
            <div className="mt-3 space-y-3">
              {toolFacts.length === 0 && <p className="text-muted-foreground text-sm">没有该工具的额外运行时证据。</p>}
              {toolFacts.map((fact) => (
                <div key={`${fact.toolId}-${fact.label}`}>
                  <h3 className="mb-1 text-xs font-medium">
                    {fact.label}
                    {fact.status === "unknown" ? " · 未确认" : ""}
                  </h3>
                  <RawOutputDialog title={fact.label} output={fact.value} />
                </div>
              ))}
            </div>
          </details>
        </div>
      </SheetContent>
    </Sheet>
  );
}
