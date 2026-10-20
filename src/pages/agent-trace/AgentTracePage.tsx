import { useAppShortcut } from "@/hooks/useAppShortcut";
import { calculateTracePricing } from "@/lib/agent-trace/native-pricing";
import { useNativeWatch } from "@/hooks/useNativeWatch";
import { APPLICATIONS, applicationLabel, applicationFilter } from "@/lib/agent-trace/applications";
import { NativeSelect } from "@/components/ui/native-select";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  Download,
  FolderOpen,
  GitBranch,
  RefreshCw,
  Search,
  Workflow,
  X,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Badge } from "@/components/ui/badge";
import { TraceLoading } from "@/components/agent-trace/TraceLoading";
import { useTraceWidth } from "@/components/agent-trace/useTraceWidth";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { TracePager } from "@/components/agent-trace/TraceCommon";
import { TraceOverview } from "@/components/agent-trace/TraceOverview";
import { TraceTimeline, TraceEvents } from "@/components/agent-trace/TraceTimeline";
import { TraceTokens } from "@/components/agent-trace/TraceTokens";
import { TraceDiagnostics } from "@/components/agent-trace/TraceDiagnostics";
import { TraceReviewSummary } from "@/components/agent-trace/TraceReview";
import { TraceEvidenceDialog } from "@/components/agent-trace/TraceEvidenceDialog";
import { TraceAgents } from "@/components/agent-trace/TraceAgents";
import { TraceResources } from "@/components/agent-trace/TraceResources";
import { traceView } from "@/lib/agent-trace/workbench";
import {
  loadApplicationFilter,
  saveApplicationFilter,
  loadTraceLibraryOpen,
  saveTraceLibraryOpen,
} from "@/lib/agent-trace/preferences";
import "./agent-workbench.css";
import type { TraceFocus } from "@/lib/agent-trace/timeline";
import { traceApi, traceQuery } from "@/lib/agent-trace/api";
import { count, dateTime, duration, percent, statusLabels, usd } from "@/lib/agent-trace/metrics";
import { TraceReportDialog } from "@/components/agent-trace/TraceReportDialog";
import { isTauriRuntime } from "@/lib/tools";
import { cn } from "@/lib/utils";

const TRACE_TAB_LABELS: Record<string, string> = {
  overview: "概览",
  timeline: "执行轨迹",
  resources: "资源地图",
  diagnostics: "诊断",
  agents: "Agent 关系",
  tokens: "Token 与成本",
  raw: "原始事件",
};

type TraceNavigationContext = {
  sourceTab: string;
  sourceSession: string;
  sourceTurn: string | null;
  sourceScrollY: number;
  sourceElement: HTMLElement | null;
  scrollPositions: Array<{ element: HTMLElement; top: number; left: number }>;
  targetSession: string;
  targetLine: number | null;
};

