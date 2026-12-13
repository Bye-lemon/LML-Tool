import { useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ROUTES } from "@/lib/routes";
import { Download, RefreshCw } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridTable,
} from "@/components/ui/data-grid-primitives";
import { HealthMark, EvidenceMark } from "@/components/development/WorkbenchStatus";
import { ToolDetailSheet } from "@/components/development/ToolDetailSheet";
import { SourceDetailSheet } from "@/components/development/SourceDetailSheet";
import { OperationsSheet } from "@/components/development/OperationsSheet";
import { BackupsSheet } from "@/components/development/BackupsSheet";
import { developmentKeys, useDevelopmentOperations, useDevelopmentScan } from "@/hooks/useDevelopmentWorkbench";
import {
  DEVELOPMENT_ECOSYSTEMS,
  downloadDevelopmentReport,
  filterDevelopmentSources,
  filterDevelopmentTools,
  isDevelopmentOperationActive,
  activeInstance,
  managerLabel,
  OPERATION_STATES,
  relativeTime,
  SOURCE_STATUS,
  sortForHealth,
  toolHealth,
  toolPath,
  toolVersion,
} from "@/lib/development-workbench";
import { STATE_COPY } from "@/lib/state-copy";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchIssue, WorkbenchOperation, WorkbenchSource, WorkbenchTool } from "@/lib/generated/ipc-types";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type Tab = "tools" | "sources";

