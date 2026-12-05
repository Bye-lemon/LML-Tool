import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, List, ArrowRight, Download } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { StaggerList } from "@/components/layout/motion";
import { Badge } from "@/components/ui/badge";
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
import {
  WorkbenchFilter,
  ToolStatus,
  ToolInstances,
  RelatedSourceLink,
} from "@/components/development/WorkbenchControls";
import { developmentKeys, useDevelopmentOperations, useDevelopmentScan } from "@/hooks/useDevelopmentWorkbench";
import {
  defaultProvider,
  downloadDevelopmentReport,
  filterDevelopmentTools,
  isDevelopmentOperationActive,
  OPERATION_LABELS,
  OPERATION_STATES,
  providersForTool,
} from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";
import { VersionPicker } from "@/components/development/VersionPicker";
import { installedVersionRows, parseVersionRows, versionActions } from "@/lib/development-versions";
import type { WorkbenchFact, WorkbenchOperation, WorkbenchPlan, WorkbenchTool } from "@/lib/generated/ipc-types";

function ManagementForm({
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
      setError(String(error));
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
      <div className="space-y-3 rounded-md border p-4">
        <p className="text-muted-foreground text-sm">
          {tool.id === "winget"
            ? "WinGet 由 Windows App Installer 提供；请通过 Microsoft Store 管理。"
            : `${tool.label} 的生命周期由对应运行时或包管理器负责。`}
        </p>
        {tool.id !== "winget" && (
          <Button variant="outline" asChild>
            <Link to={`/toolchains/install?tool=${owner}`}>管理 {owner}</Link>
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-md border p-3">
      <h3 className="text-sm font-semibold">版本管理</h3>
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
                        ? scopeLabel + "范围内未找到匹配的安装记录"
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
                <Link className="ml-1 underline" to={`/toolchains/install?tool=${manager.id}`}>
                  查看管理器安装
                </Link>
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
    </div>
  );
}

function Operations() {
  const query = useDevelopmentOperations();
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState<Set<string>>(() => new Set());
  async function cancel(id: string) {
    setError("");
    setCancelling((current) => new Set(current).add(id));
    try {
      await api.cancelDevelopmentOperation(id);
      await query.refetch();
    } catch (error) {
      setError(String(error));
    } finally {
      setCancelling((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }
  return (
    <section className="space-y-3" aria-labelledby="development-operation-history">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="development-operation-history" className="text-sm font-semibold">
          操作记录
        </h2>
        <Button
          variant="outline"
          size="sm"
          disabled={!query.data?.length}
          onClick={() => downloadDevelopmentReport(`development-operations-${Date.now()}.json`, query.data)}
        >
          <Download className="h-4 w-4" />
          导出记录
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        保留本次应用会话最近 30 次操作。离开页面不停止后台命令；关闭应用前请确认任务状态。
      </p>
      {query.error && (
        <QueryErrorState title="操作记录读取失败" error={query.error} onRetry={() => void query.refetch()} />
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!query.data?.length && !query.error && (
        <p className="text-muted-foreground rounded-md border p-4 text-sm">本次会话还没有执行管理操作。</p>
      )}
      {query.data?.map((operation) => (
        <details
          key={operation.id}
          className="rounded-md border p-4"
          open={isDevelopmentOperationActive(operation) ? true : undefined}
        >
          <summary className="cursor-pointer text-sm">
            <span className="mr-2 font-medium">
              {operation.tool} · {OPERATION_LABELS[operation.operation]}
            </span>
            <Badge
              variant={
                operation.state === "succeeded" ? "success" : operation.state === "failed" ? "destructive" : "outline"
              }
            >
              {OPERATION_STATES[operation.state] ?? operation.state}
            </Badge>
            <span className="text-muted-foreground ml-3 text-xs">
              {new Date(operation.startedAtMs).toLocaleString()}
            </span>
          </summary>
          <div className="mt-4 space-y-3">
            <pre className="font-mono text-xs break-all whitespace-pre-wrap">{operation.command}</pre>
            <pre
              className="bg-muted/40 max-h-72 overflow-auto rounded-md p-3 font-mono text-xs break-all whitespace-pre-wrap"
              aria-label={`${operation.tool} 执行日志`}
            >
              {operation.logs || "等待命令输出…"}
            </pre>
            {operation.verification && (
              <pre className="max-h-64 overflow-auto text-sm break-all whitespace-pre-wrap">
                {operation.verification}
              </pre>
            )}
            {operation.exitCode !== null && (
              <p className="text-muted-foreground text-xs">退出码：{operation.exitCode}</p>
            )}
            {operation.state === "running" && (
              <Button
                variant="outline"
                size="sm"
                disabled={cancelling.has(operation.id)}
                aria-busy={cancelling.has(operation.id)}
                onClick={() => void cancel(operation.id)}
              >
                {cancelling.has(operation.id) ? "正在请求停止…" : "停止本次命令"}
              </Button>
            )}
            {cancelling.has(operation.id) && (
              <p className="text-muted-foreground text-xs" role="status" aria-live="polite">
                正在请求停止 {operation.tool} 命令…
              </p>
            )}
            {isDevelopmentOperationActive(operation) && (
              <p className="text-warning text-xs">停止仅终止本次命令的进程树，不撤销已发生的安装或文件变更。</p>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}

export default function ToolManagementPage() {
  const client = useQueryClient();
  const query = useDevelopmentScan();
  const operations = useDevelopmentOperations();
  const [params, setParams] = useSearchParams();
  const ecosystem = params.get("ecosystem") || "all";
  const selectedId = params.get("tool");
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<"history" | "instances" | null>(null);
  const tools = filterDevelopmentTools(query.data?.tools ?? [], ecosystem, search);
  const selected = tools.find((tool) => tool.id === selectedId) ?? tools[0];
  const running = operations.data?.some(isDevelopmentOperationActive) ?? false;
  const latest = operations.data?.[0];
  return (
    <>
      <ToolPageHead
        title="工具管理"
        help="按安装实例核对版本、路径和管理来源。更新、卸载交由所选管理器执行；不直接删除外部安装目录。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {latest && (isDevelopmentOperationActive(latest) || latest.state === "failed") && (
              <Badge
                role="status"
                variant={
                  latest.state === "failed" ? "destructive" : latest.state === "succeeded" ? "success" : "outline"
                }
              >
                {latest.tool} · {OPERATION_STATES[latest.state] ?? latest.state}
              </Badge>
            )}
            <Button variant="outline" size="sm" onClick={() => setPanel("history")}>
              操作记录 {operations.data?.length ?? 0}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={query.isFetching}
              onClick={() => {
                void query.refetch();
                void client.invalidateQueries({ queryKey: developmentKeys.installations });
              }}
            >
              {query.isFetching ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}刷新安装状态
            </Button>
          </div>
        }
      />
      <div className="space-y-3">
        <WorkbenchFilter
          ecosystem={ecosystem}
          onEcosystemChange={(value) => setParams(value === "all" ? {} : { ecosystem: value })}
          search={search}
          onSearchChange={setSearch}
        />
        {query.isPending && (
          <div role="status" className="flex items-center gap-3 rounded-md border p-6">
            <Spinner />
            正在发现安装实例与管理器…
          </div>
        )}
        {query.error && (
          <QueryErrorState title="工具检测失败" error={query.error} onRetry={() => void query.refetch()} />
        )}
        {query.data && (
          <div
            role="status"
            aria-label="匹配工具数"
            aria-live="polite"
            aria-atomic="true"
            className="text-muted-foreground text-xs"
          >
            显示 {tools.length.toLocaleString()} / {query.data.tools.length.toLocaleString()} 个工具
          </div>
        )}
        {query.data && (
          <div className="grid items-start gap-4 @min-[48rem]/page:grid-cols-[200px_minmax(0,1fr)] @min-[90rem]/page:grid-cols-[260px_minmax(0,1fr)]">
            <StaggerList
              className="responsive-cards gap-2 @min-[48rem]/page:max-h-[max(16rem,calc(100dvh-14rem))] @min-[48rem]/page:grid-cols-1 @min-[48rem]/page:overflow-y-auto"
              itemClassName="min-w-0"
            >
              {tools.length === 0 ? (
                <p className="text-muted-foreground rounded-md border border-dashed p-4 text-sm">
                  没有匹配的工具，请调整生态筛选或搜索内容。
                </p>
              ) : (
                tools.map((tool) => (
                  <Button
                    variant="ghost"
                    size="bare"
                    key={tool.id}
                    type="button"
                    onClick={() => setParams({ ...(ecosystem !== "all" ? { ecosystem } : {}), tool: tool.id })}
                    aria-pressed={selected?.id === tool.id}
                    className={`interactive-card w-full space-y-1 rounded-md border p-2 text-left ${selected?.id === tool.id ? "border-primary bg-primary/5" : "bg-card"}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{tool.label}</span>
                      <ToolStatus status={tool.status} />
                    </div>
                    <p className="text-muted-foreground truncate font-mono text-xs">
                      {tool.instances.find((i) => i.active)?.version ??
                        (tool.instances.length ? `${tool.instances.length} 个安装位置` : "可按需安装")}
                    </p>
                  </Button>
                ))
              )}
            </StaggerList>
            <div className="min-w-0 space-y-3">
              {selected ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">{selected.label}</h2>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`安装实例与检测证据 · ${selected.instances.length} 个位置`}
                        onClick={() => setPanel("instances")}
                      >
                        安装实例 · {selected.instances.length}
                      </Button>
                      <RelatedSourceLink ecosystem={selected.ecosystem} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <ToolStatus status={selected.status} />
                    <span className="text-muted-foreground font-mono break-all">
                      {selected.instances.find((instance) => instance.active)?.path ?? "当前 PATH 没有可用入口"}
                    </span>
                  </div>
                  <ManagementForm
                    key={selected.id}
                    tool={selected}
                    tools={query.data.tools}
                    facts={query.data.facts}
                    running={running}
                  />
                </>
              ) : (
                <div className="text-muted-foreground rounded-md border border-dashed p-8 text-sm">
                  {tools.length === 0
                    ? "调整筛选条件后即可查看匹配工具的安装实例与可用操作。"
                    : "选择一个工具查看安装实例与可用操作。"}
                </div>
              )}
            </div>
          </div>
        )}
        {operations.error && (
          <QueryErrorState
            title="操作状态读取失败"
            error={operations.error}
            onRetry={() => void operations.refetch()}
          />
        )}
        <Dialog
          open={panel !== null}
          onOpenChange={(open) => {
            if (!open) setPanel(null);
          }}
        >
          <DialogContent size="large">
            <DialogHeader>
              <DialogTitle>
                {panel === "history" ? "管理操作记录" : `${selected?.label ?? "工具"} · 安装实例`}
              </DialogTitle>
              <DialogDescription>
                {panel === "history" ? "离开页面不停止后台命令。" : "按实际路径检查版本和管理来源。"}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              {panel === "history" ? <Operations /> : selected && <ToolInstances tool={selected} />}
            </DialogBody>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
