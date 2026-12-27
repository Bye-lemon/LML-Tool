import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "@/components/ui/fluent-icons";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { MonospacePath } from "@/components/ui/path-display";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { VersionList, VersionPlanDialog } from "@/components/development/VersionList";
import { useToolVersions } from "@/components/development/useToolVersions";
import {
  componentChips,
  hostOf,
  managerFor,
  toolRole,
  versionFromText,
  type DetailTab,
} from "@/components/development/workbench-model";
import { HealthMark, ToolInstances } from "@/components/development/WorkbenchStatus";
import { developmentKeys, useDevelopmentOperations } from "@/hooks/useDevelopmentWorkbench";
import {
  isDevelopmentOperationActive,
  OPERATION_LABELS,
  OPERATION_STATES,
  managerLabel,
  relativeTime,
  toolPath,
  toolVersion,
} from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchFact, WorkbenchIssue, WorkbenchOperation, WorkbenchTool } from "@/lib/generated/specta-bindings";

/** nvm-windows 把全局包放在各版本目录下，例如 ...\\nvm\\v22.20.0\\pnpm.cmd。 */
function nvmVersionOf(path: string) {
  return path.match(/[\\/]nvm[\\/]v(\d+\.\d+\.\d+)[\\/]/i)?.[1] ?? null;
}

