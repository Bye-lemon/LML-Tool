import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { NativeSelect } from "@/components/ui/native-select";
import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Crosshair } from "lucide-react";
import type { TraceAnalysis, TraceDurationGroup, TraceFinding, TraceSpan } from "@/lib/generated/ipc-types";
import { traceApi } from "@/lib/agent-trace/api";
import { count, duration, percent } from "@/lib/agent-trace/metrics";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataGridScrollRegion } from "@/components/ui/data-grid";
import { TraceMetric, TracePanel, TracePager } from "./TraceCommon";
import type { TraceFocus } from "@/lib/agent-trace/timeline";

export const findingLabels: Record<string, string> = {
  retry: "同参数重试链",
  adaptive: "策略调整候选",
  loop: "重复序列",
  outlier: "耗时离群点",
  large_output: "大输出",
  context: "上下文来源",
};
export const sourceLabels: Record<string, string> = {
  instructions: "指令文本",
  skills: "Skill 声明",
  environment: "环境上下文",
  user: "用户消息",
  assistant: "助手回复",
  reasoning: "推理摘要",
  tool_input: "工具输入",
  tool_output: "工具输出",
};
const confidenceLabels: Record<string, string> = {
  exact: "日志结构证据",
  heuristic: "启发式关联",
  statistical: "统计信号",
  estimate: "文本估算",
};

