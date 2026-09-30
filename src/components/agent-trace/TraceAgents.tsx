/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Named bounded graph and relation regions need keyboard scrolling. */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Crosshair, RefreshCw } from "lucide-react";
import { traceApi } from "@/lib/agent-trace/api";
import { activeAgents, familyLayout } from "@/lib/agent-trace/family";
import { compact, count, dateTime, duration } from "@/lib/agent-trace/metrics";
import type { TraceFocus } from "@/lib/agent-trace/timeline";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TraceMetric, TracePanel } from "./TraceCommon";

const edgeNames: Record<string, string> = {
  parent: "父子元数据",
  spawn: "创建调用",
  wait: "等待调用",
  message: "消息调用",
  call: "Agent 调用",
};
export function TraceAgents({
  sessionId,
  revision,
  onSession,
  onEvidence,
  onLocate,
}: {
  sessionId: string;
  revision: string;
  onSession: (id: string) => void;
  onEvidence: (id: string, line: number) => void;
  onLocate: (id: string, focus: TraceFocus) => void;
}) {
  const [selected, setSelected] = useState(sessionId);
  const [cursor, setCursor] = useState<number | null>(null);
  const query = useQuery({
    queryKey: ["agent-trace", "family", sessionId, revision],
    queryFn: () => traceApi.family(sessionId),
    retry: false,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const data = query.data;
  const layout = useMemo(() => (data ? familyLayout(data) : []), [data]);
  const positions = new Map(layout.map((n) => [n.node.session.id, n]));
  const intervals = data?.nodes.flatMap((n) => n.intervals) ?? [];
  const start = intervals.length ? Math.min(...intervals.map((i) => i.start)) : 0;
  const end = intervals.length ? Math.max(start + 1, ...intervals.map((i) => i.end)) : 1;
  const time = Math.max(start, Math.min(end, cursor ?? start));
  const active = data ? activeAgents(data, time) : [];
  const node = data?.nodes.find((n) => n.session.id === selected) ?? data?.nodes[0];
  const edges = data?.edges.filter((e) => e.from === node?.session.id || e.to === node?.session.id) ?? [];
  const width = Math.max(660, ...layout.map((n) => n.x + 250));
  const height = Math.max(160, layout.length * 96 + 28);
  const maxTokens = Math.max(1, ...(data?.nodes.map((n) => n.tokens.input + n.tokens.output) ?? []));
  const x = (timestamp: number) => 150 + ((timestamp - start) / Math.max(1, end - start)) * 900;
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-xs">
        关系视图按整个已发现家族读取，时间轴使用日志的绝对时间对齐。父子关系不代表阻塞依赖；只有带明确目标 ID
        的等待调用才显示等待区间。Token 每个会话只计一次。
      </p>
      {query.isFetching && (
        <p role="status" className="text-muted-foreground text-xs">
          正在索引关联会话，可在任务中心取消…
        </p>
      )}
      {query.error && (
        <p role="alert" className="text-destructive rounded-lg border p-3 text-sm">
          {String(query.error)}{" "}
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            重试
          </Button>
        </p>
      )}
      {data?.warnings.length ? (
        <details className="text-warning rounded-lg border p-3 text-xs" open>
          <summary className="cursor-pointer">关系覆盖提示（{data.warnings.length}）</summary>
          <ul className="mt-2 space-y-1">
            {data.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="responsive-metrics">
        <TraceMetric
          label="已读取 / 已发现"
          value={data ? `${data.nodes.filter((n) => n.indexed).length} / ${data.totalSessions}` : "—"}
        />
        <TraceMetric
          label="当前同时活跃"
          value={count(active.length)}
          help="按记录到的 Turn 时间区间重叠计算，不代表 CPU 并行或模型同时生成。"
        />
        <TraceMetric
          label="明确等待调用"
          value={data ? count(data.edges.filter((e) => e.kind === "wait").length) : "—"}
        />
        <TraceMetric
          label="家族记录 Token"
          value={
            data
              ? compact(data.nodes.filter((n) => n.indexed).reduce((n, s) => n + s.tokens.input + s.tokens.output, 0))
              : "—"
          }
          detail={data?.nodes.some((n) => !n.indexed) ? "部分会话不可读取" : "各会话独立累加"}
        />
      </div>
      <TracePanel
        title="Agent 执行关系"
        help="节点圆点面积随记录 Token 增长；父子边来自元数据，其他边来自明确的工具目标 ID。未解析到的目标不推测连接。"
        actions={
          <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
            <RefreshCw className="size-3.5" />
            刷新关系
          </Button>
        }
      >
        <div className="text-muted-foreground mb-2 flex flex-wrap gap-3 text-[10px]">
          <span>灰线：父子关系</span>
          <span>紫线：创建 / 消息</span>
          <span>橙色虚线：等待</span>
          <span>圆点面积：Token</span>
        </div>
        <div
          role="region"
          aria-label="Agent 执行关系图，可键盘滚动"
          tabIndex={0}
          className="focus-windows max-h-[max(20rem,calc(100dvh-26rem))] overflow-auto rounded-lg border"
        >
          <svg width={width} height={height} className="min-w-full" role="group" aria-label="Agent 父子及调用关系图">
            {data?.edges.map((edge, i) => {
              const a = positions.get(edge.from),
                b = positions.get(edge.to);
              if (!a || !b) return null;
              const fromX = a.x + 206,
                toX = b.x;
              const sy = a.y + 34,
                ty = b.y + 34;
              const color =
                edge.kind === "wait"
                  ? "var(--warning)"
                  : edge.kind === "parent"
                    ? "var(--muted-foreground)"
                    : "var(--chart-3)";
              return (
                <g key={`${edge.from}:${edge.to}:${edge.line}:${i}`}>
                  <path
                    d={`M${fromX} ${sy} C${fromX + 32} ${sy},${toX - 32} ${ty},${toX} ${ty}`}
                    fill="none"
                    stroke={color}
                    strokeWidth={edge.kind === "parent" ? 1 : 2}
                    strokeOpacity={selected === edge.from || selected === edge.to ? 0.9 : 0.3}
                    strokeDasharray={edge.kind === "wait" ? "5 4" : undefined}
                  />
                  <path d={`M${toX - 6} ${ty - 3} L${toX} ${ty} L${toX - 6} ${ty + 3}`} fill="none" stroke={color} />
                </g>
              );
            })}
            {layout.map(({ node: n, x, y, index }) => (
              <g
                key={n.session.id}
                role="button"
                tabIndex={0}
                className="fluent-svg-control"
                aria-label={`选择 Agent ${n.session.agentName || n.session.title}`}
                aria-pressed={selected === n.session.id}
                onClick={() => setSelected(n.session.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelected(n.session.id);
                  }
                }}
              >
                <rect
                  x={x}
                  y={y}
                  width={206}
                  height={70}
                  rx={8}
                  fill="var(--card)"
                  stroke={selected === n.session.id ? "var(--primary)" : "var(--border)"}
                  strokeWidth={selected === n.session.id ? 2 : 1}
                />
                <circle
                  cx={x + 20}
                  cy={y + 25}
                  r={Math.max(4, Math.sqrt((n.tokens.input + n.tokens.output) / maxTokens) * 12)}
                  fill={n.indexed ? "var(--chart-3)" : "var(--destructive)"}
                />
                <text x={x + 40} y={y + 22} fontSize={11} fill="var(--foreground)">
                  Agent {index + 1}
                  {n.session.id === sessionId ? " · 当前" : ""}
                </text>
                <text x={x + 40} y={y + 39} fontSize={10} fill="var(--muted-foreground)">
                  {(n.session.agentName || n.session.title).slice(0, 19)}
                </text>
                <text x={x + 12} y={y + 58} fontSize={10} fill="var(--muted-foreground)">
                  {n.indexed
                    ? `${compact(n.tokens.input + n.tokens.output)} tokens · ${n.toolCount} 次工具调用`
                    : "无法读取"}
                </text>
                <title>{n.session.title}</title>
              </g>
            ))}
          </svg>
        </div>
      </TracePanel>
      <TracePanel
        title="跨 Agent 时间对齐"
        help="实色条表示已记录的 Turn 区间；虚线表示未记录结束的区间，止于最后已观察事件。等待条只表示等待工具执行区间，不推断其在区间内一直阻塞。"
      >
        <div
          role="region"
          aria-label="跨 Agent 时间对齐，可键盘滚动"
          tabIndex={0}
          className="focus-windows max-h-[max(20rem,calc(100dvh-26rem))] overflow-auto rounded-lg border"
        >
          <svg
            viewBox={`0 0 1100 ${75 + (data?.nodes.length ?? 0) * 52}`}
            className="block w-full min-w-[700px]"
            role="group"
            aria-label="多 Agent 共同时间轴"
          >
            {Array.from({ length: 6 }, (_, i) => {
              const t = start + ((end - start) * i) / 5;
              return (
                <g key={i}>
                  <text
                    x={x(t)}
                    y={18}
                    textAnchor={i === 5 ? "end" : "start"}
                    fontSize={10}
                    fill="var(--muted-foreground)"
                  >
                    {duration(t - start)}
                  </text>
                  <line
                    x1={x(t)}
                    x2={x(t)}
                    y1={24}
                    y2={60 + (data?.nodes.length ?? 0) * 52}
                    stroke="var(--border)"
                    strokeDasharray="3 4"
                  />
                </g>
              );
            })}
            {data?.nodes.map((n, i) => (
              <g key={n.session.id}>
                <text
                  x={8}
                  y={50 + i * 52}
                  fontSize={11}
                  fill={n.session.id === selected ? "var(--primary)" : "var(--foreground)"}
                >
                  Agent {i + 1}
                  {active.some((a) => a.session.id === n.session.id) ? " · 活跃" : ""}
                </text>
                {n.intervals.map((interval, j) => (
                  <rect
                    key={`${interval.turnId}:${j}`}
                    className="fluent-svg-control"
                    x={x(interval.start)}
                    y={34 + i * 52}
                    width={Math.max(3, x(interval.end) - x(interval.start))}
                    height={19}
                    rx={3}
                    fill={`var(--chart-${(i % 5) + 1})`}
                    fillOpacity={interval.completed ? 0.65 : 0.25}
                    stroke={interval.completed ? "none" : `var(--chart-${(i % 5) + 1})`}
                    strokeDasharray={interval.completed ? undefined : "3 2"}
                    role="button"
                    tabIndex={0}
                    aria-label={`Agent ${i + 1} Turn ${interval.turnId}`}
                    onClick={() => {
                      setSelected(n.session.id);
                      setCursor(interval.start);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        setSelected(n.session.id);
                        setCursor(interval.start);
                      }
                    }}
                  >
                    <title>
                      {interval.turnId} · {duration(interval.end - interval.start)}
                    </title>
                  </rect>
                ))}
                {data.edges
                  .filter((e) => e.from === n.session.id && e.kind === "wait" && e.start != null)
                  .map((e, j) => (
                    <rect
                      key={`wait:${j}`}
                      x={x(e.start!)}
                      y={58 + i * 52}
                      width={Math.max(3, x(e.end ?? e.start!) - x(e.start!))}
                      height={7}
                      fill="var(--warning)"
                      fillOpacity={0.3}
                      stroke="var(--warning)"
                      strokeDasharray="3 2"
                    >
                      <title>
                        等待 → {data.nodes.findIndex((n) => n.session.id === e.to) + 1} · L{e.line}
                      </title>
                    </rect>
                  ))}
              </g>
            ))}
            <line
              x1={x(time)}
              x2={x(time)}
              y1={24}
              y2={60 + (data?.nodes.length ?? 0) * 52}
              stroke="var(--foreground)"
            />
          </svg>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label htmlFor="agent-time-cursor" className="text-xs">
            家族游标
          </label>
          <input
            id="agent-time-cursor"
            type="range"
            className="min-w-32 flex-1"
            min={start}
            max={end}
            step={Math.max(1, Math.floor((end - start) / 2000))}
            value={time}
            onChange={(e) => setCursor(Number(e.target.value))}
          />
          <output className="font-mono text-xs">{dateTime(time)}</output>
        </div>
      </TracePanel>
      {node && (
        <TracePanel
          title={`Agent ${data!.nodes.indexOf(node) + 1} · ${node.session.agentName || node.session.title}`}
          actions={
            <Button size="sm" variant="outline" onClick={() => onSession(node.session.id)}>
              打开会话
            </Button>
          }
        >
          {node.error && (
            <p role="alert" className="text-destructive mb-3 text-xs">
              {node.error}
            </p>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="outline">{node.session.model || "模型未记录"}</Badge>
            <Button
              size="sm"
              variant="outline"
              disabled={!node.intervals.length}
              onClick={() => {
                const i = node.intervals[0];
                onLocate(node.session.id, { start: i.start, end: i.end, line: null, nonce: Date.now() });
              }}
            >
              <Crosshair className="size-3.5" />
              定位该 Agent 的执行轨迹
            </Button>
          </div>
          {edges.length > 0 ? (
            <div
              role="region"
              aria-label="该 Agent 的调用与等待关联，可键盘滚动"
              tabIndex={0}
              className="focus-windows max-h-64 overflow-auto rounded-md border p-2"
            >
              <ul className="space-y-2">
                {edges.map((e, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 rounded border p-2 text-xs">
                    <span>
                      Agent {data!.nodes.findIndex((n) => n.session.id === e.from) + 1} → Agent{" "}
                      {data!.nodes.findIndex((n) => n.session.id === e.to) + 1}
                    </span>
                    <Badge variant="secondary">{edgeNames[e.kind] ?? e.kind}</Badge>
                    {e.start != null && <span className="text-muted-foreground">{dateTime(e.start)}</span>}
                    {e.line != null && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto h-8 text-xs"
                        onClick={() => onEvidence(e.from, e.line!)}
                      >
                        证据 L{e.line}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">没有可确认的关联边。</p>
          )}
        </TracePanel>
      )}
    </div>
  );
}