/** 全局包跟着旧 Node 版本留在旧目录时，给出用 Corepack 在当前版本补 shim 的入口。 */
function NodeVersionIsolation({
  tool,
  tools,
  onDone,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const current =
    tools
      .find((item) => item.id === "node")
      ?.instances.find((item) => item.active)
      ?.version?.replace(/^v/, "") ?? null;
  const isolated =
    tool.id === "pnpm" && tool.status !== "ready"
      ? tool.instances
          .map((item) => ({ path: item.path, version: nvmVersionOf(item.path) }))
          .find((item) => item.version && current && item.version !== current)
      : undefined;
  if (!isolated?.version || !current) return null;
  async function enable() {
    setConfirming(false);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const token = await api.getInstallConfirmToken("corepack");
      const result = await api.installNodeTool("corepack", token);
      setMessage(result.success ? result.message || "已用 Corepack 启用 pnpm" : result.message || "Corepack 未完成");
      onDone();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Alert variant="warning">
      <AlertDescription className="space-y-2">
        <p>
          pnpm 装在 Node v{isolated.version} 下，当前使用 v{current}。nvm 按版本隔离全局包，切版本后旧目录就不在 PATH
          里了。
        </p>
        <p className="text-muted-foreground font-mono text-xs break-all">{isolated.path}</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(true)}>
          {busy && <Spinner size="sm" />}用 Corepack 在当前版本启用
        </Button>
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>用 Corepack 启用 pnpm</DialogTitle>
              <DialogDescription>
                会在当前 Node v{current} 的目录写入 pnpm 的 shim，并立刻下载 pnpm
                本体做一次版本验证（需要联网，可能几十秒）；旧版本目录不动。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                取消
              </Button>
              <Button onClick={() => void enable()}>启用</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {message && <p className="text-sm">{message}</p>}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-b py-1.5 text-sm last:border-b-0">
      <span className="text-muted-foreground w-20 shrink-0 pt-0.5 text-xs">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function ownershipLabel(tool: WorkbenchTool, tools: WorkbenchTool[]): string {
  const role = toolRole(tool.id);
  if (role === "runtime") {
    const manager = managerFor(tool, tools);
    return manager ? `${manager.label} 管理` : "由安装它的来源维护";
  }
  if (role === "manager") return "WinGet 安装";
  if (role === "single") return "WinGet 单版本";
  if (role === "system") return "Windows 提供";
  return "随宿主提供";
}

function OverviewPanel({
  tool,
  tools,
  facts,
  running,
  showInstalledSummary = false,
  onOpenTool,
  onOpenVersionsTab,
  onComponentFixed,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  running: boolean;
  showInstalledSummary?: boolean;
  onOpenTool: (id: string) => void;
  onOpenVersionsTab?: () => void;
  onComponentFixed: () => void;
}) {
  const versions = useToolVersions({ tool, tools, facts, running });
  const role = toolRole(tool.id);
  const manager = managerFor(tool, tools);
  const chips = componentChips(tool, tools);
  const path = toolPath(tool);
  const busy = versions.busy || running;
  const singleAction = role === "manager" || role === "single";
  const upgradeDisabled =
    busy ||
    !versions.managerReady ||
    (versions.missing ? false : !versions.wingetVerified || versions.installation.isFetching);
  return (
    <div className="space-y-4">
      <div
        className={
          showInstalledSummary ? "grid gap-4 @min-[48rem]/detail:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]" : ""
        }
      >
        <section className="space-y-2" aria-labelledby="development-overview-current">
          <h2 id="development-overview-current" className="text-muted-foreground text-xs font-semibold">
            管理器与路径
          </h2>
          <div>
            <InfoRow label="管理器">
              {role === "runtime" ? (
                manager ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span>
                      {manager.label}{" "}
                      <span className="font-mono tabular-nums">{versionFromText(toolVersion(manager)) ?? ""}</span>
                    </span>
                    <Badge variant="outline" className="font-normal">
                      WinGet
                    </Badge>
                    <Button size="sm" variant="link" onClick={() => onOpenTool(manager.id)}>
                      管理器详情
                    </Button>
                  </span>
                ) : (
                  <span className="text-muted-foreground">本机安装，没有受支持的管理器</span>
                )
              ) : (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span>{role === "system" ? "Windows 应用安装程序" : "WinGet"}</span>
                  {role === "single" && (
                    <Badge variant="outline" className="font-normal">
                      单版本
                    </Badge>
                  )}
                </span>
              )}
            </InfoRow>
            <InfoRow label="路径">
              {path ? (
                <MonospacePath value={path} />
              ) : (
                <span className="text-muted-foreground">当前 PATH 没有入口</span>
              )}
            </InfoRow>
          </div>
        </section>
        {showInstalledSummary ? (
          <div className="flex min-h-0 flex-col gap-2">
            <VersionList
              current={versions.rows.current}
              installed={versions.rows.installed}
              emptyKind={tool.status === "missing" ? "missing" : "empty"}
              actionsFor={(row) =>
                versions.actionsFor(row).filter((action) => action !== "install" && action !== "upgrade")
              }
              disabled={busy}
              onAct={(operation, version) => void versions.act(operation, version)}
              footer={
                role === "runtime" && versions.provider && onOpenVersionsTab ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={onOpenVersionsTab}>
                    安装新版本
                  </Button>
                ) : singleAction && versions.provider ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={upgradeDisabled}
                    onClick={() => void versions.upgradeLatest()}
                  >
                    {versions.missing ? "安装" : "升级"}
                  </Button>
                ) : undefined
              }
            />
            {versions.error && (
              <p role="alert" className="text-destructive text-xs">
                {versions.error}
              </p>
            )}
            {versions.installation.isError && (
              <p role="alert" className="text-destructive text-xs">
                {String(versions.installation.error)}
              </p>
            )}
            <VersionPlanDialog
              tool={tool}
              plan={versions.plan}
              pending={versions.pending}
              busy={busy}
              onCancel={versions.dismiss}
              onConfirm={() => void versions.run()}
            />
          </div>
        ) : null}
      </div>
      {chips.length > 0 && (
        <section className="space-y-2" aria-labelledby="development-overview-components">
          <h2 id="development-overview-components" className="text-muted-foreground text-xs font-semibold">
            随宿主组件 · {chips.length}
          </h2>
          <div className="rounded-md border">
            {chips.map((chip) => {
              const component = tools.find((item) => item.id === chip.id);
              return (
                <WorkbenchListRow
                  key={chip.id}
                  inline
                  title={<span className="text-sm">{chip.label}</span>}
                  description={chip.version ?? "版本待确认"}
                  descriptionClassName="font-mono text-xs"
                  meta={
                    <span className="text-muted-foreground text-xs">
                      {managerLabel(component?.instances[0]?.manager)}
                    </span>
                  }
                  actions={
                    <Button size="sm" variant="outline" onClick={() => onOpenTool(chip.id)}>
                      打开
                    </Button>
                  }
                />
              );
            })}
          </div>
        </section>
      )}
      <NodeVersionIsolation tool={tool} tools={tools} onDone={onComponentFixed} />
    </div>
  );
}