export default function DevelopmentWorkbenchPage() {
  const client = useQueryClient();
  const scan = useDevelopmentScan();
  const operations = useDevelopmentOperations();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<"operations" | "backups" | null>(null);
  const tab: Tab = params.get("tab") === "sources" ? "sources" : "tools";
  const ecosystem = params.get("ecosystem") || "all";
  const onlyIssues = params.get("health") === "issue";
  const toolId = params.get("tool");
  const sourceId = params.get("source");
  const sources = useQuery({
    queryKey: developmentKeys.sources(null),
    queryFn: () => api.scanDevelopmentSources(null),
    staleTime: 60_000,
    retry: false,
  });
  const issueToolIds = new Set((scan.data?.issues ?? []).map((issue) => issue.toolId));
  const allTools = scan.data?.tools ?? [];
  const allSources = sources.data ?? [];
  const healthOf = (tool: (typeof allTools)[number]) => toolHealth(tool, issueToolIds.has(tool.id));
  const tools = sortForHealth(
    filterDevelopmentTools(allTools, ecosystem, search).filter((tool) => !onlyIssues || healthOf(tool) === "issue"),
    healthOf,
  );
  const visibleSources = filterDevelopmentSources(allSources, ecosystem, search);
  const counts = { issue: 0, unknown: 0, missing: 0, ready: 0 };
  for (const tool of allTools) counts[healthOf(tool)] += 1;
  const running = operations.data?.some(isDevelopmentOperationActive) ?? false;
  const latestByTool = new Map<string, WorkbenchOperation>();
  for (const operation of operations.data ?? []) {
    if (!latestByTool.has(operation.tool)) latestByTool.set(operation.tool, operation);
  }
  const selectedTool = allTools.find((tool) => tool.id === toolId);
  const selectedSource = allSources.find((source) => source.id === sourceId);
  const fetching = scan.isFetching || sources.isFetching;

  function update(next: Record<string, string | null>) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) if (value) params.set(key, value);
    setParams(params, { replace: true });
  }
  function openTool(id: string) {
    update({ tab: "tools", tool: id, ecosystem: ecosystem === "all" ? null : ecosystem });
  }
  function refresh() {
    void scan.refetch();
    void client.invalidateQueries({ queryKey: developmentKeys.installations });
    if (tab === "sources") void sources.refetch();
  }
  function clearFilters() {
    setSearch("");
    update({ tab });
  }
  function exportView() {
    if (tab === "sources") {
      downloadDevelopmentReport(`development-sources-${Date.now()}.json`, sources.data ?? []);
      return;
    }
    downloadDevelopmentReport(`development-tools-${Date.now()}.json`, scan.data ?? {});
  }

  return (
    <>
      <ToolPageHead
        title="开发环境"
        help="按可用性优先排序：需处理在前，其次是待验证与未安装。软件源显示的是证据强度，不是故障判定。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPanel("operations")}>
              操作记录 {operations.data?.length ?? 0}
            </Button>
            <Button variant="outline" size="sm" disabled={fetching} onClick={exportView}>
              <Download className="h-4 w-4" />
              导出
            </Button>
            {tab === "sources" && (
              <Button variant="outline" size="sm" onClick={() => setPanel("backups")}>
                备份与恢复
              </Button>
            )}
            <Button size="sm" disabled={fetching} onClick={refresh}>
              {fetching ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}
              {tab === "sources" ? "重新扫描" : "重新检测"}
            </Button>
          </div>
        }
      />
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            value={tab}
            onValueChange={(value) => update({ tab: value, ecosystem: ecosystem === "all" ? null : ecosystem })}
          >
            <TabsList aria-label="开发环境视图">
              <TabsTrigger value="tools">工具 {allTools.length}</TabsTrigger>
              <TabsTrigger value="sources">软件源 {allSources.length}</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={ecosystem}
              onValueChange={(value) =>
                update({ tab, tool: toolId, source: sourceId, ecosystem: value === "all" ? null : value })
              }
            >
              <SelectTrigger aria-label="生态筛选" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DEVELOPMENT_ECOSYSTEMS.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              className="w-full sm:w-64"
              aria-label="搜索工具、版本或路径"
              placeholder="搜索工具、版本或路径"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {tab === "tools" ? (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按可用性筛选">
              <FilterChip
                active={!onlyIssues}
                onClick={() =>
                  update({ tab, tool: toolId, source: sourceId, ecosystem: ecosystem === "all" ? null : ecosystem })
                }
              >
                全部 {allTools.length}
              </FilterChip>
              {counts.issue > 0 && (
                <FilterChip
                  active={onlyIssues}
                  onClick={() =>
                    update({
                      tab,
                      tool: toolId,
                      source: sourceId,
                      ecosystem: ecosystem === "all" ? null : ecosystem,
                      health: onlyIssues ? null : "issue",
                    })
                  }
                >
                  <HealthMark health="issue" />
                  <span className="tabular-nums">{counts.issue}</span>
                </FilterChip>
              )}
              <span className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                {counts.unknown > 0 && <span>待验证 {counts.unknown}</span>}
                {counts.missing > 0 && <span>未安装 {counts.missing}</span>}
                {counts.ready > 0 && <span>可运行 {counts.ready}</span>}
              </span>
            </div>
          ) : (
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-muted-foreground/70">证据</span>
              {(["verified", "observed", "inferred", "unknown"] as const).map((status) => {
                const total = allSources.filter((source) => source.status === status).length;
                if (!total) return null;
                return (
                  <span key={status}>
                    {SOURCE_STATUS[status]} {total}
                  </span>
                );
              })}
            </div>
          )}
          <p className="text-muted-foreground text-xs" role="status" aria-live="polite" aria-label="筛选结果">
            {tab === "tools"
              ? `显示 ${tools.length} / ${allTools.length} 个工具`
              : `显示 ${visibleSources.length} / ${allSources.length} 个软件源`}
            {scan.data && ` · 检查于 ${new Date(scan.data.checkedAtMs).toLocaleString()}`}
          </p>
        </div>

        {scan.error && <QueryErrorState title="环境检测失败" error={scan.error} onRetry={() => void scan.refetch()} />}
        {tab === "sources" && sources.error && (
          <QueryErrorState title="软件源扫描失败" error={sources.error} onRetry={() => void sources.refetch()} />
        )}

        {!scan.error && tab === "tools" && (
          <ToolTable
            loading={scan.isPending}
            tools={tools}
            issues={scan.data?.issues ?? []}
            latest={latestByTool}
            onManage={openTool}
            onOpenEnv={() => navigate(ROUTES.env)}
            onClearFilters={clearFilters}
          />
        )}
        {!sources.error && tab === "sources" && (
          <SourceTable
            loading={sources.isPending}
            sources={visibleSources}
            onConfigure={(id) =>
              update({ tab: "sources", source: id, ecosystem: ecosystem === "all" ? null : ecosystem })
            }
            onClearFilters={clearFilters}
          />
        )}

        {scan.data && tab === "tools" && (
          <details className="rounded-md border p-3">
            <summary className="cursor-pointer text-sm">PATH · {scan.data.pathEntries.length}</summary>
            <p className="text-muted-foreground my-3 text-xs">
              {scan.data.context} · {scan.data.directory}
            </p>
            <div
              role="region"
              aria-label="当前应用进程 PATH 目录"
              tabIndex={scan.data.pathEntries.length > 0 ? 0 : undefined}
              className="focus-windows max-h-72 overflow-auto"
            >
              {scan.data.pathEntries.length > 0 ? (
                <ol className="space-y-1.5">
                  {scan.data.pathEntries.map((entry) => (
                    <li key={entry.index} className="flex flex-wrap items-center gap-2 font-mono text-xs">
                      <span>{entry.index + 1}.</span>
                      <span className="break-all">{entry.path}</span>
                      {!entry.exists && <span className="text-warning">当前不可访问</span>}
                      {entry.duplicate && <span className="text-muted-foreground">重复项</span>}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-muted-foreground py-2 text-sm">当前进程 PATH 中没有目录条目。</p>
              )}
            </div>
          </details>
        )}
      </div>

      {selectedTool && (
        <ToolDetailSheet
          key={selectedTool.id}
          tool={selectedTool}
          tools={allTools}
          facts={scan.data?.facts ?? []}
          running={running}
          onOpenTool={openTool}
          onClose={() => update({ tab: "tools", ecosystem: ecosystem === "all" ? null : ecosystem })}
        />
      )}
      {selectedSource && (
        <SourceDetailSheet
          key={selectedSource.id}
          source={selectedSource}
          onApplied={() => {
            void sources.refetch();
            void client.invalidateQueries({ queryKey: ["mirrors"] });
          }}
          onClose={() => update({ tab: "sources", ecosystem: ecosystem === "all" ? null : ecosystem })}
        />
      )}
      {panel === "operations" && <OperationsSheet onClose={() => setPanel(null)} />}
      {panel === "backups" && <BackupsSheet onClose={() => setPanel(null)} />}
    </>
  );
}

function FilterChip({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`focus-windows inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors ${
        active ? "border-primary bg-primary/5 text-foreground" : "text-muted-foreground hover:bg-control-hover"
      } disabled:pointer-events-none`}
    >
      {children}
    </button>
  );
}

