import { NativeSelect } from "@/components/ui/native-select";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Scrollable trace regions need keyboard scrolling. */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pause, Play, RotateCcw, Search, Terminal, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { TraceWorkspaceSection } from "./TraceWorkspaceSection";
import { traceApi } from "@/lib/agent-trace/api";
import { categoryLabels, count, dateTime, duration, kindLabels, statusLabels } from "@/lib/agent-trace/metrics";
import type { TraceAnalysis, TraceTool, TraceEvent } from "@/lib/generated/ipc-types";
import { TracePanel, TracePager } from "./TraceCommon";
import { cn } from "@/lib/utils";
import { TraceExplorer } from "./TraceExplorer";
import type { TraceFocus } from "@/lib/agent-trace/timeline";

const color: Record<string, string> = {
  shell: "var(--chart-1)",
  read: "var(--chart-2)",
  write: "var(--chart-3)",
  search: "var(--chart-4)",
  web: "var(--chart-5)",
  mcp: "var(--chart-5)",
  agent: "var(--chart-3)",
  other: "var(--muted-foreground)",
};

export function TraceTimeline({
  analysis,
  turnId,
  onEvidence,
  focus,
  onReview,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  onEvidence: (line: number) => void;
  focus?: TraceFocus | null;
  onReview?: (line: number) => void;
}) {
  return (
    <div className="space-y-3">
      <TraceExplorer analysis={analysis} turnId={turnId} focus={focus} onEvidence={onEvidence} onReview={onReview} />
      <div className="responsive-panels items-start">
        <TraceWorkspaceSection title="工具明细">
          <ToolsTimeline
            key={`${analysis.session.id}:${turnId}`}
            analysis={analysis}
            turnId={turnId}
            onEvidence={onEvidence}
          />
        </TraceWorkspaceSection>
        <TraceWorkspaceSection title="对话与推理">
          <TraceEvents
            key={`${analysis.session.id}:${turnId}`}
            sessionId={analysis.session.id}
            turnId={turnId}
            revision={analysis.revision}
            conversation
            onEvidence={onEvidence}
          />
        </TraceWorkspaceSection>
      </div>
    </div>
  );
}
function ToolsTimeline({
  analysis,
  turnId,
  onEvidence,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  onEvidence: (line: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cursor, setCursor] = useState(100);
  const [zoom, setZoom] = useState(1);
  const request = {
    sessionId: analysis.session.id,
    turnId,
    offset,
    limit: 60,
    kind: status || null,
    query: query || null,
  };
  const result = useQuery({
    queryKey: ["agent-trace", "tools", request, analysis.revision],
    queryFn: () => traceApi.tools(request),
    retry: false,
  });
  const items = result.data?.items ?? [];
  const selected = items.find((t) => t.id === selectedId);
  const starts = items.flatMap((t) => (t.startedAt == null ? [] : [t.startedAt]));
  const ends = items.flatMap((t) => (t.endedAt == null ? [] : [t.endedAt]));
  const start = starts.length ? Math.min(...starts) : 0;
  const end = Math.max(start + 1, ...starts, ...ends);
  const span = end - start;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setCursor((v) => Math.min(100, v + 0.5)), 60);
    return () => window.clearInterval(timer);
  }, [playing]);
  useEffect(() => {
    if (cursor >= 100) setPlaying(false);
  }, [cursor]);
  function page(next: number) {
    setOffset(next);
    setSelectedId(null);
    setCursor(100);
    setPlaying(false);
  }
  return (
    <TracePanel
      title="工具执行时间线"
      help="横轴来自日志时间戳。缺少开始或结束事件时，不推算工具耗时。回放只移动时间游标，不执行日志中的命令。时间线按页显示，摘要覆盖完整选定范围。"
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form
          className="flex min-w-48 flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(draft);
            page(0);
          }}
        >
          <Input
            aria-label="搜索工具名或参数预览"
            placeholder="工具名或参数预览"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" size="icon" variant="outline" aria-label="搜索工具">
            <Search className="size-4" />
          </Button>
        </form>
        <NativeSelect
          aria-label="工具状态筛选"
          className="h-9 rounded-md border px-2 text-sm"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            page(0);
          }}
        >
          <option value="">全部状态</option>
          <option value="failed">失败</option>
          <option value="running">待结果</option>
          <option value="success">成功</option>
          <option value="unknown">状态未知</option>
        </NativeSelect>
        <Button
          variant="outline"
          size="sm"
          disabled={!starts.length}
          onClick={() => {
            if (cursor >= 100) setCursor(0);
            setPlaying((v) => !v);
          }}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          {playing ? "暂停" : "回放"}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="重置回放"
          onClick={() => {
            setPlaying(false);
            setCursor(100);
          }}
        >
          <RotateCcw className="size-4" />
        </Button>
        <label className="flex items-center gap-2 text-xs">
          缩放
          <NativeSelect
            aria-label="时间线缩放"
            className="rounded border p-1"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          >
            {[1, 2, 4, 8].map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>
      {result.isFetching && (
        <div className="text-muted-foreground mb-3 flex items-center gap-2 text-xs">
          <Spinner size="xs" />
          读取工具事件…
        </div>
      )}
      {result.error && (
        <p className="text-destructive text-sm" role="alert">
          {String(result.error)}
        </p>
      )}
      {!!items.length && (
        <>
          <div className="mb-3 flex items-center gap-3">
            <input
              aria-label="回放时间位置"
              type="range"
              min="0"
              max="100"
              step="0.1"
              value={cursor}
              onChange={(e) => {
                setPlaying(false);
                setCursor(Number(e.target.value));
              }}
              className="min-w-0 flex-1 accent-[var(--primary)]"
            />
            <span className="text-muted-foreground w-24 text-right font-mono text-xs">
              {duration((span * cursor) / 100)}
            </span>
          </div>
          <div
            className="max-h-[max(20rem,calc(100dvh-28rem))] overflow-auto rounded-lg border"
            role="region"
            tabIndex={0}
            aria-label="可滚动工具时间线"
          >
            <div style={{ minWidth: `${Math.max(560, zoom * 560)}px` }}>
              <div className="fluent-toolbar text-muted-foreground sticky top-0 z-10 grid grid-cols-[180px_minmax(0,1fr)] border-b py-2 text-[10px]">
                <span className="px-3">工具 / 源行</span>
                <div className="flex justify-between pr-3">
                  {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                    <span key={v}>{duration(span * v)}</span>
                  ))}
                </div>
              </div>
              {items.map((tool) => {
                const left = tool.startedAt == null ? 0 : Math.max(0, ((tool.startedAt - start) / span) * 100);
                const width =
                  tool.startedAt != null && tool.endedAt != null
                    ? Math.max(0.4, ((tool.endedAt - tool.startedAt) / span) * 100)
                    : 0.4;
                const future = tool.startedAt != null && left > cursor;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    className={cn(
                      "focus-windows hover:bg-muted/40 grid h-11 w-full grid-cols-[180px_minmax(0,1fr)] border-b text-left transition-colors last:border-b-0",
                      selectedId === tool.id && "bg-muted/60",
                      future && "opacity-40",
                    )}
                    aria-label={`${tool.name}，${statusLabels[tool.status]}，L${tool.callLine}`}
                    aria-pressed={selectedId === tool.id}
                    onClick={() => setSelectedId(tool.id)}
                  >
                    <span className="flex min-w-0 flex-col justify-center px-3">
                      <span className="truncate text-xs font-medium">{tool.name}</span>
                      <span className="text-muted-foreground text-[10px]">
                        L{tool.callLine} · {categoryLabels[tool.category]}
                        {tool.repeated ? " · 重复" : ""}
                      </span>
                    </span>
                    <span className="relative mr-3 border-l border-dashed">
                      {[25, 50, 75].map((v) => (
                        <span key={v} className="absolute inset-y-0 border-l border-dashed" style={{ left: `${v}%` }} />
                      ))}
                      <span
                        className="absolute top-3.5 h-4 min-w-1 rounded-sm"
                        style={{
                          left: `${Math.min(99.6, left)}%`,
                          width: `${Math.min(width, 100 - left)}%`,
                          background: tool.status === "failed" ? "var(--destructive)" : color[tool.category],
                          opacity: tool.endedAt == null ? 0.5 : 1,
                        }}
                      />
                      <span
                        className="border-foreground/60 absolute inset-y-0 border-l-2"
                        style={{ left: `${cursor}%` }}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px]">
            {Object.entries(categoryLabels).map(([key, label]) => (
              <span key={key} className="flex items-center gap-1">
                <span className="size-2 rounded-sm" style={{ background: color[key] }} />
                {label}
              </span>
            ))}
            <span>红色：明确失败</span>
          </div>
        </>
      )}
      {!result.isFetching && !items.length && (
        <p className="text-muted-foreground py-12 text-center text-sm">没有匹配的工具调用。</p>
      )}
      <TracePager offset={offset} total={result.data?.total ?? 0} size={60} onChange={page} busy={result.isFetching} />
      {selected && <ToolInspector tool={selected} onEvidence={onEvidence} />}
    </TracePanel>
  );
}
function ToolInspector({ tool, onEvidence }: { tool: TraceTool; onEvidence: (line: number) => void }) {
  return (
    <section className="bg-muted/20 mt-4 space-y-3 rounded-lg border p-4" aria-label="工具调用详情">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="size-4" />
          <h4 className="text-sm font-semibold">{tool.name}</h4>
          <Badge variant={tool.status === "failed" ? "destructive" : "secondary"}>{statusLabels[tool.status]}</Badge>
        </div>
        <span className="text-muted-foreground text-xs">
          {duration(tool.startedAt != null && tool.endedAt != null ? tool.endedAt - tool.startedAt : null)}
          {tool.exitCode != null && ` · exit ${tool.exitCode}`}
        </span>
      </div>
      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span>{dateTime(tool.startedAt)}</span>
        {tool.retryOf && <span>与失败调用 {tool.retryOf} 参数相同</span>}
        {tool.validation && <span>验证命令：{tool.validation}</span>}
      </div>
      <div className="responsive-panels">
        {[
          { title: "调用参数", text: tool.arguments, line: tool.callLine },
          { title: "工具结果", text: tool.result || "尚无结果或日志未保留文本输出", line: tool.resultLine },
        ].map((item) => (
          <div key={item.title} className="min-w-0">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span>{item.title}</span>
              {item.line != null && (
                <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => onEvidence(item.line!)}>
                  <ExternalLink className="size-3" />
                  原始 L{item.line}
                </Button>
              )}
            </div>
            <pre
              className="bg-background max-h-64 overflow-auto rounded-md border p-3 text-xs leading-relaxed break-words whitespace-pre-wrap"
              role="region"
              tabIndex={0}
            >
              {item.text}
            </pre>
          </div>
        ))}
      </div>
      {tool.truncated && <p className="text-warning text-xs">参数或结果预览已截断，原始事件可逐段完整查看。</p>}
    </section>
  );
}

