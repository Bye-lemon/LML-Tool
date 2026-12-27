import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ROUTES } from "@/lib/routes";
import { Download, RefreshCw, Search } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HealthMark } from "@/components/development/WorkbenchStatus";
import { EcosystemPanel } from "@/components/development/EcosystemPanel";
import { EcosystemRail } from "@/components/development/EcosystemRail";
import { PathEvidenceDialog } from "@/components/development/PathEvidenceDialog";
import { SourceEditor } from "@/components/development/SourceEditor";
import { SourceTreeRail } from "@/components/development/SourceTreeRail";
import { ToolDetailSheet } from "@/components/development/ToolDetailSheet";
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
import type { WorkbenchOperation, WorkbenchTool } from "@/lib/generated/specta-bindings";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type Tab = "tools" | "sources";

export default function DevelopmentWorkbenchPage() {
  const client = useQueryClient();
  const scan = useDevelopmentScan();
  const operations = useDevelopmentOperations();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<"operations" | "backups" | "path" | null>(null);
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
  const issueCounts = issueCountsByGroup(allTools, issueToolIds);
  const groupSources = sourcesOfGroup(allSources, group);
  const selectedSource = allSources.find((source) => source.id === sourceId) ?? groupSources[0] ?? allSources[0];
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
  function openSource(id: string, nextGroup: WorkbenchGroupId = group.id) {
    update({ tab: "sources", source: id, ecosystem: nextGroup });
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
            {scan.data && (
              <Button variant="outline" size="sm" onClick={() => setPanel("path")}>
                PATH · {scan.data.pathEntries.length}
              </Button>
            )}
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
      <div className="@container/dev min-w-0 space-y-3">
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
          <div className="grid min-w-0 gap-3 @min-[44rem]/dev:grid-cols-[15rem_minmax(0,1fr)] @min-[44rem]/dev:items-start @min-[64rem]/dev:grid-cols-[16.5rem_minmax(0,1fr)]">
            <EcosystemRail
              label="工具分组"
              counts={toolCounts}
              issueCounts={issueCounts}
              selected={group.id}
              onSelect={selectGroup}
              header={
                <div className="relative flex items-center">
                  <Search className="text-muted-foreground pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
                  <Input
                    className="h-8 w-full pl-8 text-xs"
                    aria-label="搜索工具、版本或路径"
                    placeholder="搜索工具、版本或路径"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </div>
              }
            />
            <div className="flex min-w-0 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-xs" role="status" aria-label="筛选结果">
                  <span className="text-foreground font-medium">{group.label}</span>
                  {" · "}显示 {visiblePanels.length} / {panelTools.length} 个生态面板
                  {scan.data && ` · 检查于 ${new Date(scan.data.checkedAtMs).toLocaleString()}`}
                </p>
                {groupIssueCount > 0 && (
                  <div
                    role="group"
                    aria-label="按可用性筛选"
                    className="border-warning/40 bg-warning-surface/30 flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1"
                  >
                    <HealthMark health="issue" />
                    <span className="text-xs">{groupIssueCount} 个工具需要处理</span>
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
              </div>
              {scan.isPending ? (
                <div className="flex items-center gap-3 rounded-lg border p-6 text-sm" role="status">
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
                    collapsible={panelTools.length > 1}
                    expanded={panelTools.length <= 1 || activePanel === tool.id}
                    onToggle={() =>
                      setExpanded(
                        activePanel === tool.id ? { group: group.id, tool: "" } : { group: group.id, tool: tool.id },
                      )
                    }
                    onOpenTool={openTool}
                    onOpenSource={(id) => openSource(id, group.id)}
                    onOpenEnv={() => navigate(ROUTES.env)}
                  />
                ))
              )}
            </div>
          </div>
        )}
        {!sources.error && tab === "sources" && (
          <div className="grid min-w-0 gap-3 @min-[44rem]/dev:grid-cols-[16.5rem_minmax(0,1fr)] @min-[44rem]/dev:items-start @min-[64rem]/dev:grid-cols-[18rem_minmax(0,1fr)]">
            <SourceTreeRail
              sources={allSources}
              selectedGroup={group.id}
              selectedSourceId={selectedSource?.id}
              search={search}
              onSearchChange={setSearch}
              onSelectSource={(nextGroup, id) => openSource(id, nextGroup)}
            />
            {sources.isPending ? (
              <div className="flex items-center gap-3 rounded-lg border p-6 text-sm" role="status">
                <Spinner />
                正在读取软件源…
              </div>
            ) : selectedSource ? (
              <SourceEditor
                key={selectedSource.id}
                source={selectedSource}
                onApplied={() => {
                  void sources.refetch();
                  void client.invalidateQueries({ queryKey: ["env"] });
                }}
              />
            ) : (
              <EmptyState
                className="self-start"
                illustration={<DrawerArt className="w-[168px]" />}
                title={STATE_COPY.unconfigured.title}
                description={STATE_COPY.unconfigured.description}
                quote={STATE_COPY.unconfigured.quote}
                quoteBy={STATE_COPY.unconfigured.quoteBy}
              />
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
          onOpenSource={(id) => openSource(id, group.id)}
          onClose={closeTool}
        />
      )}
      {panel === "path" && scan.data && <PathEvidenceDialog scan={scan.data} onClose={() => setPanel(null)} />}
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

function toolCountsByGroup(tools: WorkbenchTool[]) {
  const counts = { base: 0, javascript: 0, python: 0, rust: 0, go: 0 } as Record<WorkbenchGroupId, number>;
  for (const group of WORKBENCH_GROUPS) counts[group.id] = panelsOf(tools, group).length;
  return counts;
}

function issueCountsByGroup(tools: WorkbenchTool[], issueToolIds: Set<string>) {
  const counts = { base: 0, javascript: 0, python: 0, rust: 0, go: 0 } as Record<WorkbenchGroupId, number>;
  for (const group of WORKBENCH_GROUPS) {
    counts[group.id] = panelsOf(tools, group).filter(
      (tool) => toolHealth(tool, issueToolIds.has(tool.id)) === "issue",
    ).length;
  }
  return counts;
}