function ToolTable({
  loading,
  tools,
  issues,
  latest,
  onManage,
  onOpenEnv,
  onClearFilters,
}: {
  loading: boolean;
  tools: WorkbenchTool[];
  issues: WorkbenchIssue[];
  latest: Map<string, WorkbenchOperation>;
  onManage: (id: string) => void;
  onOpenEnv: () => void;
  onClearFilters: () => void;
}) {
  if (loading) {
    return (
      <div role="status" className="flex items-center gap-3 rounded-md border p-6 text-sm">
        <Spinner />
        正在检查工具路径和版本，首次检测可能需要几十秒。
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-md border">
      <DataGridTable aria-label="开发工具状态">
        <DataGridHeader>
          <DataGridRow className="hover:bg-transparent">
            <DataGridHead className="w-24">状态</DataGridHead>
            <DataGridHead className="w-[18%]">工具</DataGridHead>
            <DataGridHead className="w-36">当前版本</DataGridHead>
            <DataGridHead className="hidden @min-[64rem]/page:table-cell">路径</DataGridHead>
            <DataGridHead className="hidden w-28 @min-[52rem]/page:table-cell">管理来源</DataGridHead>
            <DataGridHead className="w-20 text-right">操作</DataGridHead>
          </DataGridRow>
        </DataGridHeader>
        <tbody>
          {tools.map((tool) => {
            const issue = issues.find((item) => item.toolId === tool.id);
            const path = toolPath(tool);
            return (
              <ToolRows
                key={tool.id}
                tool={tool}
                issue={issue}
                path={path}
                last={latest.get(tool.id)}
                onManage={() => onManage(tool.id)}
                onOpenEnv={onOpenEnv}
              />
            );
          })}
        </tbody>
      </DataGridTable>
      {tools.length === 0 && (
        <div className="border-t p-4">
          <EmptyState
            className="border-0 bg-transparent px-0 py-0"
            illustration={<SearchArt className="w-[160px]" />}
            title={STATE_COPY["no-results"].title}
            description="当前搜索、生态或可用性筛选排除了全部工具。"
            quote={STATE_COPY["no-results"].quote}
            quoteBy={STATE_COPY["no-results"].quoteBy}
            action={
              <Button type="button" size="sm" variant="outline" onClick={onClearFilters}>
                {STATE_COPY["no-results"].action}
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}

function ToolRows({
  tool,
  issue,
  path,
  last,
  onManage,
  onOpenEnv,
}: {
  tool: WorkbenchTool;
  issue: WorkbenchIssue | undefined;
  path: string | null;
  last: WorkbenchOperation | undefined;
  onManage: () => void;
  onOpenEnv: () => void;
}) {
  const health = toolHealth(tool, !!issue);
  const pathIssue = !!issue && /PATH/i.test(issue.title);
  return (
    <>
      <DataGridRow>
        <DataGridCell className="py-1">
          <HealthMark health={health} />
        </DataGridCell>
        <DataGridCell className="py-1 font-medium">{tool.label}</DataGridCell>
        <DataGridCell className="text-muted-foreground py-1 font-mono text-xs tabular-nums">
          <span className="block">{toolVersion(tool) ?? "—"}</span>
          {last && (
            <span className="text-muted-foreground/70 block text-[11px]">
              {relativeTime(last.finishedAtMs ?? last.startedAtMs)} · {OPERATION_STATES[last.state] ?? last.state}
            </span>
          )}
        </DataGridCell>
        <DataGridCell className="text-muted-foreground hidden max-w-0 truncate py-1 font-mono text-xs @min-[64rem]/page:table-cell">
          <span title={path ?? undefined}>{path ?? "当前 PATH 没有可用入口"}</span>
        </DataGridCell>
        <DataGridCell className="text-muted-foreground hidden py-1 text-xs @min-[52rem]/page:table-cell">
          {managerLabel(activeInstance(tool)?.manager)}
        </DataGridCell>
        <DataGridCell className="py-1 text-right">
          <Button variant="outline" size="sm" onClick={onManage} aria-label={`管理 ${tool.label}`}>
            管理
          </Button>
        </DataGridCell>
      </DataGridRow>
      {issue && (
        <DataGridRow className="hover:bg-transparent">
          <DataGridCell colSpan={6} className="pt-0 pb-2">
            <div className="border-warning/60 ml-24 flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 py-0.5 pl-3">
              <p className="text-sm">
                <span className="font-medium">{issue.title}</span>
                <span className="text-muted-foreground"> · </span>
                <span className="text-muted-foreground text-xs">{issue.action}</span>
              </p>
              {pathIssue && (
                <Button variant="outline" size="sm" onClick={onOpenEnv}>
                  打开环境变量
                </Button>
              )}
            </div>
          </DataGridCell>
        </DataGridRow>
      )}
    </>
  );
}

function SourceTable({
  loading,
  sources,
  onConfigure,
  onClearFilters,
}: {
  loading: boolean;
  sources: WorkbenchSource[];
  onConfigure: (id: string) => void;
  onClearFilters: () => void;
}) {
  if (loading) {
    return (
      <div role="status" className="flex items-center gap-3 rounded-md border p-6 text-sm">
        <Spinner />
        正在读取软件源…
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-md border">
      <DataGridTable aria-label="软件源状态">
        <DataGridHeader>
          <DataGridRow className="hover:bg-transparent">
            <DataGridHead className="w-[18%]">软件源</DataGridHead>
            <DataGridHead>当前地址</DataGridHead>
            <DataGridHead className="hidden w-[16%] @min-[64rem]/page:table-cell">来源</DataGridHead>
            <DataGridHead className="w-20">证据</DataGridHead>
            <DataGridHead className="w-20 text-right">操作</DataGridHead>
          </DataGridRow>
        </DataGridHeader>
        <tbody>
          {sources.map((source) => (
            <DataGridRow key={source.id}>
              <DataGridCell className="py-1 font-medium">{source.label}</DataGridCell>
              <DataGridCell className="text-muted-foreground max-w-0 truncate py-1 font-mono text-xs">
                <span title={source.value ?? undefined}>{source.value ?? "地址待确认"}</span>
              </DataGridCell>
              <DataGridCell className="text-muted-foreground hidden max-w-0 truncate py-1 text-xs @min-[64rem]/page:table-cell">
                {source.origin}
              </DataGridCell>
              <DataGridCell className="py-1">
                <EvidenceMark status={source.status} />
              </DataGridCell>
              <DataGridCell className="py-1 text-right">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onConfigure(source.id)}
                  aria-label={`配置 ${source.label}`}
                >
                  配置
                </Button>
              </DataGridCell>
            </DataGridRow>
          ))}
        </tbody>
      </DataGridTable>
      {sources.length === 0 && (
        <div className="border-t p-4">
          <EmptyState
            className="border-0 bg-transparent px-0 py-0"
            illustration={<SearchArt className="w-[160px]" />}
            title={STATE_COPY["no-results"].title}
            description="当前搜索或生态筛选排除了全部软件源。"
            quote={STATE_COPY["no-results"].quote}
            quoteBy={STATE_COPY["no-results"].quoteBy}
            action={
              <Button type="button" size="sm" variant="outline" onClick={onClearFilters}>
                {STATE_COPY["no-results"].action}
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}
