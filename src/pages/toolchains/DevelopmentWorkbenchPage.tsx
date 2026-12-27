import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ROUTES } from "@/lib/routes";
import { Download, RefreshCw } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HealthMark, EvidenceMark } from "@/components/development/WorkbenchStatus";
import { EcosystemPanel } from "@/components/development/EcosystemPanel";
import { EcosystemRail } from "@/components/development/EcosystemRail";
import { SourceEditor } from "@/components/development/SourceEditor";
import { ToolDetailSheet } from "@/components/development/ToolDetailSheet";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { OperationsSheet } from "@/components/development/OperationsSheet";
import { BackupsSheet } from "@/components/development/BackupsSheet";
import {
  WORKBENCH_GROUPS,
  componentChips,
  panelsOf,
  resolveGroup,
  sourcesOfGroup,
  type DetailTab,
  type WorkbenchGroupId,
} from "@/components/development/workbench-model";
import { developmentKeys, useDevelopmentOperations, useDevelopmentScan } from "@/hooks/useDevelopmentWorkbench";
import { downloadDevelopmentReport, isDevelopmentOperationActive, toolHealth } from "@/lib/development-workbench";
import { STATE_COPY } from "@/lib/state-copy";
import * as api from "@/lib/development-workbench-api";
import type {
  WorkbenchOperation,
  WorkbenchSource_Serialize as WorkbenchSource,
  WorkbenchTool,
} from "@/lib/generated/specta-bindings";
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
  const [detailTab, setDetailTab] = useState<DetailTab>("overview");
  const [expanded, setExpanded] = useState<{ group: WorkbenchGroupId; tool: string } | null>(null);
  const tab: Tab = params.get("tab") === "sources" ? "sources" : "tools";
  const group = resolveGroup(params.get("ecosystem"));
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
  const healthOf = (tool: WorkbenchTool) => toolHealth(tool, issueToolIds.has(tool.id));
  const panelTools = panelsOf(allTools, group);
  const visiblePanels = panelTools.filter(
    (tool) => (!onlyIssues || healthOf(tool) === "issue") && matchesSearch(tool, allTools, search),
  );
  const groupIssueCount = panelTools.filter((tool) => healthOf(tool) === "issue").length;
  const toolCounts = toolCountsByGroup(allTools);
  const groupSources = sourcesOfGroup(allSources, group);
  const visibleSources = filterSources(groupSources, search);
  const selectedSource = groupSources.find((source) => source.id === sourceId) ?? visibleSources[0] ?? groupSources[0];
  const running = operations.data?.some(isDevelopmentOperationActive) ?? false;
  const latestByTool = new Map<string, WorkbenchOperation>();
  for (const operation of operations.data ?? []) {
    if (!latestByTool.has(operation.tool)) latestByTool.set(operation.tool, operation);
  }
  const selectedTool = allTools.find((tool) => tool.id === toolId);
  const fetching = scan.isFetching || sources.isFetching;
  const activePanel = expanded?.group === group.id ? expanded.tool : group.primary;

  function update(next: Record<string, string | null>) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value);
    setParams(query, { replace: true });
  }
  function selectGroup(id: WorkbenchGroupId) {
    const next = WORKBENCH_GROUPS.find((item) => item.id === id);
    const firstSource = allSources.find((source) => next?.ecosystems.includes(source.ecosystem));
    update({ tab, ecosystem: id, tool: toolId, source: tab === "sources" ? (firstSource?.id ?? null) : sourceId });
  }
  function openTool(id: string, targetTab: DetailTab = "overview") {
    setDetailTab(targetTab);
    update({ tab: "tools", tool: id, ecosystem: group.id });
  }
  function closeTool() {
    setDetailTab("overview");
    update({ tab: "tools", ecosystem: group.id });
  }
  function openSource(id: string) {
    update({ tab: "sources", source: id, ecosystem: group.id });
  }
  function refresh() {
    void scan.refetch();
    void client.invalidateQueries({ queryKey: developmentKeys.installations });
    if (tab === "sources") void sources.refetch();
  }
  function clearFilters() {
    setSearch("");
    update({ tab, ecosystem: group.id, source: sourceId });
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
        help="管理器由 WinGet 安装，运行时由各自管理器管版本；没有管理器的工具按 WinGet 单版本升级。软件源显示的是证据强度，不是故障判定。"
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
        <Tabs value={tab} onValueChange={(value) => update({ tab: value, ecosystem: group.id })}>
          <TabsList aria-label="开发环境视图">
            <TabsTrigger value="tools">工具 {allTools.length}</TabsTrigger>
            <TabsTrigger value="sources">软件源 {allSources.length}</TabsTrigger>
          </TabsList>
        </Tabs>
        {scan.error && <QueryErrorState title="环境检测失败" error={scan.error} onRetry={() => void scan.refetch()} />}
        {tab === "sources" && sources.error && (
          <QueryErrorState title="软件源扫描失败" error={sources.error} onRetry={() => void sources.refetch()} />
        )}
        {!scan.error && tab === "tools" && (
          <div className="flex items-start gap-3">
            <EcosystemRail label="工具分组" counts={toolCounts} selected={group.id} onSelect={selectGroup} />
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {groupIssueCount > 0 && (
                <div
                  role="group"
                  aria-label="按可用性筛选"
                  className="border-warning/40 bg-warning-surface/30 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2"
                >
                  <HealthMark health="issue" />
                  <span className="text-sm">{groupIssueCount} 个工具需要处理</span>
                  <div className="grow" />
                  <Button
                    size="sm"
                    variant={onlyIssues ? "secondary" : "outline"}
                    aria-pressed={onlyIssues}
                    onClick={() =>
                      update({
                        tab,
                        ecosystem: group.id,
                        tool: toolId,
                        source: sourceId,
                        health: onlyIssues ? null : "issue",
                      })
                    }
                  >
                    {onlyIssues ? "看全部" : "只看需要处理"}
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="w-56"
                  aria-label="搜索工具、版本或路径"
                  placeholder="搜索工具、版本或路径"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <p className="text-muted-foreground text-xs" role="status" aria-label="筛选结果">
                  显示 {visiblePanels.length} / {panelTools.length} 个生态面板
                  {scan.data && ` · 检查于 ${new Date(scan.data.checkedAtMs).toLocaleString()}`}
                </p>
              </div>
              {scan.isPending ? (
                <div className="flex items-center gap-3 rounded-md border p-6 text-sm" role="status">
                  <Spinner />
                  正在检查工具路径和版本，首次检测可能需要几十秒。
                </div>
              ) : visiblePanels.length === 0 ? (
                <EmptyState
                  illustration={<SearchArt className="w-[160px]" />}
                  title={search.trim() || onlyIssues ? STATE_COPY["no-results"].title : STATE_COPY.empty.title}
                  description={
                    search.trim() || onlyIssues ? STATE_COPY["no-results"].description : STATE_COPY.empty.description
                  }
                  quote={search.trim() || onlyIssues ? STATE_COPY["no-results"].quote : STATE_COPY.empty.quote}
                  quoteBy={search.trim() || onlyIssues ? STATE_COPY["no-results"].quoteBy : STATE_COPY.empty.quoteBy}
                  action={
                    search.trim() || onlyIssues ? (
                      <Button type="button" size="sm" variant="outline" onClick={clearFilters}>
                        {STATE_COPY["no-results"].action}
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                visiblePanels.map((tool) => (
                  <EcosystemPanel
                    key={tool.id}
                    tool={tool}
                    tools={allTools}
                    sources={allSources}
                    facts={scan.data?.facts ?? []}
                    issue={(scan.data?.issues ?? []).find((item) => item.toolId === tool.id)}
                    last={latestByTool.get(tool.id)}
                    running={running}
                    expanded={activePanel === tool.id}
                    onToggle={() =>
                      setExpanded(
                        activePanel === tool.id ? { group: group.id, tool: "" } : { group: group.id, tool: tool.id },
                      )
                    }
                    onOpenTool={openTool}
                    onOpenSource={openSource}
                    onOpenEnv={() => navigate(ROUTES.env)}
                  />
                ))
              )}
              {scan.data && (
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
          </div>
        )}
        {!sources.error && tab === "sources" && (
          <div className="flex items-start gap-3">
            <EcosystemRail
              label="软件源分组"
              counts={sourceCountsByGroup(allSources)}
              selected={group.id}
              onSelect={selectGroup}
            />
            {groupSources.length === 0 ? (
              <EmptyState
                className="flex-1 self-start"
                illustration={<DrawerArt className="w-[168px]" />}
                title={STATE_COPY.unconfigured.title}
                description={STATE_COPY.unconfigured.description}
                quote={STATE_COPY.unconfigured.quote}
                quoteBy={STATE_COPY.unconfigured.quoteBy}
              />
            ) : (
              <div className="grid min-w-0 flex-1 gap-3 @min-[56rem]/page:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
                <section className="space-y-2 self-start rounded-md border p-3.5" aria-label={`${group.label} 软件源`}>
                  <header className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold">{group.label}</h2>
                    <span className="text-muted-foreground text-xs">{groupSources.length} 个源</span>
                  </header>
                  {sources.isPending ? (
                    <div className="flex items-center gap-3 rounded-md border p-6 text-sm" role="status">
                      <Spinner />
                      正在读取软件源…
                    </div>
                  ) : (
                    <>
                      <Input
                        className="w-full"
                        aria-label="搜索软件源"
                        placeholder="搜索软件源"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                      <div className="rounded-md border">
                        {visibleSources.map((source) => (
                          <WorkbenchListRow
                            key={source.id}
                            title={<span className="font-medium">{source.label}</span>}
                            description={source.value ?? "地址待确认"}
                            meta={<EvidenceMark status={source.status} />}
                            actions={
                              <Button
                                size="sm"
                                variant={selectedSource?.id === source.id ? "secondary" : "outline"}
                                aria-pressed={selectedSource?.id === source.id}
                                aria-label={`配置 ${source.label}`}
                                onClick={() => openSource(source.id)}
                              >
                                编辑
                              </Button>
                            }
                          />
                        ))}
                        {visibleSources.length === 0 && (
                          <EmptyState
                            className="border-0 bg-transparent px-3 py-6"
                            illustration={<SearchArt className="w-[132px]" />}
                            title={search.trim() ? STATE_COPY["no-results"].title : STATE_COPY.empty.title}
                            description={
                              search.trim() ? STATE_COPY["no-results"].description : STATE_COPY.empty.description
                            }
                            quote={search.trim() ? STATE_COPY["no-results"].quote : STATE_COPY.empty.quote}
                            quoteBy={search.trim() ? STATE_COPY["no-results"].quoteBy : STATE_COPY.empty.quoteBy}
                            action={
                              search.trim() ? (
                                <Button type="button" size="sm" variant="outline" onClick={clearFilters}>
                                  {STATE_COPY["no-results"].action}
                                </Button>
                              ) : undefined
                            }
                          />
                        )}
                      </div>
                    </>
                  )}
                </section>
                {selectedSource && (
                  <SourceEditor
                    key={selectedSource.id}
                    source={selectedSource}
                    onApplied={() => {
                      void sources.refetch();
                      void client.invalidateQueries({ queryKey: ["env"] });
                    }}
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {selectedTool && (
        <ToolDetailSheet
          key={selectedTool.id}
          tool={selectedTool}
          tools={allTools}
          facts={scan.data?.facts ?? []}
          sources={allSources}
          running={running}
          initialTab={detailTab}
          onOpenTool={openTool}
          onOpenSource={openSource}
          onClose={closeTool}
        />
      )}
      {panel === "operations" && <OperationsSheet onClose={() => setPanel(null)} />}
      {panel === "backups" && <BackupsSheet onClose={() => setPanel(null)} />}
    </>
  );
}

function matchesSearch(tool: WorkbenchTool, tools: WorkbenchTool[], search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return true;
  return [
    tool.id,
    tool.label,
    ...tool.instances.flatMap((instance) => [instance.path, instance.version ?? "", instance.manager]),
    ...componentChips(tool, tools).flatMap((chip) => [chip.label, chip.version ?? ""]),
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

function filterSources(sources: WorkbenchSource[], search: string) {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return sources;
  return sources.filter((source) =>
    [source.id, source.label, source.value ?? "", source.origin].some((value) =>
      value.toLocaleLowerCase().includes(query),
    ),
  );
}

function toolCountsByGroup(tools: WorkbenchTool[]) {
  const counts = { base: 0, javascript: 0, python: 0, rust: 0, go: 0 } as Record<WorkbenchGroupId, number>;
  for (const group of WORKBENCH_GROUPS) counts[group.id] = panelsOf(tools, group).length;
  return counts;
}

function sourceCountsByGroup(sources: WorkbenchSource[]) {
  const counts = { base: 0, javascript: 0, python: 0, rust: 0, go: 0 } as Record<WorkbenchGroupId, number>;
  for (const group of WORKBENCH_GROUPS) counts[group.id] = sourcesOfGroup(sources, group).length;
  return counts;
}
