import { Pause, Play, SkipBack, SkipForward, RotateCcw } from "lucide-react";
import type { useResourceReplay } from "@/hooks/useResourceReplay";
import type { TraceMoment, TraceTurn } from "@/lib/generated/ipc-types";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { dateTime, duration, count, statusLabels } from "@/lib/agent-trace/metrics";
import {
  REPLAY_LIMIT,
  replayLaneMarks,
  replayTurnBands,
  replayTurnMarks,
  replayTurnStatus,
} from "@/lib/agent-trace/resource-replay";
import { useTraceWidth } from "./useTraceWidth";

const lanes = [
  ["user", "用户输入"],
  ["read", "读取"],
  ["write", "写入"],
  ["search", "搜索"],
  ["shell", "命令"],
  ["mcp", "MCP"],
  ["agent", "Agent"],
  ["other", "其他工具"],
  ["usage", "模型请求"],
  ["error", "错误与失败"],
  ["compaction", "上下文压缩"],
  ["lifecycle", "计划与状态"],
] as const;
const laneOf = (e: TraceMoment) =>
  e.kind === "tool"
    ? ["read", "write", "search", "shell", "mcp", "agent"].includes(e.category)
      ? e.category
      : "other"
    : e.kind === "failure"
      ? "error"
      : e.kind === "plan"
        ? "lifecycle"
        : e.kind;
const colorOf = (lane: string) =>
  lane === "error"
    ? "var(--destructive)"
    : lane === "write"
      ? "var(--chart-3)"
      : lane === "read"
        ? "var(--chart-2)"
        : lane === "usage"
          ? "var(--chart-5)"
          : "var(--chart-1)";

