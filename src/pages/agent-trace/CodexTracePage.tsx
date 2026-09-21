import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Activity, Download, FolderOpen, GitBranch, RefreshCw, Search, Workflow, X } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { TraceMetric, TracePager } from "@/components/agent-trace/TraceCommon";
import { TraceOverview } from "@/components/agent-trace/TraceOverview";
import { TraceTimeline, TraceEvents } from "@/components/agent-trace/TraceTimeline";
import { TraceTokens } from "@/components/agent-trace/TraceTokens";
import { TraceDiagnostics } from "@/components/agent-trace/TraceDiagnostics";
import { TraceEvidenceDialog } from "@/components/agent-trace/TraceEvidenceDialog";
import { TraceAgents } from "@/components/agent-trace/TraceAgents";
import { TraceWorkspaceSection } from "@/components/agent-trace/TraceWorkspaceSection";
import type { TraceFocus } from "@/lib/agent-trace/timeline";
import { traceApi, traceQuery } from "@/lib/agent-trace/api";
import { costTotal, count, dateTime, duration, percent, statusLabels, usd } from "@/lib/agent-trace/metrics";
import { TraceReportDialog } from "@/components/agent-trace/TraceReportDialog";
import { isTauriRuntime } from "@/lib/tools";
import { cn } from "@/lib/utils";