export default function AgentTracePage() {
  const native = isTauriRuntime();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [savedApplication] = useState(loadApplicationFilter);
  const application = applicationFilter(params.get("app") ?? savedApplication);
  const [directoryApplication, setDirectoryApplication] = useState("codex");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [source, setSource] = useState("");
  const [page, setPage] = useState(0);
  const tab = traceView(params.get("tab"));
  const [visitedTabs, setVisitedTabs] = useState(() => new Set([tab]));
  const [returnContext, setReturnContext] = useState<TraceNavigationContext | null>(null);
  const pendingReturnFocus = useRef<TraceNavigationContext | null>(null);
  const traceTabTrigger = useRef<HTMLButtonElement>(null);
  if (!visitedTabs.has(tab)) setVisitedTabs((previous) => new Set(previous).add(tab));
  const [dockedLibraryOpen, setDockedLibraryOpen] = useState(loadTraceLibraryOpen);
  const [libraryDrawerOpen, setLibraryDrawerOpen] = useState(false);
  const { ref: workspaceRef, width: workspaceWidth } = useTraceWidth();
  const compactLibrary = workspaceWidth != null && workspaceWidth < 1100;
  const libraryOpen = compactLibrary ? libraryDrawerOpen : dockedLibraryOpen;
  function setLibraryOpen(open: boolean) {
    if (compactLibrary) setLibraryDrawerOpen(open);
    else {
      setDockedLibraryOpen(open);
      saveTraceLibraryOpen(open);
    }
  }
  const libraryToggle = useRef<HTMLButtonElement>(null);
  useAppShortcut(
    "trace-library-close",
    (event) => {
      if (
        event.defaultPrevented ||
        event.key !== "Escape" ||
        !(event.target instanceof Element) ||
        !event.target.closest("#trace-session-library")
      )
        return;
      event.preventDefault();
      setDockedLibraryOpen(false);
      saveTraceLibraryOpen(false);
      libraryToggle.current?.focus();
    },
    { enabled: libraryOpen && !compactLibrary, allowInputs: true },
  );
  function toggleLibrary() {
    setLibraryOpen(!libraryOpen);
    libraryToggle.current?.focus();
  }
  const [follow, setFollow] = useState(false);
  const [evidence, setEvidence] = useState<number | null>(null);
  const [evidenceSession, setEvidenceSession] = useState<string | null>(null);
  const [traceFocus, setTraceFocus] = useState<{ session: string; turn: string | null; value: TraceFocus } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{
    session: string;
    turn: string | null;
    line: number | null;
    mode: string;
  } | null>(null);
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
  const allSessions = useMemo(() => catalog.data?.sessions ?? [], [catalog.data?.sessions]);
  const sessions = useMemo(
    () => allSessions.filter((s) => application === "all" || (s.application || "codex") === application),
    [allSessions, application],
  );
  const sessionLabels = useMemo(
    () =>
      new Map(
        allSessions.map((session) => [
          session.id,
          [session.title, applicationLabel(session.application), session.project].filter(Boolean).join(" · "),
        ]),
      ),
    [allSessions],
  );
  const sources = useMemo(
    () => (catalog.data?.sources ?? []).filter((s) => application === "all" || s.application === application),
    [catalog.data?.sources, application],
  );
  const requestedSession = params.get("session");
  const knownRequested = allSessions.find((s) => s.id === requestedSession);
  const sessionId =
    requestedSession && (!knownRequested || application === "all" || knownRequested.application === application)
      ? requestedSession
      : sessions[0]?.id || "";
  const turnId = !requestedSession || requestedSession === sessionId ? params.get("turn") || null : null;
  const traceWatch = useNativeWatch(
    "trace",
    follow && native && !!catalog.data,
    () => {
      void client.invalidateQueries({ queryKey: traceQuery.catalog });
      void client.invalidateQueries({ queryKey: traceQuery.analysis(sessionId, turnId) });
    },
    (catalog.data?.sources ?? [])
      .map((source) => source.path)
      .sort()
      .join("\n"),
  );
  const analysis = useQuery({
    queryKey: traceQuery.analysis(sessionId, turnId),
    queryFn: () => traceApi.analyze(sessionId, turnId),
    enabled: native && !!sessionId && !busy && !!catalog.data && !catalog.isFetching,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: follow && !traceWatch.ready ? 3000 : false,
  });
  const data = analysis.data;
  const valuation = useQuery({
    queryKey: ["agent-trace", "valuation", data?.revision, data?.session.id, turnId],
    queryFn: () => calculateTracePricing(data!.summary, data!.session),
    enabled: native && !!data,
    retry: false,
  });
  const pricingReady = valuation.isSuccess;
  const [previousScope, setPreviousScope] = useState({ sessionId, turnId });
  if (previousScope.sessionId !== sessionId || previousScope.turnId !== turnId) {
    setPreviousScope({ sessionId, turnId });
    setEvidence(null);
    setEvidenceSession(null);
    setReportOpen(false);
    setFollow(false);
  }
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
  const cost = valuation.data ?? null;
  const activeTurn = turnId ? data?.turns.find((turn) => turn.id === turnId) : null;
  const activeTurnIndex = turnId ? (data?.turns.findIndex((turn) => turn.id === turnId) ?? -1) : -1;
  const activeScope = turnId
    ? activeTurn
      ? `Turn ${activeTurnIndex + 1} · ${activeTurn.title}`
      : "指定 Turn"
    : "全会话（不含子 Agent）";
  useEffect(() => {
    const pending = pendingReturnFocus.current;
    if (!pending || tab !== pending.sourceTab || sessionId !== pending.sourceSession || turnId !== pending.sourceTurn)
      return;
    pendingReturnFocus.current = null;
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: pending.sourceScrollY });
      for (const position of pending.scrollPositions) {
        if (position.element.isConnected) {
          position.element.scrollTop = position.top;
          position.element.scrollLeft = position.left;
        }
      }
      const trigger = pending.sourceElement;
      if (trigger?.isConnected && !trigger.closest('[role="tabpanel"][data-state="inactive"]')) trigger.focus();
      else document.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab, sessionId, turnId]);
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
  function rememberTraceReturn(
    targetSession: string,
    sourceTurn: string | null = turnId,
    targetLine: number | null = null,
  ): TraceNavigationContext | null {
    if (tab === "timeline") return null;
    const panel = document.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]');
    const scrollPositions: TraceNavigationContext["scrollPositions"] = [];
    if (panel) {
      for (const element of [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))]) {
        const style = window.getComputedStyle(element);
        if (
          (style.overflowY === "auto" || style.overflowY === "scroll" || style.overflowX === "auto") &&
          (element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)
        ) {
          scrollPositions.push({ element, top: element.scrollTop, left: element.scrollLeft });
        }
      }
    }
    return {
      sourceTab: tab,
      sourceSession: sessionId,
      sourceTurn,
      sourceScrollY: window.scrollY,
      sourceElement: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      scrollPositions,
      targetSession,
      targetLine,
    };
  }
  function returnToSource() {
    if (!returnContext) return;
    pendingReturnFocus.current = returnContext;
    setReturnContext(null);
    setParams(
      returnContext.sourceTurn
        ? {
            session: returnContext.sourceSession,
            turn: returnContext.sourceTurn,
            tab: returnContext.sourceTab,
            app: application,
          }
        : { session: returnContext.sourceSession, tab: returnContext.sourceTab, app: application },
    );
    setTraceFocus(null);
  }
  function changeManualTab(value: string) {
    setReturnContext(null);
    pendingReturnFocus.current = null;
    setTab(value);
  }
  function selectSession(id: string) {
    setReturnContext(null);
    pendingReturnFocus.current = null;
    if (compactLibrary) setLibraryDrawerOpen(false);
    setParams({ session: id, tab, app: application });
    setEvidence(null);
    setEvidenceSession(null);
    setTraceFocus(null);
    setFollow(false);
  }
  function selectTurn(id: string | null, nextTab = tab) {
    if (nextTab === "timeline" && tab !== "timeline") {
      const navigation = rememberTraceReturn(sessionId, id);
      setReturnContext(navigation);
      if (navigation) requestAnimationFrame(() => traceTabTrigger.current?.focus());
    } else if (nextTab !== tab || id !== turnId) {
      setReturnContext(null);
      pendingReturnFocus.current = null;
    }
    setParams(
      id
        ? { session: sessionId, turn: id, tab: nextTab, app: application }
        : { session: sessionId, tab: nextTab, app: application },
    );
    setEvidence(null);
    setTraceFocus(null);
  }
  function locateTrace(focus: TraceFocus, targetSession = sessionId) {
    const navigation = rememberTraceReturn(targetSession, turnId, focus.line);
    setReturnContext(navigation);
    if (targetSession !== sessionId) {
      setParams({ session: targetSession, tab: "timeline", app: application });
      setFollow(false);
    } else {
      setTab("timeline");
    }
    setTraceFocus({ session: targetSession, turn: targetSession === sessionId ? turnId : null, value: focus });
    if (navigation) requestAnimationFrame(() => traceTabTrigger.current?.focus());
  }
  async function pick(kind: "file" | "directory") {
    setActionError("");
    setBusy(true);
    try {
      const id = await traceApi.pick(
        kind,
        application === "all" ? (kind === "directory" ? directoryApplication : undefined) : application,
      );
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
      const id = await traceApi.upload(
        file,
        setProgress,
        controller.signal,
        application === "all" ? undefined : application,
      );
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
  const libraryOffset = Math.min(page, Math.max(0, Math.ceil(filtered.length / 30) - 1) * 30);
  const libraryContent = (
    <div className="trace-library-body space-y-3">
      {" "}
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Workflow className="text-muted-foreground size-4" />
          会话库
        </h2>
        <div className="flex items-center gap-2">
          <span role="status" aria-live="polite" aria-atomic="true" className="text-muted-foreground text-xs">
            {count(filtered.length)} 条匹配 / 共 {count(sessions.length)} 条
          </span>
          {!compactLibrary && (
            <Button variant="ghost" size="icon" className="size-8" aria-label="折叠会话库" onClick={toggleLibrary}>
              <PanelLeftClose className="size-4" />
            </Button>
          )}
        </div>
      </div>
      <NativeSelect
        aria-label="筛选应用"
        disabled={busy}
        value={application}
        onChange={(e) => {
          const next = applicationFilter(e.target.value);
          saveApplicationFilter(next);
          setReturnContext(null);
          pendingReturnFocus.current = null;
          setParams({ app: next, tab });
          setProject("");
          setSource("");
          setQuery("");
          setPage(0);
          setFollow(false);
          setTraceFocus(null);
        }}
      >
        <option value="all">全部应用</option>
        {APPLICATIONS.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </NativeSelect>
      <FileDropzone
        variant="button"
        label="导入会话日志"
        inputLabel="Agent 日志文件"
        accept=".jsonl,.zstd,.zst"
        disabled={!native || busy}
        onNativePick={() => void pick("file")}
        onFiles={(files) => void importFile(files)}
        hint="JSONL / Zstd · 单文件最多 4 GiB"
      />
      {progress != null && (
        <div className="flex items-center gap-2 text-xs" role="status">
          <span>导入 {Math.round(progress * 100)}%</span>
          <Button variant="ghost" size="sm" className="h-8" onClick={() => upload.current?.abort()}>
            <X className="size-3" />
            取消
          </Button>
        </div>
      )}
      <details className="text-xs">
        <summary className="text-muted-foreground cursor-pointer">来源目录</summary>
        <div className="mt-3 space-y-2">
          {sources.map((s) => (
            <div key={s.id} className="rounded border p-2">
              <p className="font-medium">
                {s.label} {!s.available && <span className="text-warning">· 未找到</span>}
              </p>
              <p className="text-muted-foreground mt-1 break-all">{s.path}</p>
            </div>
          ))}
          {application === "all" && (
            <div className="space-y-1">
              <label htmlFor="trace-source-application" className="text-muted-foreground block">
                目录所属应用
              </label>
              <NativeSelect
                id="trace-source-application"
                aria-label="目录所属应用"
                disabled={busy}
                value={directoryApplication}
                onChange={(e) => setDirectoryApplication(e.target.value)}
              >
                {APPLICATIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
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
        <NativeSelect
          aria-label="筛选项目"
          className="min-w-0 rounded-md border p-2 text-xs"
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
        </NativeSelect>
        <NativeSelect
          aria-label="筛选来源"
          className="min-w-0 rounded-md border p-2 text-xs"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setPage(0);
          }}
        >
          <option value="">全部来源</option>
          {sources
            .filter((s) => s.available)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          <option value="import">已导入</option>
        </NativeSelect>
      </div>
      <div className="trace-session-list overflow-auto pr-1" aria-label="会话列表">
        <StaggerList className="space-y-1.5" staggerMs={8}>
          {filtered.slice(libraryOffset, libraryOffset + 30).map((s) => (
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
              <Badge variant="outline" className="mt-1 text-xs">
                {applicationLabel(s.application)}
              </Badge>
              <div className="text-muted-foreground mt-1 truncate text-xs">
                {s.project.split(/[\\/]/).filter(Boolean).at(-1) || "项目未记录"} · {s.model || "模型待分析"}
              </div>
              <div className="text-muted-foreground mt-1 text-xs">
                {new Date(s.modifiedAt).toLocaleDateString("zh-CN")}
                {s.archived ? " · 已归档" : ""}
                {s.sourceId === "import" ? " · 导入" : ""}
              </div>
            </button>
          ))}
        </StaggerList>
        {!catalog.data && catalog.isFetching && <TraceLoading label="正在发现会话" />}
        {!catalog.error && !catalog.isFetching && !filtered.length && (
          <div className="py-6 text-center text-xs">
            <p className="text-muted-foreground">
              {sessions.length ? "没有匹配的会话" : "尚未发现会话，可扫描本机日志或导入文件。"}
            </p>
            {(query || project || source) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setQuery("");
                  setProject("");
                  setSource("");
                  setPage(0);
                }}
              >
                清除会话筛选
              </Button>
            )}
          </div>
        )}
      </div>
      {filtered.length > 30 && (
        <TracePager offset={libraryOffset} total={filtered.length} size={30} onChange={setPage} />
      )}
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
    </div>
  );
  return (
    <PageShell wide className="agent-workbench !max-w-none">
      {follow && traceWatch.error && (
        <p role="status" className="text-muted-foreground text-xs">
          日志变更通知不可用，已改为每 3 秒刷新。
        </p>
      )}
      <ToolPageHead
        title="Agent 分析"
        className="trace-page-head"
        help="只读分析 Codex、WorkBuddy、AI4SE 与 DSH 本机会话日志。规则分析在本机完成；LLM 复盘仅在检查证据包并手动启动后发送日志片段。未记录的内容无法恢复。"
        actions={
          <>
            <Button
              ref={libraryToggle}
              variant="outline"
              size="sm"
              aria-expanded={libraryOpen}
              aria-controls="trace-session-library"
              onClick={toggleLibrary}
            >
              {libraryOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
              会话库
            </Button>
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
              disabled={!data || !pricingReady || reportOpen}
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
          请在 Tauri 桌面应用中使用此工具。浏览器页面无法直接读取本机 Agent 日志。
        </p>
      )}
      {(actionError || catalog.error) && (
        <p role="alert" className="text-destructive border-destructive/30 mb-4 rounded-lg border p-3 text-sm">
          {actionError || String(catalog.error)}
          {catalog.error && (
            <Button variant="ghost" size="sm" disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
              重试扫描
            </Button>
          )}
        </p>
      )}
      <div ref={workspaceRef} className="trace-workspace-grid" data-library-open={!compactLibrary && libraryOpen}>
        {compactLibrary && (
          <Sheet open={libraryDrawerOpen} onOpenChange={setLibraryDrawerOpen}>
            <SheetContent
              side="left"
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                libraryToggle.current?.focus();
              }}
            >
              <div className="flex h-full min-h-0 flex-col gap-4">
                <SheetTitle>选择会话</SheetTitle>
                <div id="trace-session-library" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  {libraryContent}
                </div>
              </div>
            </SheetContent>
          </Sheet>
        )}
        {!compactLibrary && (
          <aside
            id="trace-session-library"
            hidden={!libraryOpen}
            className="trace-library bg-card min-w-0 space-y-3 rounded-lg border p-3"
            aria-label="Agent 会话库"
          >
            {libraryContent}
          </aside>
        )}
        <section className="trace-main min-w-0 space-y-3" aria-label="Agent Trace 工作区">
          {selected?.application === "workbuddy" && (
            <p className="text-muted-foreground text-xs" role="note">
              WorkBuddy 的 Turn 按用户消息推导；未记录的任务终态保持未知。
            </p>
          )}
          {(selected?.application === "deepseek-harness" || selected?.application === "dsh") && (
            <p className="text-muted-foreground text-xs" role="note">
              AI4SE / DSH 使用日志中的 Turn；流式片段和继承历史保留为证据，不重复计入统计。
            </p>
          )}
          {selected && (
            <div className="trace-session-head bg-card rounded-lg border p-3">
              <div className="trace-session-identity flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base leading-relaxed font-semibold" title={selected.title}>
                    {selected.title}
                  </h2>
                  <p className="text-muted-foreground mt-1 truncate text-xs" title={selected.project}>
                    {selected.project.split(/[\\/]/).filter(Boolean).at(-1) || "项目未记录"} ·{" "}
                    {selected.model || "模型待分析"} · {applicationLabel(selected.application)} · 本地只读
                  </p>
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
              <div className="trace-session-controls flex flex-wrap items-center gap-2">
                <label htmlFor="trace-turn" className="text-muted-foreground text-xs">
                  分析范围
                </label>
                <NativeSelect
                  id="trace-turn"
                  className="h-8 max-w-full min-w-0 rounded-md border px-2 text-xs sm:max-w-lg"
                  value={turnId ?? ""}
                  onChange={(e) => selectTurn(e.target.value || null)}
                >
                  <option value="">全会话（不含子 Agent）</option>
                  {data?.turns.map((t, i) => (
                    <option key={t.id} value={t.id}>
                      Turn {i + 1} · {t.title.slice(0, 60)}
                    </option>
                  ))}
                </NativeSelect>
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
                  className="ml-auto h-8 text-xs"
                  disabled={analysis.isFetching || !native}
                  onClick={() => void analysis.refetch()}
                >
                  <RefreshCw className="size-3.5" />
                  {analysis.isFetching && data ? "检查日志增量…" : "刷新分析"}
                </Button>
              </div>
            </div>
          )}
          {analysis.isFetching && !data && <TraceLoading kind="timeline" label="读取日志并建立索引" />}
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
              <dl className="trace-summary-strip" aria-label="当前分析范围摘要">
                <div>
                  <dt>输入 + 输出 Token</dt>
                  <dd>
                    {data.summary.usagePoints ? count(data.summary.tokens.input + data.summary.tokens.output) : "未知"}
                  </dd>
                </div>
                <div>
                  <dt>
                    API 等价成本{" "}
                    <HelpTooltip label="费用估算口径">
                      按已记录用量估算，不代表订阅账单。
                      {cost?.complete ? "已覆盖已知用量。" : "单价或用量归属未完整覆盖，仅显示已知部分。"}
                    </HelpTooltip>
                  </dt>
                  <dd>
                    {usd(cost?.usd ?? null)}
                    {!cost?.complete && <span className="text-warning text-xs"> · 未完全覆盖</span>}
                  </dd>
                </div>
                <div>
                  <dt>
                    活动时间{" "}
                    <HelpTooltip label="活动时间口径">各 Turn 时间段取并集，不包含轮次之间的空闲。</HelpTooltip>
                  </dt>
                  <dd>{duration(data.summary.activeMs)}</dd>
                </div>
                <div>
                  <dt>工具调用</dt>
                  <dd>
                    {count(data.summary.toolCount)}
                    <span
                      className={
                        data.summary.failedTools ? "text-destructive text-xs" : "text-muted-foreground text-xs"
                      }
                    >
                      {" "}
                      · {data.summary.failedTools} 失败 / {data.summary.pendingTools} 待结果
                    </span>
                  </dd>
                </div>
              </dl>
              <Tabs value={tab} onValueChange={changeManualTab} className="space-y-3">
                <div className="fluent-toolbar sticky top-0 z-20 rounded-lg py-2">
                  <div
                    className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-3 pb-2 text-xs"
                    role="group"
                    aria-label="当前分析范围"
                  >
                    <p
                      className="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5"
                      title={selected?.title}
                    >
                      <span className="shrink-0">当前会话</span>
                      <span className="text-foreground truncate font-medium">{selected?.title ?? "会话"}</span>
                      <span className="shrink-0">· {selected ? applicationLabel(selected.application) : ""}</span>
                    </p>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant="outline" className="max-w-[min(28rem,60vw)] truncate" title={activeScope}>
                        {activeScope}
                      </Badge>
                      <span className="text-muted-foreground shrink-0">
                        索引覆盖{" "}
                        {percent(
                          data.diagnostics.sourceBytes
                            ? data.diagnostics.indexedBytes / data.diagnostics.sourceBytes
                            : null,
                        )}
                      </span>
                    </div>
                  </div>
                  {tab === "timeline" && returnContext && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs">
                      <p role="status" aria-live="polite" className="text-muted-foreground min-w-0">
                        从 {TRACE_TAB_LABELS[returnContext.sourceTab] ?? "分析视图"} 定位
                        {returnContext.sourceSession !== returnContext.targetSession &&
                          ` · 目标会话：${sessionLabels.get(returnContext.targetSession) ?? returnContext.targetSession}`}
                        {returnContext.targetLine != null && ` · L${returnContext.targetLine}`}
                      </p>
                      <Button size="sm" variant="outline" onClick={returnToSource}>
                        返回{TRACE_TAB_LABELS[returnContext.sourceTab] ?? "来源视图"}
                      </Button>
                    </div>
                  )}
                  <div className="overflow-x-auto px-2 pt-2">
                    <TabsList className="w-max">
                      <TabsTrigger value="overview">概览</TabsTrigger>
                      <TabsTrigger ref={traceTabTrigger} value="timeline">
                        执行轨迹
                      </TabsTrigger>
                      <TabsTrigger value="diagnostics">诊断</TabsTrigger>
                      <TabsTrigger value="resources">资源地图</TabsTrigger>
                      <TabsTrigger value="agents">Agent 关系</TabsTrigger>
                      <TabsTrigger value="tokens">Token 与成本</TabsTrigger>
                      <TabsTrigger value="raw">原始事件</TabsTrigger>
                    </TabsList>
                  </div>
                </div>
                <TabsContent value="overview" forceMount={visitedTabs.has("overview") ? true : undefined}>
                  <div className="mb-3">
                    <TraceReviewSummary
                      analysis={data}
                      turnId={turnId}
                      onOpen={() => {
                        setReviewTarget({ session: sessionId, turn: turnId, line: null, mode: "completion" });
                        setTab("diagnostics");
                      }}
                    />
                  </div>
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
                <TabsContent
                  value="timeline"
                  forceMount={visitedTabs.has("timeline") ? true : undefined}
                  className="space-y-3"
                >
                  <TraceTimeline
                    key={`${sessionId}:${turnId}`}
                    analysis={data}
                    turnId={turnId}
                    onEvidence={setEvidence}
                    focus={traceFocus?.session === sessionId && traceFocus.turn === turnId ? traceFocus.value : null}
                    onReview={(line) => {
                      setReviewTarget({ session: sessionId, turn: turnId, line, mode: "root_cause" });
                      setTab("diagnostics");
                    }}
                  />
                </TabsContent>
                <TabsContent value="resources" forceMount={visitedTabs.has("resources") ? true : undefined}>
                  <TraceResources
                    active={tab === "resources"}
                    key={`${sessionId}:${turnId}`}
                    analysis={data}
                    turnId={turnId}
                    onEvidence={setEvidence}
                    onLocate={locateTrace}
                    onTurn={(id) => selectTurn(id, "resources")}
                  />
                </TabsContent>
                <TabsContent value="agents" forceMount={visitedTabs.has("agents") ? true : undefined}>
                  <p className="text-warning mb-3 text-xs">整个已发现家族 · 不受 Turn 筛选影响</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mb-3"
                    onClick={() => {
                      setReviewTarget({ session: sessionId, turn: turnId, line: null, mode: "collaboration" });
                      setTab("diagnostics");
                    }}
                  >
                    复盘 Agent 交接与整合
                  </Button>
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
                </TabsContent>
                <TabsContent value="diagnostics" forceMount={visitedTabs.has("diagnostics") ? true : undefined}>
                  <TraceDiagnostics
                    key={sessionId + ":" + turnId}
                    analysis={data}
                    turnId={turnId}
                    onEvidence={setEvidence}
                    onRaw={() => setTab("raw")}
                    onLocate={locateTrace}
                    reviewFocus={
                      reviewTarget?.session === sessionId && reviewTarget.turn === turnId ? reviewTarget.line : null
                    }
                    reviewMode={
                      reviewTarget?.session === sessionId && reviewTarget.turn === turnId
                        ? reviewTarget.mode
                        : "completion"
                    }
                    sessionLabels={sessionLabels}
                  />
                </TabsContent>
                <TabsContent value="tokens" forceMount={visitedTabs.has("tokens") ? true : undefined}>
                  {pricingReady ? (
                    <TraceTokens
                      key={sessionId + ":" + turnId}
                      analysis={data}
                      turnId={turnId}
                      cost={valuation.data!}
                      onEvidence={setEvidence}
                      onLocate={locateTrace}
                    />
                  ) : (
                    <div role="status">
                      {valuation.error ? String(valuation.error) : "正在读取价格配置并计价…"}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void valuation.refetch();
                        }}
                      >
                        重试
                      </Button>
                    </div>
                  )}
                </TabsContent>
                <TabsContent value="raw" forceMount={visitedTabs.has("raw") ? true : undefined}>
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
          {!sessionId && !catalog.isFetching && !catalog.error && (
            <div className="bg-card flex min-h-96 flex-col items-center justify-center rounded-xl border p-8 text-center">
              <Workflow className="text-muted-foreground mb-4 size-10" />
              <h2 className="text-lg font-semibold">选择会话</h2>
              <p className="text-muted-foreground mt-2 max-w-md text-sm">
                在会话库选择应用和来源目录，或导入 JSONL / Zstd 会话日志。
              </p>
            </div>
          )}
        </section>
      </div>
      {reportOpen && data && pricingReady && (
        <TraceReportDialog
          analysis={data}
          turnId={turnId}
          cost={valuation.data!}
          onClose={() => setReportOpen(false)}
        />
      )}
      {evidence != null && sessionId && (
        <TraceEvidenceDialog
          key={`${evidenceSession ?? sessionId}:${evidence}`}
          sessionId={evidenceSession ?? sessionId}
          sessionLabel={sessionLabels.get(evidenceSession ?? sessionId)}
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
