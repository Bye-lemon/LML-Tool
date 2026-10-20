import { NativeSelect } from "@/components/ui/native-select";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Scrollable event region supports keyboard scrolling. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, PanelRightOpen, Pause, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { traceApi } from "@/lib/agent-trace/api";
import { categoryLabels, compact, count, duration, kindLabels, percent, statusLabels } from "@/lib/agent-trace/metrics";
import {
  bucketAt,
  fitWindow,
  focusWindow,
  packLanes,
  traceColor,
  type TraceFocus,
  type TraceWindow,
} from "@/lib/agent-trace/timeline";
import type { TraceAnalysis, TraceMoment } from "@/lib/generated/ipc-types";
import { TracePanel, TracePager } from "./TraceCommon";

import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { TraceLoading } from "./TraceLoading";
import { useTraceWidth } from "./useTraceWidth";
import { TraceInspector } from "./TraceInspector";

export function TraceExplorer({
  analysis,
  turnId,
  focus,
  onEvidence,
  onReview,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  focus?: TraceFocus | null;
  onEvidence: (line: number) => void;
  onReview?: (line: number) => void;
}) {
  const { ref: workspaceRef, width: workspaceWidth } = useTraceWidth();
  const compactInspector = workspaceWidth != null && workspaceWidth < 1050;
  const inspectorToggle = useRef<HTMLButtonElement>(null);
  const selectionTrigger = useRef<HTMLElement | SVGElement | null>(null);
  const [lastFocus, setLastFocus] = useState(focus);
  const [locatedFocus, setLocatedFocus] = useState<TraceFocus | null>(null);
  const bounds = useMemo(
    () => ({
      start: analysis.summary.startedAt ?? 0,
      end: Math.max((analysis.summary.startedAt ?? 0) + 1, analysis.summary.endedAt ?? 1),
    }),
    [analysis.summary.startedAt, analysis.summary.endedAt],
  );
  const [view, setView] = useState<TraceWindow | null>(() => (focus ? focusWindow(focus, bounds) : null));
  const [offset, setOffset] = useState(0);
  const [cursor, setCursor] = useState<number | null>(focus?.start ?? null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [selected, setSelected] = useState<TraceMoment | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const chartContainer = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(1100);
  const request = {
    sessionId: analysis.session.id,
    turnId,
    start: view?.start ?? null,
    end: view?.end ?? null,
    offset,
    limit: 600,
  };
  const result = useQuery({
    queryKey: ["agent-trace", "explorer", request, analysis.revision],
    queryFn: async () => ({
      ...(await traceApi.explorer(request)),
      offset: request.offset,
      revision: analysis.revision,
    }),
    retry: false,
  });
  const [snapshot, setSnapshot] = useState<typeof result.data>();
  if (result.data && snapshot !== result.data) setSnapshot(result.data);
  const data = result.data ?? snapshot;
  const hasData = !!data;
  useEffect(() => {
    const element = chartContainer.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setChartWidth(Math.max(620, Math.floor(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasData]);
  const start = data?.viewStart ?? view?.start ?? bounds.start;
  const end = data?.viewEnd ?? view?.end ?? bounds.end;
  const time = Math.max(start, Math.min(end, cursor ?? start));
  const entries = data?.entries;
  if (entries && selected) {
    const latest = entries.find((entry) => entry.id === selected.id) ?? null;
    if (latest !== selected) setSelected(latest);
  }
  if (focus && lastFocus !== focus) {
    setLastFocus(focus);
    setView(focusWindow(focus, bounds));
    setOffset(0);
    setCursor(focus.start);
    setPlaying(false);
  }
  if (focus?.line != null && entries && locatedFocus !== focus) {
    const entry = entries.find((e) => e.line === focus.line || e.resultLine === focus.line);
    if (entry) {
      setLocatedFocus(focus);
      setSelected(entry);
      setInspectorOpen(true);
    }
  }
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(
      () => setCursor((previous) => Math.min(end, (previous ?? start) + ((end - start) / 240) * speed)),
      50,
    );
    return () => window.clearInterval(timer);
  }, [playing, start, end, speed]);
  if (playing && cursor != null && cursor >= end) setPlaying(false);
  const shown = useMemo(
    () =>
      (entries ?? []).filter(
        (e) =>
          (!category || e.category === category || e.kind !== "tool") &&
          (!onlyFailed || e.status === "failed" || e.kind === "error") &&
          (!query || `${e.label} ${e.turnId} ${e.line}`.toLowerCase().includes(query.toLowerCase())),
      ),
    [entries, category, onlyFailed, query],
  );
  const lanes = useMemo(() => packLanes(shown), [shown]);
  const bucket = bucketAt(data?.buckets ?? [], time);
  const markers = shown.filter((e) => e.start != null && ["error", "compaction", "plan", "lifecycle"].includes(e.kind));
  const left = 116,
    right = chartWidth - 20,
    plotWidth = right - left;
  const x = (t: number) => left + Math.max(0, Math.min(1, (t - start) / Math.max(1, end - start))) * plotWidth;
  const maxTokens = Math.max(1, ...(data?.buckets.map((b) => b.tokens.input + b.tokens.output) ?? []));
  const maxPressure = Math.max(1, ...(data?.buckets.map((b) => b.pressureMax ?? 0) ?? []));
  const height = 285 + Math.max(1, lanes.length) * 26;
  function changeWindow(next: TraceWindow | null) {
    setView(next);
    setOffset(0);
    setPlaying(false);
  }
  function zoom(factor: number) {
    const width = (end - start) * factor;
    changeWindow(fitWindow(time - width / 2, time + width / 2, bounds));
  }
  function pan(direction: number) {
    const delta = (end - start) * 0.6 * direction;
    changeWindow(fitWindow(start + delta, end + delta, bounds));
  }
  function choose(entry: TraceMoment) {
    selectionTrigger.current = document.activeElement as HTMLElement | SVGElement;
    setSelected(entry);
    setInspectorOpen(true);
    if (entry.start != null) setCursor(entry.start);
    setPlaying(false);
  }
  function pointerTime(clientX: number) {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return start;
    return (
      start +
      Math.max(0, Math.min(1, (((clientX - box.left) / box.width) * chartWidth - left) / plotWidth)) * (end - start)
    );
  }
  return (
    <div ref={workspaceRef} className="trace-explorer-grid" data-inspector-open={inspectorOpen && !compactInspector}>
      <TracePanel
        actions={
          <Button
            ref={inspectorToggle}
            size="sm"
            variant="outline"
            aria-expanded={inspectorOpen}
            onClick={() => setInspectorOpen((open) => !open)}
          >
            <PanelRightOpen className="size-4" />
            调用详情
          </Button>
        }
        title="统一执行时间轴"
        help="工具、用量、上下文和异常共用时间轴。用量记录是时间点，不能推算模型请求时长。拖选时间区间可放大；游标附近的事件表示时间相关，不证明因果。图表聚合覆盖整个可见窗口，具体事件按页读取。"
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            aria-label="向前平移时间窗口"
            onClick={() => pan(-1)}
            disabled={!data || result.isFetching || start <= bounds.start}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="向后平移时间窗口"
            onClick={() => pan(1)}
            disabled={!data || result.isFetching || end >= bounds.end}
          >
            <ArrowRight className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="放大时间轴"
            disabled={!data || result.isFetching}
            onClick={() => zoom(0.5)}
          >
            <ZoomIn className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="缩小时间轴"
            disabled={!data || result.isFetching}
            onClick={() => zoom(2)}
          >
            <ZoomOut className="size-4" />
          </Button>
          <Button size="sm" variant="outline" disabled={!data || result.isFetching} onClick={() => changeWindow(null)}>
            <RotateCcw className="size-3.5" />
            全范围
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (time >= end) setCursor(start);
              setPlaying((v) => !v);
            }}
            disabled={!data || result.isFetching}
          >
            <span>{playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}</span>
            {playing ? "暂停" : "回放"}
          </Button>
          <NativeSelect
            aria-label="回放速度"
            className="h-8 rounded border px-2 text-xs"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          >
            {[0.5, 1, 2, 4].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </NativeSelect>
          <Badge variant="secondary">窗口 {duration(end - start)}</Badge>
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <Input
            aria-label="筛选当前页时间轴事件"
            placeholder="筛选当前页：工具、Turn、行号"
            className="h-8 min-w-48 flex-1"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <NativeSelect
            aria-label="时间轴工具分类"
            className="h-8 rounded border px-2 text-xs"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">全部工具分类</option>
            {Object.entries(categoryLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </NativeSelect>
          <label className="flex items-center gap-2 px-2 text-xs">
            <Checkbox checked={onlyFailed} onCheckedChange={(checked) => setOnlyFailed(checked === true)} />
            只看失败 / 错误
          </label>
        </div>
        {result.error && (
          <p role="alert" className="text-destructive mb-3 text-sm">
            {data && "更新失败，仍显示上次已读取的时间窗口。"}
            {String(result.error)}{" "}
            <Button size="sm" variant="ghost" onClick={() => void result.refetch()}>
              重试
            </Button>
          </p>
        )}
        {result.isFetching && data && (
          <p role="status" className="text-muted-foreground mb-2 text-xs">
            正在更新时间窗口，保留上次结果…
          </p>
        )}
        {data && data.total > data.entries.length && (
          <p className="text-warning mb-2 text-xs">
            当前窗口共 {count(data.total)} 条具体事件，本页 {count(data.entries.length)}{" "}
            条；放大或翻页查看其余事件。Token / 异常聚合条带仍覆盖整个窗口。
          </p>
        )}
        {!data && !result.error && <TraceLoading kind="timeline" label="读取时间窗口" />}
        {data && (
          <>
            <div ref={chartContainer} className="trace-chart overflow-auto rounded-lg border">
              <svg
                ref={svg}
                viewBox={`0 0 ${chartWidth} ${height}`}
                className="block w-full min-w-[620px] touch-none select-none"
                role="group"
                aria-label="工具、Token、上下文与异常的统一时间轴"
              >
                <rect width={chartWidth} height={height} fill="var(--card)" />
                {Array.from({ length: 7 }, (_, i) => {
                  const t = start + ((end - start) * i) / 6;
                  return (
                    <g key={i}>
                      <line x1={x(t)} x2={x(t)} y1={28} y2={height - 16} stroke="var(--border)" strokeDasharray="3 4" />
                      <text
                        x={x(t)}
                        y={18}
                        textAnchor={i === 6 ? "end" : "start"}
                        fontSize="10"
                        fill="var(--muted-foreground)"
                      >
                        {duration(t - bounds.start)}
                      </text>
                    </g>
                  );
                })}
                <text x="10" y="65" fontSize="11" fill="var(--foreground)">
                  Token 增量
                </text>
                <text x="10" y="81" fontSize="9" fill="var(--muted-foreground)">
                  输入 / 输出
                </text>
                <text x="10" y="142" fontSize="11" fill="var(--foreground)">
                  上下文占用
                </text>
                <text x="10" y="158" fontSize="9" fill="var(--muted-foreground)">
                  窗口内峰值
                </text>
                <text x="10" y="211" fontSize="11" fill="var(--foreground)">
                  异常 / 压缩
                </text>
                {data?.buckets.map((b, i) => {
                  const bx = x(b.start),
                    bw = Math.max(1, x(b.end) - bx - 1),
                    input = (b.tokens.input / maxTokens) * 62,
                    output = (b.tokens.output / maxTokens) * 62;
                  return (
                    <g key={i}>
                      <rect x={bx} y={104 - input} width={bw} height={input} fill="var(--chart-1)" opacity="0.8" />
                      <rect x={bx} y={104 - input - output} width={bw} height={output} fill="var(--chart-2)" />
                      {b.pressureMax != null && (
                        <rect
                          x={bx}
                          y={181 - (b.pressureMax / maxPressure) * 56}
                          width={bw}
                          height={(b.pressureMax / maxPressure) * 56}
                          fill={b.pressureMax >= 0.8 ? "var(--warning)" : "var(--chart-3)"}
                          opacity="0.65"
                        />
                      )}
                      {b.failures + b.errors > 0 && (
                        <rect x={bx} y={199} width={Math.max(3, bw)} height={8} fill="var(--destructive)" />
                      )}
                      {b.compactions > 0 && (
                        <rect x={bx} y={210} width={Math.max(3, bw)} height={5} fill="var(--chart-3)" />
                      )}
                      {b.largeOutputs > 0 && (
                        <rect x={bx} y={218} width={Math.max(3, bw)} height={4} fill="var(--warning)" />
                      )}
                    </g>
                  );
                })}
                <line
                  x1={left}
                  x2={right}
                  y1={181 - (0.8 / maxPressure) * 56}
                  y2={181 - (0.8 / maxPressure) * 56}
                  stroke="var(--warning)"
                  strokeDasharray="3 3"
                />
                <rect
                  x={left}
                  y={30}
                  width={plotWidth}
                  height={198}
                  fill="transparent"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const t = pointerTime(e.clientX);
                    setDrag({ start: t, end: t });
                    setPlaying(false);
                  }}
                  onPointerMove={(e) => {
                    if (drag) setDrag({ ...drag, end: pointerTime(e.clientX) });
                  }}
                  onPointerUp={(e) => {
                    if (!drag) return;
                    const to = pointerTime(e.clientX);
                    if (Math.abs(to - drag.start) / (end - start) > 0.015)
                      changeWindow(fitWindow(Math.min(to, drag.start), Math.max(to, drag.start), bounds));
                    else setCursor(to);
                    setDrag(null);
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }}
                  onPointerCancel={() => setDrag(null)}
                />
                {markers.map((e, i) => (
                  <g key={e.id}>
                    <circle
                      className="trace-chart-control"
                      cx={x(e.start ?? start)}
                      cy={237 + (i % 2) * 9}
                      r={4}
                      fill={e.kind === "error" ? "var(--destructive)" : "var(--chart-3)"}
                      onClick={() => choose(e)}
                      role="button"
                      tabIndex={0}
                      aria-label={`${e.label} L${e.line}`}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          choose(e);
                        }
                      }}
                    >
                      <title>
                        {kindLabels[e.kind] ?? e.label} · L{e.line}
                      </title>
                    </circle>
                  </g>
                ))}
                {lanes.map((lane, i) => (
                  <g key={`${lane.category}:${lane.index}`}>
                    <text x="10" y={281 + i * 26} fontSize="10" fill="var(--muted-foreground)">
                      {categoryLabels[lane.category] ?? lane.category}
                      {lane.index > 0 ? ` · ${lane.index + 1}` : ""}
                    </text>
                    <line x1={left} x2={right} y1={289 + i * 26} y2={289 + i * 26} stroke="var(--border)" />
                    {lane.entries.map((e) => (
                      <rect
                        className="trace-chart-control"
                        key={e.id}
                        x={x(e.start!)}
                        y={267 + i * 26}
                        width={Math.max(4, x(e.end ?? e.start!) - x(e.start!))}
                        height={17}
                        rx={3}
                        fill={
                          e.status === "failed" ? "var(--destructive)" : (traceColor[e.category] ?? traceColor.other)
                        }
                        fillOpacity={e.end == null ? 0.35 : 0.75}
                        stroke={selected?.id === e.id ? "var(--foreground)" : "none"}
                        onClick={() => choose(e)}
                        role="button"
                        tabIndex={0}
                        aria-label={`${e.label} L${e.line}`}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            choose(e);
                          }
                        }}
                      >
                        <title>
                          {e.label} · {statusLabels[e.status] ?? e.status} · L{e.line}
                        </title>
                      </rect>
                    ))}
                  </g>
                ))}
                {drag && (
                  <rect
                    x={x(Math.min(drag.start, drag.end))}
                    y={30}
                    width={Math.abs(x(drag.end) - x(drag.start))}
                    height={height - 45}
                    fill="var(--primary)"
                    opacity="0.16"
                    pointerEvents="none"
                  />
                )}
                <line
                  x1={x(time)}
                  x2={x(time)}
                  y1={28}
                  y2={height - 12}
                  stroke="var(--foreground)"
                  strokeWidth={1.5}
                  pointerEvents="none"
                />
              </svg>
            </div>
            <div className="my-3 flex items-center gap-3">
              <label htmlFor="trace-shared-cursor" className="text-muted-foreground shrink-0 text-xs">
                共享游标
              </label>
              <input
                id="trace-shared-cursor"
                type="range"
                min={start}
                max={end}
                step={Math.max(1, Math.floor((end - start) / 2000))}
                value={time}
                className="min-w-0 flex-1"
                onChange={(e) => {
                  setCursor(Number(e.target.value));
                  setPlaying(false);
                }}
              />
              <output className="font-mono text-xs">{duration(time - bounds.start)}</output>
            </div>
            <div className="trace-explorer-metrics" aria-label="游标区间摘要">
              <span>
                输入 / 输出{" "}
                <strong>
                  {compact(bucket?.tokens.input ?? 0)} / {compact(bucket?.tokens.output ?? 0)}
                </strong>
              </span>
              <span>
                峰值上下文 <strong>{percent(bucket?.pressureMax ?? null)}</strong>
              </span>
              <span>
                失败 / 压缩{" "}
                <strong>
                  {bucket?.failures ?? 0} / {bucket?.compactions ?? 0}
                </strong>
              </span>
              <span>{data?.unknownTimestamps ?? 0} 条时间未知</span>
            </div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <h3 className="font-semibold">事件列表</h3>
              <span role="status" aria-live="polite" aria-atomic="true" className="text-muted-foreground">
                当前页筛选后 {shown.length} 条 · 点击查看详情
              </span>
            </div>
            <div
              className="trace-events-table rounded border"
              role="region"
              aria-label="时间轴事件表格区域，可横向滚动"
              tabIndex={0}
            >
              <div role="table" aria-label="时间轴事件列表">
                <div role="rowgroup">
                  <div
                    className="trace-event-row fluent-toolbar text-muted-foreground sticky top-0 border-b px-3 py-2 text-xs"
                    role="row"
                  >
                    <span role="columnheader">相对时间</span>
                    <span role="columnheader">工具 / 事件</span>
                    <span role="columnheader">状态</span>
                    <span role="columnheader">耗时</span>
                    <span role="columnheader">源行</span>
                  </div>
                </div>
                <div role="rowgroup">
                  {shown.map((entry) => (
                    <div
                      className={`trace-event-row hover:bg-muted/50 border-b px-3 py-2.5 text-xs last:border-b-0 ${selected?.id === entry.id ? "bg-primary/10" : ""}`}
                      key={entry.id}
                      role="row"
                      aria-selected={selected?.id === entry.id}
                    >
                      <span className="text-muted-foreground font-mono" role="cell">
                        {entry.start == null ? "未知" : duration(entry.start - bounds.start)}
                      </span>
                      <span className="min-w-0" role="cell">
                        <button
                          type="button"
                          className="focus-windows w-full truncate text-left font-medium"
                          aria-label={`选择事件 ${entry.label}，L${entry.line}`}
                          aria-pressed={selected?.id === entry.id}
                          onClick={() => choose(entry)}
                        >
                          {entry.label}
                        </button>
                      </span>
                      <span
                        className={entry.status === "failed" ? "text-destructive" : "text-muted-foreground"}
                        role="cell"
                      >
                        {statusLabels[entry.status] ?? kindLabels[entry.kind] ?? "未知"}
                      </span>
                      <span className="font-mono" role="cell">
                        {entry.kind === "tool" && entry.start != null && entry.end != null
                          ? duration(entry.end - entry.start)
                          : "—"}
                      </span>
                      <span className="text-muted-foreground font-mono" role="cell">
                        L{entry.line}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              {!result.isFetching && !result.error && !shown.length && (
                <div className="p-6 text-center text-sm">
                  <p className="text-muted-foreground">
                    {data.entries.length ? "当前页没有匹配事件" : "当前时间窗口没有事件"}
                  </p>
                  {(query || category || onlyFailed) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setQuery("");
                        setCategory("");
                        setOnlyFailed(false);
                      }}
                    >
                      清除事件筛选
                    </Button>
                  )}
                </div>
              )}
            </div>
            <TracePager
              offset={data.offset}
              total={data?.total ?? 0}
              size={600}
              onChange={(next) => {
                setOffset(next);
              }}
              busy={result.isFetching}
            />
          </>
        )}
      </TracePanel>
      {compactInspector ? (
        <Sheet modal={false} open={inspectorOpen} onOpenChange={setInspectorOpen}>
          <SheetContent
            side="right"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const target = selectionTrigger.current;
              if (target?.isConnected) target.focus();
              else inspectorToggle.current?.focus();
            }}
          >
            <div className="flex h-full min-h-0 flex-col gap-4">
              <SheetTitle>调用详情</SheetTitle>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <TraceInspector
                  embedded
                  sessionId={analysis.session.id}
                  revision={data?.revision ?? analysis.revision}
                  selected={selected}
                  onEvidence={onEvidence}
                  onReview={onReview}
                  onClose={() => setInspectorOpen(false)}
                />
              </div>
            </div>
          </SheetContent>
        </Sheet>
      ) : (
        inspectorOpen && (
          <TraceInspector
            sessionId={analysis.session.id}
            revision={data?.revision ?? analysis.revision}
            selected={selected}
            onEvidence={onEvidence}
            onReview={onReview}
            onClose={() => {
              setInspectorOpen(false);
              inspectorToggle.current?.focus();
            }}
          />
        )
      )}
    </div>
  );
}