export function TraceResourceTimeline({
  replay,
  onEvidence,
  turns,
  turnId,
  onTurn,
}: {
  replay: ReturnType<typeof useResourceReplay>;
  onEvidence: (line: number) => void;
  turns: TraceTurn[];
  turnId: string | null;
  onTurn?: (id: string | null) => void;
}) {
  const { query, points, axis, start, end, value, cursor, current } = replay;
  const entries = query.data?.entries ?? [];
  const chartEntries = entries.flatMap((e) =>
    e.kind === "tool" && e.status === "failed" && e.resultLine != null
      ? [
          e,
          {
            ...e,
            kind: "failure",
            label: `${e.label} · 失败结果`,
            line: e.resultLine,
            start: e.end,
            end: e.end,
            resultLine: null,
          },
        ]
      : [e],
  );
  const shownLanes = lanes.filter(([key]) => chartEntries.some((e) => laneOf(e) === key));
  const { ref: chartRef, width } = useTraceWidth();
  const chartWidth = Math.max(760, width ?? 1000);
  const stepIndex = new Map(points.map((p, i) => [`${p.moment.id}:${p.result}`, i]));
  const x = (v: number) => 110 + Math.max(0, Math.min(1, (v - start) / Math.max(1, end - start))) * (chartWidth - 130);
  const turnBands = replayTurnBands(turns, points, axis, turnId);
  const turnMarks = replayTurnMarks(turnBands, start, end);
  const currentTurn =
    turnId != null
      ? turnBands.find((b) => b.turn.id === turnId)
      : cursor == null
        ? undefined
        : axis === "step" || cursor.line != null
          ? turnBands.find((b) => b.turn.id === current?.moment.turnId)
          : turnBands
              .filter((b) => b.start != null && b.end != null && b.start <= value && b.end >= value)
              .sort((a, b) => b.start! - a.start!)[0];
  const navigableTurns = turnBands.filter((b) => b.pointIndex != null);
  function adjacentTurn(direction: number) {
    if (currentTurn) {
      const index = navigableTurns.findIndex((b) => b.turn.id === currentTurn.turn.id);
      return index < 0 ? undefined : navigableTurns[index + direction];
    }
    if (cursor == null) return direction > 0 ? navigableTurns[0] : navigableTurns.at(-1);
    if (direction > 0) return navigableTurns.find((b) => b.start != null && b.start > value);
    for (let index = navigableTurns.length - 1; index >= 0; index--) {
      const band = navigableTurns[index];
      if (band.start != null && band.start < value) return band;
    }
    return undefined;
  }
  function jumpTurn(direction: number) {
    const band = adjacentTurn(direction);
    if (band?.pointIndex != null) replay.seekPoint(band.pointIndex);
  }
  const buckets = query.data?.buckets ?? [];
  const maxTokens = Math.max(1, ...buckets.map((b) => b.tokens.input + b.tokens.output));
  const maxContext = Math.max(1, ...buckets.map((b) => b.contextMax ?? 0));
  const chartHeight = 60 + shownLanes.length * 26;
  const hasTokens = axis === "time" && buckets.some((b) => b.requests > 0);
  const baseY = chartHeight + (hasTokens ? 48 : 0);
  function eventSeek(e: TraceMoment) {
    const index = points.findIndex((p) => p.moment.id === e.id && p.result === (e.kind === "failure"));
    if (index >= 0) replay.seekPoint(index);
  }
  function nextKindIndex(kind: "write" | "error") {
    return points.findIndex(
      (p, i) =>
        (kind === "write"
          ? !p.result && p.moment.category === "write"
          : p.moment.kind === "error" || (p.result && p.moment.status === "failed")) &&
        (cursor == null || i > points.indexOf(current!)),
    );
  }
  function nextKind(kind: "write" | "error") {
    const index = nextKindIndex(kind);
    if (index >= 0) replay.seekPoint(index);
  }
  return (
    <section className="bg-card space-y-3 rounded-lg border p-3" aria-label="资源重放时间轴">
      <div ref={chartRef} className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">会话时间轴</h3>
        <HelpTooltip label="时间轴与重放范围">
          按实际日志时间重放，空档不会被压缩；步骤轴按源行顺序，可查看缺少时间戳的事件。节点位置保持固定，未发生的访问淡化。调用结果只在记录的结束时间或结果行到达后显示。回放不执行命令。计价与上下文信息仅显示已记录部分。
        </HelpTooltip>
        <Button
          size="sm"
          variant="outline"
          aria-label={replay.playing ? "暂停资源重放" : "播放资源重放"}
          disabled={!points.length || query.isFetching}
          onClick={replay.toggle}
        >
          {replay.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          {replay.playing ? "暂停" : "播放"}
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="上一步资源事件"
          disabled={!points.length}
          onClick={() => replay.step(-1)}
        >
          <SkipBack className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          aria-label="下一步资源事件"
          disabled={!points.length}
          onClick={() => replay.step(1)}
        >
          <SkipForward className="size-4" />
        </Button>
        <Button size="sm" variant="ghost" disabled={!points.length} onClick={() => replay.seekPoint(0)}>
          <RotateCcw className="size-3.5" />
          从头重放
        </Button>
        <NativeSelect
          aria-label="资源重放速度"
          value={replay.speed}
          onChange={(e) => replay.setSpeed(Number(e.target.value))}
        >
          {[1, 4, 16].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="资源重放横轴"
          value={axis}
          onChange={(e) => replay.changeAxis(e.target.value as "time" | "step")}
        >
          <option value="time">实际时间</option>
          <option value="step">事件步骤</option>
        </NativeSelect>
        <Button size="sm" variant={cursor == null ? "secondary" : "ghost"} onClick={replay.all}>
          全部事件
        </Button>
        <Button size="sm" variant="ghost" disabled={nextKindIndex("write") < 0} onClick={() => nextKind("write")}>
          下一次写入
        </Button>
        <Button size="sm" variant="ghost" disabled={nextKindIndex("error") < 0} onClick={() => nextKind("error")}>
          下一处失败
        </Button>
      </div>
      {query.isPending && (
        <p role="status" className="text-muted-foreground text-sm">
          正在读取会话时间轴…
        </p>
      )}
      {query.error && (
        <p role="alert" className="text-destructive text-sm">
          {String(query.error)}
          <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
            重试时间轴
          </Button>
        </p>
      )}
      {query.data && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3" aria-label="Turn 导航">
            <Button
              size="sm"
              variant="outline"
              aria-label="上一轮 Turn"
              disabled={!adjacentTurn(-1)}
              onClick={() => jumpTurn(-1)}
            >
              上一轮
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="下一轮 Turn"
              disabled={!adjacentTurn(1)}
              onClick={() => jumpTurn(1)}
            >
              下一轮
            </Button>
            <span className="text-sm font-medium" role="status" aria-label="当前 Turn">
              {currentTurn
                ? `Turn ${currentTurn.number} / ${turns.length}`
                : cursor == null
                  ? `全部 Turn · ${turnBands.length} 轮`
                  : current?.moment.turnId
                    ? "轮次间空档"
                    : "未归属 Turn"}
            </span>
            {currentTurn && (
              <>
                <span className="text-muted-foreground text-xs">
                  {statusLabels[replayTurnStatus(currentTurn, points, cursor, value)] ?? "状态未知"}
                </span>
                <span className="min-w-0 flex-1 text-sm break-all">{currentTurn.turn.title || "未命名轮次"}</span>
                {onTurn && turnId == null && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      replay.pause();
                      onTurn(currentTurn.turn.id);
                    }}
                  >
                    仅查看此 Turn
                  </Button>
                )}
              </>
            )}
            {onTurn && turnId != null && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  replay.pause();
                  onTurn(null);
                }}
              >
                返回全部 Turn
              </Button>
            )}
          </div>
          {query.data.total > REPLAY_LIMIT && (
            <p role="status" className="text-warning text-xs">
              时间轴保留前 {count(REPLAY_LIMIT)} 项，共 {count(query.data.total)} 项；请缩小 Turn
              范围。资源关联另受资源地图上限限制。
            </p>
          )}
          {!!query.data.unknownTimestamps && (
            <p role="status" className="text-warning text-xs">
              {count(query.data.unknownTimestamps)} 项缺少时间戳，不参与实际时间重放；可切换事件步骤查看。
            </p>
          )}
          {entries.some((e) => e.kind === "tool" && e.resultLine != null && e.end == null) && (
            <p role="status" className="text-warning text-xs">
              部分调用结果缺少结束时间，可切换事件步骤查看结果状态。
            </p>
          )}
          {shownLanes.some(([key]) => entries.filter((e) => laneOf(e) === key).length > 240) && (
            <p className="text-muted-foreground text-xs">
              密集泳道按位置合并；点击定位桶内第一项，前后步仍可逐项查看。
            </p>
          )}
          {!points.length ? (
            <p className="text-muted-foreground text-sm">当前横轴没有可重放事件。</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <svg
                  role="group"
                  aria-label="Turn 分段"
                  viewBox={`0 0 ${chartWidth} 42`}
                  className="w-full min-w-[760px]"
                >
                  <text x="6" y="26" fill="var(--muted-foreground)" fontSize="14">
                    Turn
                  </text>
                  {turnMarks.map((mark) => {
                    const band = mark.band;
                    const width = Math.max(4, x(mark.end) - x(mark.start));
                    const caption = `Turn ${band.number}${mark.count > 1 ? ` · ${mark.count}轮` : ""}`;
                    const captionWidth = 16 + caption.length * 7;
                    const selected = currentTurn?.turn.id === band.turn.id;
                    return (
                      <g
                        key={band.turn.id}
                        role="button"
                        tabIndex={band.pointIndex == null ? -1 : 0}
                        aria-label={`定位 Turn ${band.number}：${band.turn.title || "未命名轮次"}${mark.count > 1 ? `，合并 ${mark.count} 轮` : ""}`}
                        aria-disabled={band.pointIndex == null}
                        aria-pressed={selected}
                        onClick={() => {
                          if (band.pointIndex != null) replay.seekPoint(band.pointIndex);
                        }}
                        onKeyDown={(event) => {
                          if ((event.key === "Enter" || event.key === " ") && band.pointIndex != null) {
                            event.preventDefault();
                            replay.seekPoint(band.pointIndex);
                          }
                        }}
                        className="trace-resource-event"
                      >
                        <title>{`Turn ${band.number} · ${band.turn.title || "未命名轮次"} · ${statusLabels[band.turn.status] ?? band.turn.status}${band.turn.endedAt == null ? " · 结束时间未记录，范围截至最后已记录事件" : ""}${mark.count > 1 ? ` · 合并 ${mark.count} 轮，定位第一轮；可用上一轮、下一轮逐轮查看` : ""}`}</title>
                        <rect
                          x={x(mark.start)}
                          y="8"
                          width={width}
                          height="28"
                          rx="4"
                          fill={selected ? "var(--accent)" : band.number % 2 ? "var(--muted)" : "var(--secondary)"}
                          stroke={selected ? "var(--primary)" : "var(--border)"}
                          strokeWidth={selected ? 2 : 1}
                        />
                        {width >= captionWidth && (
                          <text
                            x={x(mark.start) + 8}
                            y="26"
                            fill="var(--foreground)"
                            fontSize="12"
                            pointerEvents="none"
                          >
                            {caption}
                            {width > captionWidth + 80 && mark.count === 1
                              ? ` · ${band.turn.title.slice(0, Math.max(0, Math.floor((width - captionWidth - 14) / 13)))}`
                              : ""}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
                <svg
                  role="group"
                  aria-label="会话事件泳道"
                  viewBox={`0 0 ${chartWidth} ${baseY + 30}`}
                  className="w-full min-w-[760px]"
                >
                  {turnMarks.map((mark) => (
                    <g key={mark.band.turn.id} aria-hidden="true" pointerEvents="none">
                      <rect
                        x={x(mark.start)}
                        y="12"
                        width={Math.max(2, x(mark.end) - x(mark.start))}
                        height={baseY - 2}
                        fill="var(--primary)"
                        opacity={currentTurn?.turn.id === mark.band.turn.id ? 0.07 : mark.band.number % 2 ? 0.025 : 0}
                      />
                      <line
                        x1={x(mark.start)}
                        x2={x(mark.start)}
                        y1="12"
                        y2={baseY + 10}
                        stroke="var(--border)"
                        strokeDasharray="3 4"
                      />
                    </g>
                  ))}
                  {shownLanes.map(([key, label], i) => (
                    <g key={key}>
                      <text x="6" y={35 + i * 26} fill="var(--muted-foreground)" fontSize="16">
                        {label}
                      </text>
                      <line x1="110" x2={chartWidth - 20} y1={31 + i * 26} y2={31 + i * 26} stroke="var(--border)" />
                      {replayLaneMarks(
                        chartEntries.filter((e) => laneOf(e) === key),
                        axis,
                        start,
                        end,
                        stepIndex,
                      ).map((mark) => {
                        const e = mark.entry,
                          a = mark.start,
                          b = mark.end;
                        const selected = current?.moment.id === e.id && (e.kind !== "failure" || current.result);
                        return (
                          <g
                            key={e.id}
                            role="button"
                            tabIndex={0}
                            aria-label={`定位${label} L${e.line} ${e.label}${mark.count > 1 ? `，合并 ${mark.count} 项` : ""}`}
                            onClick={() => eventSeek(e)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                eventSeek(e);
                              }
                            }}
                            className="trace-resource-event"
                          >
                            <title>
                              {e.label} · L{e.line} · {dateTime(e.start)}
                              {mark.count > 1 ? ` · 合并 ${mark.count} 项，定位第一项` : ""}
                            </title>
                            <rect
                              x={x(a)}
                              y={24 + i * 26}
                              width={Math.max(4, x(b) - x(a))}
                              height="14"
                              rx="3"
                              fill={colorOf(key)}
                              opacity={cursor != null && a > value ? 0.22 : 1}
                              stroke={selected ? "var(--foreground)" : "none"}
                              strokeWidth="2"
                            />
                          </g>
                        );
                      })}
                    </g>
                  ))}
                  {axis === "time" && hasTokens && (
                    <g>
                      <text x="6" y={chartHeight + 5} fill="var(--muted-foreground)" fontSize="12">
                        Token / 桶
                      </text>
                      {buckets.map((b, i) => (
                        <rect
                          key={i}
                          x={x(b.start)}
                          y={chartHeight + 20 - ((b.tokens.input + b.tokens.output) / maxTokens) * 28}
                          width={Math.max(1, (chartWidth - 130) / buckets.length - 1)}
                          height={((b.tokens.input + b.tokens.output) / maxTokens) * 28}
                          fill="var(--chart-5)"
                          opacity="0.65"
                        />
                      ))}
                      <text x="6" y={chartHeight + 40} fill="var(--muted-foreground)" fontSize="12">
                        上下文
                      </text>
                      <path
                        d={buckets
                          .map((b, i) =>
                            b.contextMax == null
                              ? ""
                              : `${i > 0 && buckets[i - 1].contextMax != null ? "L" : "M"}${x(b.start)},${chartHeight + 55 - (b.contextMax / maxContext) * 25}`,
                          )
                          .join(" ")}
                        fill="none"
                        stroke="var(--chart-4)"
                        strokeWidth="2"
                      />
                      {buckets
                        .filter((b) => b.contextMax != null)
                        .map((b, i) => (
                          <circle
                            key={i}
                            cx={x(b.start)}
                            cy={chartHeight + 55 - (b.contextMax! / maxContext) * 25}
                            r="2"
                            fill="var(--chart-4)"
                          />
                        ))}
                    </g>
                  )}
                  {cursor != null && (
                    <line x1={x(value)} x2={x(value)} y1="12" y2={baseY + 10} stroke="var(--primary)" strokeWidth="2" />
                  )}
                </svg>
              </div>
              <input
                className="w-full accent-[var(--primary)]"
                type="range"
                aria-label="资源重放位置"
                min={start}
                max={Math.max(start + 1, end)}
                step={1}
                value={axis === "step" ? Math.floor(value) : value}
                disabled={end <= start}
                onChange={(e) => replay.seek(Number(e.target.value))}
              />
              <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  {cursor == null
                    ? "完整会话快照"
                    : axis === "time"
                      ? `${dateTime(value)} · +${duration(value - start)}`
                      : `步骤 ${Math.floor(value) + 1} / ${points.length}`}
                </span>
                <span>{axis === "time" ? `${dateTime(start)} — ${dateTime(end)}` : "源行顺序，包含调用结果"}</span>
              </div>
              {cursor != null && current && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 break-all">
                    {current.label} · L{current.line}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => onEvidence(current.line)}>
                    查看当前事件证据
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
