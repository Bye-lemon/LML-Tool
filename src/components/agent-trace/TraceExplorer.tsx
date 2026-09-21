import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Crosshair, Pause, Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { traceApi } from "@/lib/agent-trace/api";
import {
  categoryLabels,
  compact,
  count,
  dateTime,
  duration,
  kindLabels,
  percent,
  statusLabels,
} from "@/lib/agent-trace/metrics";
import {
  bucketAt,
  fitWindow,
  focusWindow,
  neighboringEntries,
  packLanes,
  traceColor,
  type TraceFocus,
  type TraceWindow,
} from "@/lib/agent-trace/timeline";
import type { TraceAnalysis, TraceMoment } from "@/lib/generated/ipc-types";
import { TraceMetric, TracePanel, TracePager } from "./TraceCommon";

export function TraceExplorer({
  analysis,
  turnId,
  focus,
  onEvidence,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  focus?: TraceFocus | null;
  onEvidence: (line: number) => void;
}) {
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
  const [selected, setSelected] = useState<TraceMoment | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [drag, setDrag] = useState<{ start: number; end: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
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
    queryFn: () => traceApi.explorer(request),
    retry: false,
  });
  const data = result.data;
  const start = data?.viewStart ?? view?.start ?? bounds.start;
  const end = data?.viewEnd ?? view?.end ?? bounds.end;
  const time = Math.max(start, Math.min(end, cursor ?? start));
  const entries = data?.entries;
  useEffect(() => {
    if (!focus) return;
    setView(focusWindow(focus, bounds));
    setOffset(0);
    setCursor(focus.start);
    setPlaying(false);
  }, [focus, bounds]);
  useEffect(() => {
    if (focus?.line != null && entries)
      setSelected(entries.find((e) => e.line === focus.line || e.resultLine === focus.line) ?? null);
  }, [focus, entries]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(
      () => setCursor((previous) => Math.min(end, (previous ?? start) + ((end - start) / 240) * speed)),
      50,
    );
    return () => window.clearInterval(timer);
  }, [playing, start, end, speed]);
  useEffect(() => {
    if (cursor != null && cursor >= end) setPlaying(false);
  }, [cursor, end]);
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
  const near = neighboringEntries(shown, time);
  const bucket = bucketAt(data?.buckets ?? [], time);
  const bucketEntries = (entries ?? []).filter(
    (e) => bucket && e.start != null && e.start >= bucket.start && e.start <= bucket.end,
  );
  const usage = bucketEntries.filter((e) => e.kind === "usage");
  const markers = shown.filter((e) => e.start != null && ["error", "compaction", "plan", "lifecycle"].includes(e.kind));
  const left = 116,
    right = 1080,
    plotWidth = right - left;
  const x = (t: number) => left + Math.max(0, Math.min(1, (t - start) / Math.max(1, end - start))) * plotWidth;
  const maxTokens = Math.max(1, ...(data?.buckets.map((b) => b.tokens.input + b.tokens.output) ?? []));
  const maxPressure = Math.max(1, ...(data?.buckets.map((b) => b.pressureMax ?? 0) ?? []));
  const height = 285 + Math.max(1, lanes.length) * 26;
  function changeWindow(next: TraceWindow | null) {
    setView(next);
    setOffset(0);
    setPlaying(false);
    setSelected(null);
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
    setSelected(entry);
    if (entry.start != null) setCursor(entry.start);
    setPlaying(false);
  }
  function pointerTime(clientX: number) {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return start;
    return (
      start + Math.max(0, Math.min(1, (((clientX - box.left) / box.width) * 1100 - left) / plotWidth)) * (end - start)
    );
  }
  const cell = (label: string, value: string) => (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  );
  return (
    <TracePanel
      title="统一执行时间轴"
      help="工具、用量、上下文和异常共用时间轴。用量记录是时间点，不能推算模型请求时长。拖选时间区间可放大；游标附近的事件表示时间相关，不证明因果。图表聚合覆盖整个可见窗口，具体事件按页读取。"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-label="向前平移时间窗口"
          onClick={() => pan(-1)}
          disabled={start <= bounds.start}
        >
          <ArrowLeft className="size-4" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-label="向后平移时间窗口"
          onClick={() => pan(1)}
          disabled={end >= bounds.end}
        >
          <ArrowRight className="size-4" />
        </Button>
        <Button size="sm" variant="outline" aria-label="放大时间轴" onClick={() => zoom(0.5)}>
          <ZoomIn className="size-4" />
        </Button>
        <Button size="sm" variant="outline" aria-label="缩小时间轴" onClick={() => zoom(2)}>
          <ZoomOut className="size-4" />
        </Button>
        <Button size="sm" variant="outline" onClick={() => changeWindow(null)}>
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
          disabled={!data}
        >
          <span>{playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}</span>
          {playing ? "暂停" : "回放"}
        </Button>
        <select
          aria-label="回放速度"
          className="bg-background h-8 rounded border px-2 text-xs"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
        >
          {[0.5, 1, 2, 4].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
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
        <select
          aria-label="时间轴工具分类"
          className="bg-background h-8 rounded border px-2 text-xs"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">全部工具分类</option>
          {Object.entries(categoryLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 px-2 text-xs">
          <input type="checkbox" checked={onlyFailed} onChange={(e) => setOnlyFailed(e.target.checked)} />
          只看失败 / 错误
        </label>
      </div>
      {result.error && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {String(result.error)}{" "}
          <Button size="sm" variant="ghost" onClick={() => void result.refetch()}>
            重试
          </Button>
        </p>
      )}
      {result.isFetching && (
        <p role="status" className="text-muted-foreground mb-2 text-xs">
          读取时间窗口…
        </p>
      )}
      {data && data.total > data.entries.length && (
        <p className="text-warning mb-2 text-xs">
          当前窗口共 {count(data.total)} 条具体事件，本页 {count(data.entries.length)} 条；放大或翻页查看其余事件。Token
          / 异常聚合条带仍覆盖整个窗口。
        </p>
      )}
      <div className="max-h-[max(24rem,calc(100dvh-24rem))] overflow-auto rounded-lg border">
        <svg
          ref={svg}
          viewBox={`0 0 1100 ${height}`}
          className="block w-full min-w-[700px] touch-none select-none"
          role="group"
          aria-label="工具、Token、上下文与异常的统一时间轴"
        >
          <rect width="1100" height={height} fill="var(--card)" />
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
                {b.compactions > 0 && <rect x={bx} y={210} width={Math.max(3, bw)} height={5} fill="var(--chart-3)" />}
                {b.largeOutputs > 0 && <rect x={bx} y={218} width={Math.max(3, bw)} height={4} fill="var(--warning)" />}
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
                  key={e.id}
                  x={x(e.start!)}
                  y={267 + i * 26}
                  width={Math.max(4, x(e.end ?? e.start!) - x(e.start!))}
                  height={17}
                  rx={3}
                  fill={e.status === "failed" ? "var(--destructive)" : (traceColor[e.category] ?? traceColor.other)}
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
      <TracePager
        offset={offset}
        total={data?.total ?? 0}
        size={600}
        onChange={(next) => {
          setOffset(next);
          setSelected(null);
        }}
        busy={result.isFetching}
      />
      <div className="responsive-metrics mt-4">
        <TraceMetric
          label="游标区间输入 / 输出"
          value={`${compact(bucket?.tokens.input ?? 0)} / ${compact(bucket?.tokens.output ?? 0)}`}
          detail={`${bucket?.requests ?? 0} 条用量记录`}
        />
        <TraceMetric
          label="区间峰值上下文"
          value={percent(bucket?.pressureMax ?? null)}
          detail={bucket?.contextMax != null ? `${count(bucket.contextMax)} 输入 Token` : "没有可用记录"}
        />
        <TraceMetric
          label="区间失败 / 压缩"
          value={`${bucket?.failures ?? 0} / ${bucket?.compactions ?? 0}`}
          detail={`${bucket?.largeOutputs ?? 0} 次大输出`}
        />
        <TraceMetric
          label="当前游标时间"
          value={new Date(time).toLocaleTimeString("zh-CN", { hour12: false })}
          detail={`${data?.unknownTimestamps ?? 0} 条缺少起始时间，保留在事件列表`}
        />
      </div>
      <div className="responsive-panels mt-4">
        <section className="min-w-0 rounded-lg border p-3">
          <h3 className="mb-2 text-sm font-semibold">游标附近事件</h3>
          <p className="text-muted-foreground mb-3 text-xs">
            按时间距离排列当前页事件；输入增长与工具输出只能建立时间关联。
          </p>
          <div className="max-h-80 space-y-1 overflow-auto">
            {near.map((e) => (
              <button
                type="button"
                key={e.id}
                className="hover:bg-muted flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs"
                onClick={() => choose(e)}
              >
                <span className="text-muted-foreground w-16 shrink-0 font-mono">
                  {duration((e.start ?? time) - bounds.start)}
                </span>
                <span className="min-w-0 flex-1 truncate">{e.label}</span>
                <span>L{e.line}</span>
              </button>
            ))}
            {!near.length && <p className="text-muted-foreground py-4 text-xs">本页没有带时间的匹配事件。</p>}
          </div>
          {usage.length > 0 && (
            <p className="text-muted-foreground mt-2 text-xs">
              当前区间模型：{[...new Set(usage.map((e) => e.label))].join("、")}
            </p>
          )}
        </section>
        <section className="min-w-0 rounded-lg border p-3">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Crosshair className="size-4" />
            {selected ? selected.label : "选择事件查看关联证据"}
          </h3>
          {selected && (
            <>
              <dl className="space-y-2 text-xs">
                {cell("类型", kindLabels[selected.kind] ?? selected.kind)}
                {cell("Turn", selected.turnId || "未归因")}
                {cell("时间", dateTime(selected.start))}
                {cell(
                  "耗时",
                  selected.kind === "tool" && selected.start != null && selected.end != null
                    ? duration(selected.end - selected.start)
                    : "未记录请求区间",
                )}
                {selected.tokens &&
                  cell("输入 / 输出", `${count(selected.tokens.input)} / ${count(selected.tokens.output)}`)}
                {selected.contextTokens != null && cell("请求输入", count(selected.contextTokens))}
                {selected.status && cell("状态", statusLabels[selected.status] ?? selected.status)}
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => onEvidence(selected.line)}>
                  原始 L{selected.line}
                </Button>
                {selected.resultLine != null && (
                  <Button variant="outline" size="sm" onClick={() => onEvidence(selected.resultLine!)}>
                    结果 L{selected.resultLine}
                  </Button>
                )}
              </div>
            </>
          )}
        </section>
      </div>
      <details className="text-muted-foreground mt-3 text-xs">
        <summary className="cursor-pointer">本页全部事件（含无时间记录）</summary>
        <div className="mt-2 max-h-64 space-y-1 overflow-auto">
          {shown.map((e) => (
            <button
              key={e.id}
              className="hover:bg-muted flex w-full justify-between gap-3 rounded p-2 text-left"
              onClick={() => choose(e)}
            >
              <span>{e.label}</span>
              <span>
                L{e.line}
                {e.start == null ? " · 时间未知" : ""}
              </span>
            </button>
          ))}
        </div>
      </details>
    </TracePanel>
  );
}