export function TraceInsightsPanel({
  analysis,
  turnId,
  onEvidence,
  onLocate,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  onEvidence: (line: number) => void;
  onLocate: (focus: TraceFocus) => void;
}) {
  const [kind, setKind] = useState("");
  const [offset, setOffset] = useState(0);
  const [groupOffset, setGroupOffset] = useState(0);
  const request = { sessionId: analysis.session.id, turnId, kind: kind || null, query: null, offset, limit: 30 };
  const query = useQuery({
    queryKey: ["agent-trace", "insights", request, analysis.revision],
    queryFn: () => traceApi.insights(request),
    retry: false,
  });
  const data = query.data;
  const locate = useCallback(
    (start: number | null, end: number | null, line: number) => {
      if (start != null) onLocate({ start, end: end ?? start, line, nonce: Date.now() });
      else onEvidence(line);
    },
    [onLocate, onEvidence],
  );
  return (
    <div className="space-y-4">
      {query.error && (
        <p role="alert" className="text-destructive rounded-lg border p-3 text-sm">
          {String(query.error)}{" "}
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>
            重试
          </Button>
        </p>
      )}
      {query.isFetching && (
        <p role="status" className="text-muted-foreground text-xs">
          计算当前分析范围的诊断与分布…
        </p>
      )}
      <div className="responsive-metrics">
        <TraceMetric
          label="策略调整后恢复候选"
          value={data ? count(data.adaptiveRecoveries) : "—"}
          help="相同工具与可识别目标，5 分钟内更改参数并成功；最多回看 8 次调用。不是因果判断。"
        />
        <TraceMetric
          label="重复序列"
          value={data ? count(data.loops) : "—"}
          help="同一 Turn 中长度 1–3 的完整参数序列至少连续重复 3 次。正常轮询也可能符合条件。"
        />
        <TraceMetric
          label="耗时离群调用"
          value={data ? count(data.outliers) : "—"}
          help="每个工具分别计算分布。至少 4 个有效耗时样本，阈值 Q3 + 1.5×IQR；IQR 为零时使用 max(3×Q3, 1000 ms)。"
        />
        <TraceMetric
          label="大输出调用"
          value={data ? count(data.largeOutputs) : "—"}
          help="完整输出至少 10,000 个字符；它不是 Token 数。"
        />
      </div>
      <TracePanel
        title="诊断链与定位"
        help="诊断依据保留在原始行。策略调整仅代表可能的恢复关系，重复或循环不直接认定为浪费。时间轴定位保留当前 Turn。"
        actions={
          <NativeSelect
            aria-label="诊断链类型"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setOffset(0);
            }}
            className="h-8 rounded border px-2 text-xs"
          >
            <option value="">全部诊断</option>
            {Object.entries(findingLabels).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </NativeSelect>
        }
      >
        <div className="space-y-3">
          {data?.findings.map((f) => (
            <Finding
              key={f.id}
              finding={f}
              onEvidence={onEvidence}
              onLocate={() => locate(f.start, f.end, f.lines[0] ?? 1)}
            />
          ))}
          {data?.total === 0 && (
            <p className="text-muted-foreground py-8 text-center text-sm">当前范围未发现该类诊断信号。</p>
          )}
        </div>
        <TracePager offset={offset} total={data?.total ?? 0} size={30} onChange={setOffset} busy={query.isFetching} />
      </TracePanel>
      <TracePanel
        title="工具耗时分布与结果矩阵"
        help="分位数和结果计数覆盖整个选定范围。每类工具最多显示 128 个按耗时分位抽取的真实调用点，端点保留；这是确定性抽样，不是每个调用都画一个点。缺失起止时间不计入耗时分布。"
      >
        <div className="space-y-4">
          {data?.durations.slice(groupOffset, groupOffset + 10).map((group) => (
            <DurationPlot key={group.name} group={group} onSelect={(span) => locate(span.start, span.end, span.line)} />
          ))}
        </div>
        <DataGridScrollRegion
          label="工具耗时分布与结果矩阵，可横向滚动"
          axis="horizontal"
          focusable={Boolean(data?.durations.slice(groupOffset, groupOffset + 10).length)}
          className="mt-4 rounded-md border"
        >
          <DataGridRecords
            aria-label="工具耗时分布与结果矩阵"
            className="w-full min-w-[660px] text-xs"
            unwrapped
            records={data?.durations.slice(groupOffset, groupOffset + 10).map((g, __gridIndex) => {
              return {
                id: String(g.name),
                cells: [
                  <th scope="row" className="max-w-48 truncate p-2 text-left font-normal" title={g.name}>
                    {g.name}
                  </th>,
                  ...[
                    g.calls,
                    g.success,
                    g.failed,
                    g.unknown,
                    g.pending,
                    `${g.measured}/${g.calls}`,
                    duration(g.p50),
                    duration(g.p95),
                    duration(g.p99),
                  ].map((v, i) => (
                    <td key={i} className="p-2 font-mono">
                      {v}
                    </td>
                  )),
                ],
                renderRow: (__gridCells: DataGridRowContent) => <tr className="border-b">{__gridCells}</tr>,
              };
            })}
            header={
              <>
                <thead>
                  <tr className="text-muted-foreground border-b text-left">
                    {["工具", "调用", "成功", "失败", "未知", "待结果", "有效耗时", "P50", "P95", "P99"].map((s) => (
                      <th key={s} scope="col" className="p-2 font-medium">
                        {s}
                      </th>
                    ))}
                  </tr>
                </thead>
              </>
            }
          />
        </DataGridScrollRegion>
        <TracePager offset={groupOffset} total={data?.durations.length ?? 0} size={10} onChange={setGroupOffset} />
      </TracePanel>
      <TracePanel
        title="上下文文本来源"
        help="仅统计日志中可读取且去重的文本。估算 Token = UTF-8 字节 / 4 向上取整，不使用模型 tokenizer。不会把这组估算加到实际 API Token 或费用中。"
      >
        <p className="text-warning mb-4 text-xs leading-relaxed">
          这是日志文本来源分布，不是当前请求 Prompt
          的精确组成。文本可能未进入后续请求，也可能被多次复用；加密推理和未记录内容无法归因。
          {turnId && "当前 Turn 只统计本轮新出现的文本，不重复计入会话级指令。"}
        </p>
        <div className="space-y-4">
          {data?.contextSources.map((s, i) => {
            const total = data.contextSources.reduce((n, s) => n + s.bytes, 0);
            return (
              <div key={s.category}>
                <div className="mb-1 flex flex-wrap justify-between gap-2 text-xs">
                  <span>{sourceLabels[s.category] ?? s.category}</span>
                  <span className="font-mono">
                    ≈ {count(s.estimatedTokens)} Token · {percent(total ? s.bytes / total : null)}
                  </span>
                </div>
                <div className="bg-muted h-2 overflow-hidden rounded">
                  <div
                    className="h-full rounded"
                    style={{
                      width: `${total ? (s.bytes / total) * 100 : 0}%`,
                      background: `var(--chart-${(i % 5) + 1})`,
                    }}
                  />
                </div>
                <details className="text-muted-foreground mt-2 text-xs">
                  <summary className="cursor-pointer">
                    {count(s.records)} 条记录 · {count(s.bytes)} 字节 · 查看体积最大的前 {s.lines.length} 条来源
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {s.lines.map((line) => (
                      <Button
                        key={line}
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => onEvidence(line)}
                      >
                        L{line}
                      </Button>
                    ))}
                  </div>
                </details>
              </div>
            );
          })}
          {data?.contextSources.length === 0 && (
            <p className="text-muted-foreground text-sm">当前范围没有可归类的文本来源。</p>
          )}
        </div>
        {data && data.unclassifiedRecords > 0 && (
          <p className="text-warning mt-4 text-xs">
            还有 {count(data.unclassifiedRecords)} 条未知、损坏或超大记录，未纳入文本来源估算。
          </p>
        )}
      </TracePanel>
    </div>
  );
}