function VersionsPanel({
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
  const versions = useToolVersions({ tool, tools, facts, running });
  const busy = versions.busy || running;
  const role = toolRole(tool.id);
  const ownerId = role === "component" ? hostOf(tool.id) : undefined;
  const owner = ownerId ? tools.find((item) => item.id === ownerId) : undefined;
  if (!versions.provider && role !== "runtime") {
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-sm">
          {role === "component"
            ? "该组件随宿主运行时提供，版本由宿主的安装记录决定。"
            : "该工具由 Windows 或安装器维护，界面不提供版本操作。"}
        </p>
        {owner && (
          <Button size="sm" variant="outline" onClick={() => onOpenTool(owner.id)}>
            打开 {owner.label}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {role === "runtime" && !versions.manager && (
        <p className="text-muted-foreground text-sm">没有受支持的管理器；版本以本机检测到的安装为准。</p>
      )}
      {!versions.managerReady && versions.manager && (
        <Alert variant="warning">
          <AlertDescription>
            {versions.manager.label} 当前不可用。
            <Button
              type="button"
              variant="link"
              size="bare"
              className="ml-1"
              onClick={() => onOpenTool(versions.manager!.id)}
            >
              查看管理器安装
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {versions.provider === "winget" && (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={versions.scope} onValueChange={versions.setScope} disabled={busy}>
            <SelectTrigger aria-label="安装作用域" className="h-8 w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="user">当前用户</SelectItem>
              <SelectItem value="machine">计算机 · 可能需要管理员权限</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-muted-foreground text-xs">
            {versions.installation.isFetching
              ? "正在核验 WinGet 安装记录…"
              : !versions.managerReady
                ? "WinGet 不可用，无法核验安装记录。"
                : versions.wingetVerified
                  ? versions.scopeLabel + "范围内已确认安装记录"
                  : "本机检测到的版本不在所选作用域的安装记录里；升级与移除需要先核验。"}
          </span>
        </div>
      )}
      <VersionList
        title="已安装"
        current={versions.rows.current}
        installed={versions.rows.installed}
        emptyKind={tool.status === "missing" ? "missing" : "empty"}
        actionsFor={versions.actionsFor}
        disabled={busy}
        onAct={(operation, version) => void versions.act(operation, version)}
      />
      <VersionList
        title="可安装"
        current={versions.installable}
        installed={[]}
        emptyKind={versions.versions === null ? "empty" : "no-results"}
        actionsFor={versions.actionsFor}
        disabled={busy}
        onAct={(operation, version) => void versions.act(operation, version)}
        onInstallManual={versions.managerReady ? (version) => void versions.act("install", version) : undefined}
        headerActions={
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={!versions.managerReady || busy}
              onClick={() => void versions.refresh()}
            >
              {versions.busy ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
              {versions.versions === null ? "查询可用版本" : "刷新版本列表"}
            </Button>
            {versions.versions !== null && <RawOutputDialog title="版本查询原始输出" output={versions.versions} />}
          </div>
        }
      />
      {versions.installation.isError && (
        <Alert variant="destructive">
          <AlertDescription>{String(versions.installation.error)}</AlertDescription>
        </Alert>
      )}
      {running && <p className="text-muted-foreground text-sm">另一个管理操作正在执行，完成后可提交新计划。</p>}
      {versions.error && (
        <Alert variant="destructive">
          <AlertDescription>{versions.error}</AlertDescription>
        </Alert>
      )}
      <VersionPlanDialog
        tool={tool}
        plan={versions.plan}
        pending={versions.pending}
        busy={busy}
        onCancel={versions.dismiss}
        onConfirm={() => void versions.run()}
      />
    </div>
  );
}

function RecentOperations({ tool }: { tool: WorkbenchTool }) {
  const query = useDevelopmentOperations();
  const rows = (query.data ?? []).filter((operation) => operation.tool === tool.id).slice(0, 5);
  if (!rows.length) return null;
  return (
    <section className="space-y-2" aria-labelledby="development-recent-operations">
      <h2 id="development-recent-operations" className="text-muted-foreground text-xs font-semibold">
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
              <span className="text-muted-foreground ms-auto text-xs">
                {new Date(operation.startedAtMs).toLocaleString()}
              </span>
            </summary>
            <pre
              className="bg-muted/40 mt-2 max-h-56 overflow-auto rounded-md p-2 font-mono text-xs break-all whitespace-pre-wrap"
              aria-label={`${operation.tool} 执行日志`}
            >
              {operation.logs || "等待命令输出…"}
            </pre>
          </details>
        ))}
      </div>
    </section>
  );
}

function ToolDetailTabs({
  tool,
  tools,
  facts,
  running,
  initialTab = "overview",
  inline = false,
  onOpenTool,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  running: boolean;
  initialTab?: DetailTab;
  inline?: boolean;
  onOpenTool: (id: string) => void;
}) {
  const client = useQueryClient();
  const latest = useDevelopmentOperations();
  const busy = latest.data?.some(isDevelopmentOperationActive) ?? false;
  const toolFacts = facts.filter((fact) => fact.toolId === tool.id);
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const tabs: { id: DetailTab; label: string }[] = [
    { id: "overview", label: "概览" },
    { id: "versions", label: "版本" },
    { id: "evidence", label: "证据" },
  ];
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as DetailTab)}
      className={inline ? "space-y-3" : "mt-3 flex min-h-0 flex-1 flex-col"}
    >
      <TabsList aria-label="工具详情" className="w-full justify-start">
        {tabs.map((item) => (
          <TabsTrigger key={item.id} value={item.id}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent
        value="overview"
        className={inline ? "mt-0 space-y-4" : "min-h-0 flex-1 space-y-4 overflow-y-auto pr-1"}
      >
        <OverviewPanel
          tool={tool}
          tools={tools}
          facts={facts}
          running={running || busy}
          showInstalledSummary={inline}
          onOpenTool={onOpenTool}
          onOpenVersionsTab={() => setTab("versions")}
          onComponentFixed={() => {
            void client.invalidateQueries({ queryKey: developmentKeys.scan });
            void client.invalidateQueries({ queryKey: ["toolchain"] });
          }}
        />
      </TabsContent>
      <TabsContent value="versions" className={inline ? "mt-0" : "min-h-0 flex-1 overflow-y-auto pr-1"}>
        <VersionsPanel tool={tool} tools={tools} facts={facts} running={running || busy} onOpenTool={onOpenTool} />
      </TabsContent>
      <TabsContent
        value="evidence"
        className={inline ? "mt-0 space-y-4" : "min-h-0 flex-1 space-y-4 overflow-y-auto pr-1"}
      >
        <section className="space-y-2" aria-labelledby="development-install-instances">
          <h2 id="development-install-instances" className="text-muted-foreground text-xs font-semibold">
            安装实例 · {tool.instances.length}
          </h2>
          <ToolInstances tool={tool} />
        </section>
        <section className="space-y-2" aria-labelledby="development-tool-facts">
          <h2 id="development-tool-facts" className="text-muted-foreground text-xs font-semibold">
            检测证据 · {toolFacts.length}
          </h2>
          {toolFacts.length === 0 && <p className="text-muted-foreground text-sm">没有该工具的额外运行时证据。</p>}
          {toolFacts.map((fact) => (
            <div key={`${fact.toolId}-${fact.label}`} className="rounded-md border p-3">
              <p className="text-xs font-medium">
                {fact.label}
                {fact.status === "unknown" ? " · 未确认" : ""}
              </p>
              <RawOutputDialog title={fact.label} output={fact.value} />
            </div>
          ))}
        </section>
        <RecentOperations tool={tool} />
      </TabsContent>
    </Tabs>
  );
}

/** 右栏内联工具详情卡：把概览、版本查询/安装与检测证据直接展开在主工作区。 */
export function ToolDetailPanel({
  tool,
  tools,
  facts,
  issue,
  last,
  running,
  onOpenTool,
  onOpenEnv,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  issue: WorkbenchIssue | undefined;
  last: WorkbenchOperation | undefined;
  running: boolean;
  onOpenTool: (id: string) => void;
  onOpenEnv: () => void;
}) {
  return (
    <Card as="section" className="@container/detail min-w-0 space-y-4 p-4" aria-label={`${tool.label} 生态面板`}>
      <header className="border-border flex flex-wrap items-start justify-between gap-2 border-b pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] leading-6 font-semibold">{tool.label}</h2>
            <Badge variant="secondary" className="font-normal">
              {ownershipLabel(tool, tools)}
            </Badge>
            {issue && <HealthMark health="issue" />}
          </div>
          <p className="text-muted-foreground font-mono text-xs tabular-nums">
            {toolVersion(tool) ?? "版本待确认"}
            {last
              ? ` · ${relativeTime(last.finishedAtMs ?? last.startedAtMs)} · ${OPERATION_STATES[last.state] ?? last.state}`
              : ""}
          </p>
        </div>
      </header>
      {issue && (
        <div
          className="border-warning/50 bg-warning-surface/20 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border-s-2 py-2 ps-3 pe-2 text-sm"
          role="group"
          aria-label={`${tool.label} 需要处理`}
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">{issue.title}</p>
            <p className="text-muted-foreground text-xs break-all">{issue.action}</p>
          </div>
          {/PATH/i.test(issue.title) && (
            <Button size="sm" variant="outline" onClick={onOpenEnv}>
              打开环境变量
            </Button>
          )}
        </div>
      )}
      <ToolDetailTabs tool={tool} tools={tools} facts={facts} running={running} inline onOpenTool={onOpenTool} />
    </Card>
  );
}

export function ToolDetailSheet({
  tool,
  tools,
  facts,
  running,
  initialTab = "overview",
  onOpenTool,
  onClose,
}: {
  tool: WorkbenchTool;
  tools: WorkbenchTool[];
  facts: WorkbenchFact[];
  running: boolean;
  initialTab?: DetailTab;
  onOpenTool: (id: string) => void;
  onClose: () => void;
}) {
  const active = tool.instances.find((instance) => instance.active);
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-6 sm:max-w-[40rem]">
        <SheetHeader>
          <SheetTitle>{tool.label}</SheetTitle>
          <SheetDescription className="font-mono text-xs break-all">
            {toolVersion(tool) ?? "版本待确认"}
            {active ? ` · ${managerLabel(active.manager)}` : ""}
          </SheetDescription>
        </SheetHeader>
        <ToolDetailTabs
          tool={tool}
          tools={tools}
          facts={facts}
          running={running}
          initialTab={initialTab}
          onOpenTool={onOpenTool}
        />
      </SheetContent>
    </Sheet>
  );
}