export default function CodexTracePage() {
  const native = isTauriRuntime();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [source, setSource] = useState("");
  const [page, setPage] = useState(0);
  const tab = params.get("tab") ?? "overview";
  const workspaceTab = tab === "agents" ? "timeline" : ["timeline", "raw"].includes(tab) ? tab : "overview";
  const [follow, setFollow] = useState(false);
  const [evidence, setEvidence] = useState<number | null>(null);
  const [evidenceSession, setEvidenceSession] = useState<string | null>(null);
  const [traceFocus, setTraceFocus] = useState<TraceFocus | null>(null);
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const upload = useRef<AbortController | null>(null);
  const catalog = useQuery({
    queryKey: traceQuery.catalog,
    queryFn: traceApi.scan,
    enabled: native,
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const prices = useQuery({
    queryKey: traceQuery.prices,
    queryFn: traceApi.prices,
    enabled: native,
    retry: false,
    staleTime: Infinity,
  });
  const sessions = useMemo(() => catalog.data?.sessions ?? [], [catalog.data?.sessions]);
  const sessionId = params.get("session") || sessions[0]?.id || "";
  const turnId = params.get("turn") || null;
  const analysis = useQuery({
    queryKey: traceQuery.analysis(sessionId, turnId),
    queryFn: () => traceApi.analyze(sessionId, turnId),
    enabled: native && !!sessionId && !busy,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: follow ? 3000 : false,
  });
  const data = analysis.data;
  const selected = sessions.find((s) => s.id === sessionId) ?? data?.session;
  const filtered = useMemo(
    () =>
      sessions.filter(
        (s) =>
          (!project || s.project === project) &&
          (!source || s.sourceId === source) &&
          (!query ||
            `${s.title} ${s.project} ${s.nativeId} ${s.model} ${s.agentName ?? ""}`
              .toLowerCase()
              .includes(query.toLowerCase())),
      ),
    [sessions, project, source, query],
  );
  const projectList = useMemo(() => [...new Set(sessions.map((s) => s.project).filter(Boolean))].sort(), [sessions]);
  const cost = data && prices.isSuccess ? costTotal(data.summary, prices.data) : null;
  function setTab(value: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  }
  function selectSession(id: string) {
    setParams({ session: id });
    setEvidence(null);
    setEvidenceSession(null);
    setTraceFocus(null);
    setFollow(false);
  }
  function selectTurn(id: string | null, nextTab = tab) {
    setParams(id ? { session: sessionId, turn: id, tab: nextTab } : { session: sessionId, tab: nextTab });
    setEvidence(null);
    setTraceFocus(null);
  }
  function locateTrace(focus: TraceFocus, targetSession = sessionId) {
    if (targetSession !== sessionId) {
      setParams({ session: targetSession, tab: "timeline" });
      setFollow(false);
    } else {
      setTab("timeline");
    }
    setTraceFocus(focus);
  }
  async function pick(kind: "file" | "directory") {
    setActionError("");
    setBusy(true);
    try {
      const id = await traceApi.pick(kind);
      if (id) {
        await client.invalidateQueries({ queryKey: traceQuery.catalog });
        if (kind === "file") selectSession(id);
      }
    } catch (e) {
      setActionError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function importFile(files: File[]) {
    const file = files[0];
    if (!file) return;
    setBusy(true);
    setProgress(0);
    setActionError("");
    const controller = new AbortController();
    upload.current = controller;
    try {
      const id = await traceApi.upload(file, setProgress, controller.signal);
      await client.invalidateQueries({ queryKey: traceQuery.catalog });
      selectSession(id);
    } catch (e) {
      setActionError(String(e));
    } finally {
      setBusy(false);
      setProgress(null);
      upload.current = null;
    }
  }
  return (
    <PageShell wide className="!max-w-none">
      <ToolPageHead
        title="Codex 分析"
        help="只读分析本机 Codex rollout 日志。Turn 为一次执行范围；原始日志中的未记录内容无法恢复。所有解析在本机完成，不调用模型。"
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={!native || catalog.isFetching || busy}
              onClick={() => void catalog.refetch()}
            >
              <RefreshCw className={cn("size-4", catalog.isFetching && "animate-spin")} />
              扫描会话
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!data || !prices.isSuccess || reportOpen}
              onClick={() => {
                setFollow(false);
                setReportOpen(true);
              }}
            >
              <Download className="size-4" />
              导出分析报告
            </Button>
          </>
        }
      />
      {!native && (
        <p className="text-warning mb-4 rounded-lg border p-4 text-sm">
          请在 Tauri 桌面应用中使用此工具。浏览器页面无法直接读取本机 Codex 日志。
        </p>
      )}
      {(actionError || catalog.error) && (
        <p role="alert" className="text-destructive border-destructive/30 mb-4 rounded-lg border p-3 text-sm">
          {actionError || String(catalog.error)}
        </p>
      )}
      <div className="grid items-start gap-4 @min-[64rem]/page:grid-cols-[300px_minmax(0,1fr)] @min-[100rem]/page:grid-cols-[360px_minmax(0,1fr)]">
        <aside
          className="bg-card min-w-0 space-y-3 rounded-xl border p-3 @min-[64rem]/page:sticky @min-[64rem]/page:top-4"
          aria-label="Codex 会话库"
        >
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Workflow className="text-muted-foreground size-4" />
              会话库
            </h2>
            <span className="text-muted-foreground font-mono text-xs">{count(sessions.length)}</span>
          </div>
          <FileDropzone
            label="导入 Codex 日志"
            inputLabel="Codex 日志文件"
            accept=".jsonl,.zstd,.zst"
            disabled={!native || busy}
            onNativePick={() => void pick("file")}
            onFiles={(files) => void importFile(files)}
            hint="JSONL / Zstd · 单文件最多 4 GiB"
          />
          {progress != null && (
            <div className="flex items-center gap-2 text-xs" role="status">
              <span>导入 {Math.round(progress * 100)}%</span>
              <Button variant="ghost" size="sm" className="h-6" onClick={() => upload.current?.abort()}>
                <X className="size-3" />
                取消
              </Button>
            </div>
          )}
          <details className="text-xs">
            <summary className="text-muted-foreground cursor-pointer">来源目录</summary>
            <div className="mt-3 space-y-2">
              {catalog.data?.sources.map((s) => (
                <div key={s.id} className="rounded border p-2">
                  <p className="font-medium">
                    {s.label} {!s.available && <span className="text-warning">· 未找到</span>}
                  </p>
                  <p className="text-muted-foreground mt-1 break-all">{s.path}</p>
                </div>
              ))}
              <Button variant="outline" size="sm" disabled={!native || busy} onClick={() => void pick("directory")}>
                <FolderOpen className="size-3.5" />
                添加会话目录
              </Button>
            </div>
          </details>
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" />
            <Input
              aria-label="搜索会话"
              placeholder="标题、项目或会话 ID"
              className="pl-8"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="筛选项目"
              className="bg-background min-w-0 rounded-md border p-2 text-xs"
              value={project}
              onChange={(e) => {
                setProject(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部项目</option>
              {projectList.map((p) => (
                <option key={p} value={p}>
                  {p.split(/[\\/]/).filter(Boolean).at(-1) || p}
                </option>
              ))}
            </select>
            <select
              aria-label="筛选来源"
              className="bg-background min-w-0 rounded-md border p-2 text-xs"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPage(0);
              }}
            >
              <option value="">全部来源</option>
              {catalog.data?.sources
                .filter((s) => s.available)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              <option value="import">已导入</option>
            </select>
          </div>
          <div
            className="max-h-72 overflow-auto pr-1 @min-[64rem]/page:max-h-[max(18rem,calc(100dvh-420px))]"
            aria-label="会话列表"
          >
            <StaggerList className="space-y-1.5" staggerMs={8}>
              {filtered.slice(page, page + 30).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={cn(
                    "interactive-card focus-windows w-full rounded-lg border p-3 text-left",
                    sessionId === s.id ? "border-primary/50 bg-primary/5" : "hover:bg-muted/40 border-transparent",
                  )}
                  aria-pressed={sessionId === s.id}
                  onClick={() => selectSession(s.id)}
                >
                  <div className="line-clamp-2 text-xs leading-relaxed font-medium">
                    {s.parentId && <GitBranch className="mr-1 inline size-3" />}
                    {s.title}
                  </div>
                  <div className="text-muted-foreground mt-2 truncate text-[10px]">
                    {s.project.split(/[\\/]/).filter(Boolean).at(-1) || "项目未记录"} · {s.model || "模型待分析"}
                  </div>
                  <div className="text-muted-foreground mt-1 text-[10px]">
                    {new Date(s.modifiedAt).toLocaleDateString("zh-CN")}
                    {s.archived ? " · 已归档" : ""}
                    {s.sourceId === "import" ? " · 导入" : ""}
                  </div>
                </button>
              ))}
            </StaggerList>
            {!filtered.length && (
              <p className="text-muted-foreground py-6 text-center text-xs">
                {catalog.isFetching ? "正在发现会话…" : "没有匹配的会话"}
              </p>
            )}
          </div>
          {filtered.length > 30 && <TracePager offset={page} total={filtered.length} size={30} onChange={setPage} />}
          {!!catalog.data?.warnings.length && (
            <details className="text-warning text-xs">
              <summary className="cursor-pointer">扫描诊断（{catalog.data.warnings.length}）</summary>
              <ul className="mt-2 space-y-2 break-words">
                {catalog.data.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </aside>
        <main className="min-w-0 space-y-3" aria-label="Codex Trace 工作区">
          {selected && (
            <div className="bg-card space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="text-base leading-relaxed font-semibold break-words">{selected.title}</h2>
                </div>
                <Button
                  size="sm"
                  variant={follow ? "secondary" : "outline"}
                  disabled={!native || !sessionId}
                  aria-pressed={follow}
                  onClick={() => setFollow((v) => !v)}
                >
                  <Activity className="size-3.5" />
                  {follow ? "正在跟随" : "跟随更新"}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="trace-turn" className="text-muted-foreground text-xs">
                  分析范围
                </label>
                <select
                  id="trace-turn"
                  className="bg-background h-8 max-w-full min-w-0 rounded-md border px-2 text-xs sm:max-w-lg"
                  value={turnId ?? ""}
                  onChange={(e) => selectTurn(e.target.value || null)}
                >
                  <option value="">全会话（不含子 Agent）</option>
                  {data?.turns.map((t, i) => (
                    <option key={t.id} value={t.id}>
                      Turn {i + 1} · {t.title.slice(0, 60)}
                    </option>
                  ))}
                </select>
                {data && (
                  <Badge variant="secondary">
                    {turnId
                      ? statusLabels[data.turns.find((t) => t.id === turnId)?.status ?? "unknown"]
                      : `${data.turns.length} 个 Turn`}
                  </Badge>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto h-7 text-xs"
                  disabled={analysis.isFetching || !native}
                  onClick={() => void analysis.refetch()}
                >
                  <RefreshCw className={cn("size-3.5", analysis.isFetching && "animate-spin")} />
                  刷新分析
                </Button>
              </div>
            </div>
          )}
          {analysis.isFetching && (
            <div className="text-muted-foreground flex items-center gap-2 text-xs" role="status">
              <Spinner size="xs" />
              {data ? "检查日志增量…" : "读取完整日志并建立索引…"}
            </div>
          )}
          {analysis.error && (
            <p role="alert" className="text-destructive border-destructive/30 rounded-lg border p-3 text-sm">
              {String(analysis.error)}
              <Button variant="ghost" size="sm" onClick={() => void analysis.refetch()}>
                重试
              </Button>
            </p>
          )}
          {data && (
            <>
              {!!data.diagnostics.warnings.length && (
                <div
                  className="border-warning/30 bg-warning/5 rounded-lg border px-3 py-2 text-xs leading-relaxed"
                  role="status"
                >
                  {data.diagnostics.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              )}
              <div className="responsive-metrics">
                <TraceMetric
                  label="输入 + 输出 Token"
                  value={
                    data.summary.usagePoints ? count(data.summary.tokens.input + data.summary.tokens.output) : "未知"
                  }
                  detail={`${data.summary.usagePoints} 条有效用量增量`}
                />
                <TraceMetric
                  label="Token 等价成本"
                  value={usd(cost?.usd ?? null)}
                  detail={cost?.complete ? "USD · API 等价估算" : "USD · 已知部分 / 待补单价"}
                />
                <TraceMetric
                  label="执行活动时间"
                  value={duration(data.summary.activeMs)}
                  help="各 Turn 时间段取并集，不包含轮次之间的空闲。仍在执行的轮次计算到最后一个已记录事件。"
                />
                <TraceMetric
                  label="工具调用"
                  value={count(data.summary.toolCount)}
                  detail={`${data.summary.failedTools} 次失败 · ${data.summary.pendingTools} 次待结果`}
                />
              </div>
              <Tabs value={workspaceTab} onValueChange={setTab} className="space-y-3">
                <div className="bg-background/95 sticky top-0 z-20 overflow-x-auto rounded-lg py-2 backdrop-blur-sm">
                  <TabsList className="w-max">
                    <TabsTrigger value="overview">总览与诊断</TabsTrigger>
                    <TabsTrigger value="timeline">执行轨迹</TabsTrigger>
                    <TabsTrigger value="raw">原始事件</TabsTrigger>
                  </TabsList>
                </div>
                <TabsContent value="overview">
                  <section
                    aria-label="诊断摘要"
                    className="bg-card flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2 text-xs"
                  >
                    <h3 className="font-medium">诊断摘要</h3>
                    <span>
                      明确失败 <strong className="font-mono">{count(data.summary.failedTools)}</strong>
                    </span>
                    <span>
                      待结果 <strong className="font-mono">{count(data.summary.pendingTools)}</strong>
                    </span>
                    <span>
                      同参数重试 <strong className="font-mono">{count(data.summary.retries)}</strong> · 恢复{" "}
                      {count(data.summary.recoveredRetries)}
                    </span>
                    <span>
                      上下文压缩 <strong className="font-mono">{count(data.summary.compactions)}</strong>
                    </span>
                    <span>
                      错误事件 <strong className="font-mono">{count(data.summary.errorEvents)}</strong>
                    </span>
                  </section>
                  <div className="responsive-panels mt-3 items-start">
                    <TraceWorkspaceSection
                      key={`${sessionId}:tokens:${tab}`}
                      title="Token 与成本"
                      defaultOpen={tab === "tokens"}
                    >
                      {prices.isSuccess ? (
                        <TraceTokens
                          key={`${sessionId}:${turnId}`}
                          analysis={data}
                          turnId={turnId}
                          prices={prices.data}
                          onEvidence={setEvidence}
                          onLocate={locateTrace}
                        />
                      ) : (
                        <div className="rounded-lg border p-4 text-sm">
                          <p>{prices.error ? `读取价格配置失败：${String(prices.error)}` : "正在读取价格配置…"}</p>
                          <Button variant="outline" size="sm" onClick={() => void prices.refetch()}>
                            重试
                          </Button>
                        </div>
                      )}
                    </TraceWorkspaceSection>
                    <TraceWorkspaceSection
                      key={`${sessionId}:diagnostics:${tab}`}
                      title="诊断"
                      defaultOpen={tab === "diagnostics"}
                    >
                      <TraceDiagnostics
                        key={`${sessionId}:${turnId}`}
                        analysis={data}
                        turnId={turnId}
                        onEvidence={setEvidence}
                        onRaw={() => setTab("raw")}
                        onLocate={locateTrace}
                      />
                    </TraceWorkspaceSection>
                  </div>
                  <div className="mt-3">
                    <TraceOverview
                      analysis={data}
                      sessions={sessions}
                      onTurn={(id) => selectTurn(id, "timeline")}
                      onSession={selectSession}
                      onEvidence={setEvidence}
                    />
                  </div>
                </TabsContent>
                <TabsContent value="timeline" className="space-y-3">
                  <TraceWorkspaceSection
                    key={`${sessionId}:agents:${tab}`}
                    title="Agent 关系"
                    defaultOpen={tab === "agents"}
                  >
                    <TraceAgents
                      key={sessionId}
                      sessionId={sessionId}
                      revision={data.revision}
                      onSession={selectSession}
                      onLocate={(id, focus) => locateTrace(focus, id)}
                      onEvidence={(id, line) => {
                        setEvidenceSession(id);
                        setEvidence(line);
                      }}
                    />
                  </TraceWorkspaceSection>
                  <TraceTimeline
                    key={`${sessionId}:${turnId}`}
                    analysis={data}
                    turnId={turnId}
                    onEvidence={setEvidence}
                    focus={traceFocus}
                  />
                </TabsContent>
                <TabsContent value="raw">
                  <TraceEvents
                    key={`${sessionId}:${turnId}`}
                    sessionId={sessionId}
                    turnId={turnId}
                    revision={data.revision}
                    onEvidence={setEvidence}
                  />
                </TabsContent>
              </Tabs>
              <footer className="text-muted-foreground flex flex-wrap justify-between gap-2 text-[10px]">
                <span>
                  原始日志只读 · 字节覆盖{" "}
                  {percent(
                    data.diagnostics.sourceBytes ? data.diagnostics.indexedBytes / data.diagnostics.sourceBytes : null,
                  )}
                </span>
                <span>日志更新于 {dateTime(data.session.modifiedAt)}</span>
              </footer>
            </>
          )}
          {!sessionId && !catalog.isFetching && (
            <div className="bg-card flex min-h-96 flex-col items-center justify-center rounded-xl border p-8 text-center">
              <Workflow className="text-muted-foreground mb-4 size-10" />
              <h2 className="text-lg font-semibold">选择 Codex 会话</h2>
              <p className="text-muted-foreground mt-2 max-w-md text-sm">
                扫描本机 sessions 与 archived_sessions，或导入 Codex JSONL / Zstd 日志。
              </p>
            </div>
          )}
        </main>
      </div>
      {reportOpen && data && prices.isSuccess && (
        <TraceReportDialog analysis={data} turnId={turnId} prices={prices.data} onClose={() => setReportOpen(false)} />
      )}
      {evidence != null && sessionId && (
        <TraceEvidenceDialog
          key={`${evidenceSession ?? sessionId}:${evidence}`}
          sessionId={evidenceSession ?? sessionId}
          line={evidence}
          onClose={() => {
            setEvidence(null);
            setEvidenceSession(null);
          }}
        />
      )}
    </PageShell>
  );
}
