import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RefreshCw, Download, CircleCheck, AlertTriangle } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { WorkbenchFilter, ToolStatus, RelatedSourceLink } from "@/components/development/WorkbenchControls";
import { useDevelopmentScan } from "@/hooks/useDevelopmentWorkbench";
import { downloadDevelopmentReport, filterDevelopmentTools } from "@/lib/development-workbench";

export default function DiagnosticsPage() {
  const query = useDevelopmentScan();
  const [params, setParams] = useSearchParams();
  const ecosystem = params.get("ecosystem") || "all";
  const [search, setSearch] = useState("");
  const tools = filterDevelopmentTools(query.data?.tools ?? [], ecosystem, search);
  const issues = query.data?.issues.filter((issue) => tools.some((tool) => tool.id === issue.toolId)) ?? [];
  const facts = query.data?.facts.filter((fact) => tools.some((tool) => tool.id === fact.toolId)) ?? [];
  return (
    <>
      <ToolPageHead
        title="环境诊断"
        help="检测命令实际命中的路径和版本。多版本共存与缺少可选工具不会自动判为故障；原始证据可在工具详情中打开查看。"
        actions={
          <>
            <Button
              variant="outline"
              disabled={!query.data}
              onClick={() => downloadDevelopmentReport(`development-diagnostics-${Date.now()}.json`, query.data)}
            >
              <Download className="h-4 w-4" />
              导出诊断
            </Button>
            <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
              {query.isFetching ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}重新检测
            </Button>
          </>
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
            正在检查工具路径和版本，首次检测可能需要几十秒。
          </div>
        )}
        {query.error && (
          <QueryErrorState title="环境检测失败" error={query.error} onRetry={() => void query.refetch()} />
        )}
        {query.data && (
          <>
            <div
              role="status"
              aria-label="当前筛选结果"
              aria-live="polite"
              aria-atomic="true"
              className="bg-muted/20 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-xs"
            >
              <span>
                工具 <strong className="tabular-nums">{tools.length}</strong>
              </span>
              <span>
                需要处理 <strong className="tabular-nums">{issues.length}</strong>
              </span>
              <span>
                运行时证据 <strong className="tabular-nums">{facts.length}</strong>
              </span>
              <span>
                PATH <strong className="tabular-nums">{query.data.pathEntries.length}</strong>
              </span>
            </div>
            <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <p>{query.data.context}</p>
              <p>
                检查时间：{new Date(query.data.checkedAtMs).toLocaleString()} · {query.data.directory}
              </p>
            </div>
            <div className="grid items-start gap-3 @min-[54rem]/page:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
              <section aria-labelledby="development-issues" className="min-w-0 space-y-2 rounded-md border p-3">
                <div className="flex items-center gap-2">
                  <h2 id="development-issues" className="text-sm font-semibold">
                    需要处理
                  </h2>
                  <Badge variant={issues.length ? "warning" : "secondary"}>{issues.length}</Badge>
                </div>
                {issues.length === 0 ? (
                  <div className="flex items-center gap-3 rounded-md border p-4">
                    <CircleCheck className="text-success h-5 w-5" />
                    <p className="text-sm">当前筛选范围内未发现已识别的问题。未安装项和未覆盖的检查不计入通过。</p>
                  </div>
                ) : (
                  <StaggerList className="max-h-[60dvh] space-y-2 overflow-y-auto">
                    {issues.map((issue) => (
                      <article key={issue.id} className="space-y-2 rounded-md border p-3">
                        <div className="flex items-center gap-2">
                          <AlertTriangle
                            className={issue.severity === "error" ? "text-destructive h-4 w-4" : "text-warning h-4 w-4"}
                          />
                          <h3 className="font-medium">{issue.title}</h3>
                        </div>
                        <pre className="text-muted-foreground max-h-36 overflow-auto font-mono text-xs break-all whitespace-pre-wrap">
                          {issue.detail}
                        </pre>
                        <p className="text-sm">{issue.action}</p>
                        <Button variant="outline" size="sm" asChild>
                          <Link to={`/toolchains/install?tool=${encodeURIComponent(issue.toolId)}`}>
                            查看 {issue.toolId} 安装与管理
                          </Link>
                        </Button>
                      </article>
                    ))}
                  </StaggerList>
                )}
              </section>
              <section aria-labelledby="development-tools" className="min-w-0 space-y-2 rounded-md border p-3">
                <h2 id="development-tools" className="text-sm font-semibold">
                  工具状态 · {tools.length}
                </h2>
                <StaggerList className="responsive-fields max-h-[60dvh] gap-2 overflow-y-auto">
                  {tools.map((tool) => (
                    <Link
                      key={tool.id}
                      to={`/toolchains/install?tool=${tool.id}`}
                      className="interactive-card block space-y-1 rounded-md border p-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{tool.label}</span>
                        <ToolStatus status={tool.status} />
                      </div>
                      <p className="text-muted-foreground truncate font-mono text-xs">
                        {tool.instances.find((i) => i.active)?.version ??
                          (tool.instances.length ? `${tool.instances.length} 个安装位置` : "可按需安装")}
                      </p>
                    </Link>
                  ))}
                </StaggerList>
                {tools.length === 0 && <p className="text-muted-foreground py-4 text-sm">没有匹配的工具。</p>}
              </section>
            </div>
            <div className="responsive-panels gap-3">
              <details className="min-w-0 rounded-md border p-3">
                <summary className="cursor-pointer text-sm font-medium">运行时证据 · {facts.length}</summary>
                {facts.length === 0 && (
                  <p className="text-muted-foreground p-4 text-sm">当前筛选范围没有额外的运行时证据。</p>
                )}
                <div className="mt-3 max-h-72 space-y-3 overflow-y-auto">
                  {facts.map((fact) => (
                    <div key={`${fact.toolId}-${fact.label}`}>
                      <h3 className="mb-2 text-sm font-medium">
                        {fact.label}
                        {fact.status === "unknown" ? " · 未确认" : ""}
                      </h3>
                      <RawOutputDialog title={fact.label} output={fact.value} />
                    </div>
                  ))}
                </div>
              </details>
              <details className="min-w-0 rounded-md border p-3">
                <summary className="cursor-pointer text-sm font-medium">PATH · {query.data.pathEntries.length}</summary>
                <p id="development-path-help" className="text-muted-foreground my-3 text-xs">
                  不存在的目录可能来自未挂载磁盘；不自动删除或重排。只读列出当前应用进程 PATH。
                </p>
                <div
                  role="region"
                  aria-label="当前应用进程 PATH 目录"
                  aria-describedby="development-path-help"
                  tabIndex={query.data.pathEntries.length > 0 ? 0 : undefined}
                  className="focus-windows max-h-72 overflow-auto"
                >
                  {query.data.pathEntries.length > 0 ? (
                    <ol className="space-y-2">
                      {query.data.pathEntries.map((entry) => (
                        <li key={entry.index} className="flex flex-wrap items-center gap-2 font-mono text-xs">
                          <span>{entry.index + 1}.</span>
                          <span className="break-all">{entry.path}</span>
                          {!entry.exists && <Badge variant="outline">当前不可访问</Badge>}
                          {entry.duplicate && <Badge variant="outline">重复项</Badge>}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-muted-foreground py-2 text-sm">当前进程 PATH 中没有目录条目。</p>
                  )}
                </div>
              </details>
            </div>
            <RelatedSourceLink ecosystem={ecosystem} />
          </>
        )}
      </div>
    </>
  );
}