export function TraceEvents({
  sessionId,
  turnId,
  revision,
  conversation = false,
  onEvidence,
}: {
  sessionId: string;
  turnId: string | null;
  revision: string;
  conversation?: boolean;
  onEvidence: (line: number) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [kind, setKind] = useState(conversation ? "conversation" : "");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const request = { sessionId, turnId, offset, limit: 50, kind: kind || null, query: query || null };
  const result = useQuery({
    queryKey: ["agent-trace", "events", request, revision],
    queryFn: () => traceApi.events(request),
    retry: false,
  });
  return (
    <TracePanel
      title={conversation ? "对话与推理摘要" : "原始事件索引"}
      help="每条预览最多保留 4,000 个字符；检索在预览中进行，完整内容通过原始行查看。重复的日志封装在原始事件中保留并标记，在对话计数中去重。"
    >
      <form
        className="mb-4 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(draft);
          setOffset(0);
        }}
      >
        <Input
          aria-label="检索事件预览"
          placeholder="检索事件预览"
          className="min-w-40 flex-1"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <NativeSelect
          aria-label="事件类型"
          className="h-9 rounded-md border px-2 text-sm"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setOffset(0);
          }}
        >
          {conversation ? <option value="conversation">对话与推理</option> : <option value="">全部事件</option>}
          {Object.entries(kindLabels)
            .filter(([k]) => !conversation || ["user", "assistant", "reasoning", "plan"].includes(k))
            .map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
        </NativeSelect>
        <Button variant="outline" type="submit">
          <Search className="size-4" />
          搜索
        </Button>
      </form>
      {result.isFetching && (
        <div className="mb-3 flex items-center gap-2 text-xs">
          <Spinner size="xs" />
          读取事件…
        </div>
      )}
      {result.error && (
        <p role="alert" className="text-destructive text-sm">
          {String(result.error)}
        </p>
      )}
      <div
        className="max-h-[max(24rem,calc(100dvh-24rem))] space-y-2 overflow-auto pr-1"
        role="region"
        tabIndex={0}
        aria-label="事件列表"
      >
        {result.data?.items.map((event) => (
          <EventCard key={event.line} event={event} onEvidence={onEvidence} />
        ))}
        {result.data?.total === 0 && (
          <p className="text-muted-foreground py-10 text-center text-sm">没有匹配的事件。</p>
        )}
      </div>
      <TracePager
        offset={offset}
        total={result.data?.total ?? 0}
        size={50}
        onChange={setOffset}
        busy={result.isFetching}
      />
    </TracePanel>
  );
}
function EventCard({ event, onEvidence }: { event: TraceEvent; onEvidence: (line: number) => void }) {
  return (
    <article
      className={cn(
        "rounded-lg border p-3",
        event.kind === "user" && "bg-muted/30",
        event.kind === "error" && "border-destructive/40",
        event.duplicate && "opacity-60",
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={event.kind === "error" ? "destructive" : "secondary"}>
            {kindLabels[event.kind] ?? event.kind}
          </Badge>
          <span className="text-muted-foreground text-[10px]">{dateTime(event.timestamp)}</span>
          {event.duplicate && <span className="text-muted-foreground text-[10px]">重复封装 / 无用量增量</span>}
        </div>
        <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => onEvidence(event.line)}>
          原始 L{count(event.line)}
          <ExternalLink className="size-3" />
        </Button>
      </div>
      {event.text.length > 600 ? (
        <details>
          <summary className="cursor-pointer text-xs leading-relaxed whitespace-pre-wrap">
            {event.text.slice(0, 240)}…
          </summary>
          <pre
            className="mt-3 overflow-auto text-xs leading-relaxed break-words whitespace-pre-wrap"
            role="region"
            tabIndex={0}
          >
            {event.text}
          </pre>
        </details>
      ) : (
        <pre
          className="overflow-auto text-xs leading-relaxed break-words whitespace-pre-wrap"
          role="region"
          tabIndex={0}
        >
          {event.text || "此事件没有文本内容"}
        </pre>
      )}
      {event.truncated && <p className="text-warning mt-2 text-xs">预览已截断；原始事件保留完整内容。</p>}
    </article>
  );
}