function Finding({
  finding: f,
  onEvidence,
  onLocate,
}: {
  finding: TraceFinding;
  onEvidence: (line: number) => void;
  onLocate: () => void;
}) {
  return (
    <article className="bg-muted/15 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{f.title}</h3>
          <Badge variant="outline">{confidenceLabels[f.confidence] ?? f.confidence}</Badge>
        </div>
        <Button size="sm" variant="outline" onClick={onLocate}>
          <Crosshair className="size-3.5" />
          {f.start == null ? "查看来源" : "定位时间轴"}
        </Button>
      </div>
      <p className="text-muted-foreground mt-2 text-xs leading-relaxed">{f.detail}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1" aria-label={`${f.title}证据链`}>
        {f.lines.slice(0, 12).map((line, i) => (
          <span key={`${line}:${i}`} className="inline-flex items-center gap-1">
            <Button
              size="sm"
              variant="secondary"
              className="h-8 font-mono text-[10px]"
              onClick={() => onEvidence(line)}
            >
              L{line}
            </Button>
            {i < Math.min(f.lines.length, 12) - 1 && <ArrowRight className="text-muted-foreground size-3" />}
          </span>
        ))}
      </div>
      {f.lines.length > 12 && (
        <details className="text-muted-foreground mt-2 text-xs">
          <summary className="cursor-pointer">展开其余证据行（共 {f.lines.length} 条）</summary>
          <div className="mt-2 flex flex-wrap gap-1">
            {f.lines.slice(12).map((line, i) => (
              <Button
                key={`${line}:${i}`}
                variant="outline"
                size="sm"
                className="h-8 text-[10px]"
                onClick={() => onEvidence(line)}
              >
                L{line}
              </Button>
            ))}
          </div>
        </details>
      )}
    </article>
  );
}

function DurationPlot({ group: g, onSelect }: { group: TraceDurationGroup; onSelect: (span: TraceSpan) => void }) {
  const max = Math.max(1, g.max ?? 1);
  const x = (value: number) => 20 + (value / max) * 740;
  return (
    <section>
      <div className="flex flex-wrap justify-between gap-2 text-xs">
        <strong className="max-w-[65%] truncate" title={g.name}>
          {g.name}
        </strong>
        <span className="text-muted-foreground">
          {g.measured} 个有效耗时 · {g.outlierCount} 个离群点
        </span>
      </div>
      <svg viewBox="0 0 800 65" className="mt-1 w-full" role="group" aria-label={`${g.name}耗时分布`}>
        <line x1={20} x2={760} y1={30} y2={30} stroke="var(--border)" />
        {g.p50 != null && <line x1={x(g.p50)} x2={x(g.p50)} y1={6} y2={45} stroke="var(--chart-2)" />}
        {g.p95 != null && (
          <line x1={x(g.p95)} x2={x(g.p95)} y1={6} y2={45} stroke="var(--chart-3)" strokeDasharray="3 3" />
        )}
        {g.points.map((p, i) => (
          <circle
            key={p.id}
            className="fluent-svg-control"
            cx={x(p.durationMs ?? 0)}
            cy={30 + ((i % 7) - 3) * 3}
            r={3.5}
            fill={
              g.outlierThreshold != null && (p.durationMs ?? 0) > g.outlierThreshold
                ? "var(--destructive)"
                : "var(--chart-1)"
            }
            fillOpacity={0.7}
            role="button"
            tabIndex={0}
            aria-label={`${g.name} ${duration(p.durationMs)} L${p.line}`}
            onClick={() => onSelect(p)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(p);
              }
            }}
          >
            <title>
              {duration(p.durationMs)} · {p.status} · L{p.line}
            </title>
          </circle>
        ))}
        <text x={20} y={61} fontSize={10} fill="var(--muted-foreground)">
          0 ms
        </text>
        <text x={400} y={61} textAnchor="middle" fontSize={10} fill="var(--muted-foreground)">
          P50 {duration(g.p50)} · P95 {duration(g.p95)}
        </text>
        <text x={760} y={61} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">
          {duration(g.max)}
        </text>
      </svg>
      {g.measured === 0 && <p className="text-muted-foreground py-2 text-xs">缺少可配对的起止时间。</p>}
    </section>
  );
}
