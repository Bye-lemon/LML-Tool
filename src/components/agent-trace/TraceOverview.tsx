import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { GitBranch, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataGridScrollRegion } from "@/components/ui/data-grid";
import { StaggerList } from "@/components/layout/motion";
import { TracePanel } from "./TraceCommon";
import { count, duration, dateTime, statusLabels, tokenParts, percent } from "@/lib/agent-trace/metrics";
import type { TraceAnalysis, TraceSession } from "@/lib/generated/ipc-types";

export function TraceOverview({
  analysis,
  sessions,
  onTurn,
  onSession,
  onEvidence,
}: {
  analysis: TraceAnalysis;
  sessions: TraceSession[];
  onTurn: (id: string) => void;
  onSession: (id: string) => void;
  onEvidence: (line: number) => void;
}) {
  const { summary: s, session, turns } = analysis;
  const parts = tokenParts(s.tokens);
  const total = s.tokens.input + s.tokens.output;
  const parent = session.parentId
    ? sessions.find((v) => v.application === session.application && v.nativeId === session.parentId)
    : undefined;
  const children = sessions.filter(
    (v) => v.application === session.application && v.parentId && v.parentId === session.nativeId,
  );
  return (
    <div className="space-y-4">
      <div className="responsive-panels">
        <TracePanel
          title="工具调用分布"
          help="按已配对或独立识别的工具调用计数。内嵌脚本中没有单独日志的调用不会被虚构为额外步骤。"
        >
          {s.toolGroups.length ? (
            <div className="h-56" role="img" aria-label="调用次数最多的 10 个工具">
              <CartesianChart
                data={s.toolGroups.slice(0, 10)}
                x={{
                  key: "name",
                  numeric: false,
                  format: (v) => (String(v).length > 17 ? `${String(v).slice(0, 16)}…` : String(v)),
                }}
                y={{
                  numeric: true,
                  integer: true,
                }}
                series={[
                  {
                    key: "count",
                    label: "调用次数",
                    kind: "bar",
                    color: "var(--chart-1)",
                    fill: "var(--chart-1)",
                  },
                ]}
                references={[]}
                horizontal={true}
              />
            </div>
          ) : (
            <p className="text-muted-foreground py-12 text-center text-sm">当前范围没有工具调用。</p>
          )}
          <details className="mt-2 text-xs">
            <summary className="text-muted-foreground cursor-pointer">全部工具统计（{s.toolGroups.length} 类）</summary>
            <DataGridScrollRegion
              label="全部工具统计，可横向和纵向滚动"
              className="mt-2 max-h-60 rounded-md border"
              focusable={s.toolGroups.length > 0}
            >
              <DataGridRecords
                aria-label="Agent 工具调用统计"
                className="w-full text-left"
                unwrapped
                records={s.toolGroups.map((g, __gridIndex) => {
                  return {
                    id: String(g.name),
                    cells: [
                      <th scope="row" className="py-2 text-left font-normal break-all">
                        {g.name}
                      </th>,
                      <td>{count(g.count)}</td>,
                      <td>{g.failed}</td>,
                      <td>{duration(g.durationMs)}</td>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => <tr className="border-t">{__gridCells}</tr>,
                  };
                })}
                header={
                  <>
                    <thead>
                      <tr>
                        <th scope="col" className="py-2">
                          工具
                        </th>
                        <th scope="col">调用</th>
                        <th scope="col">失败</th>
                        <th scope="col">累计耗时</th>
                      </tr>
                    </thead>
                  </>
                }
              />
            </DataGridScrollRegion>
          </details>
        </TracePanel>
        <TracePanel title="Token 构成" help="输入总量包含缓存读取和缓存写入；输出总量包含推理输出。组成项不重复相加。">
          <div className="font-mono text-3xl font-semibold tabular-nums">
            {s.usagePoints ? count(total) : "未知"}
            <span className="text-muted-foreground ml-2 text-xs font-normal">tokens</span>
          </div>
          <div className="bg-muted my-5 flex h-5 overflow-hidden rounded-md" aria-label="Token 分类占比">
            {parts
              .filter((p) => p.value > 0)
              .map((p) => (
                <div
                  key={p.name}
                  title={`${p.name} ${count(p.value)}`}
                  style={{ width: `${total ? (p.value / total) * 100 : 0}%`, background: p.color }}
                />
              ))}
          </div>
          <div className="space-y-3">
            {parts.map((p) => (
              <div key={p.name} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2">
                  <span className="size-2.5 rounded-sm" style={{ background: p.color }} />
                  {p.name}
                </span>
                <span className="font-mono text-xs tabular-nums">
                  {count(p.value)}{" "}
                  <span className="text-muted-foreground ml-3">{percent(total > 0 ? p.value / total : null)}</span>
                </span>
              </div>
            ))}
          </div>
        </TracePanel>
      </div>
      <TracePanel
        title="执行轮次"
        help="每个 Turn 表示一段执行范围。执行结束与测试通过、任务验收是不同事实；这里仅展示日志中的执行状态。"
      >
        <StaggerList className="responsive-cards" staggerMs={12}>
          {turns.map((t, i) => (
            <div key={t.id} className="bg-muted/15 flex min-w-0 items-start gap-3 rounded-lg border p-3">
              <span className="text-muted-foreground pt-1 font-mono text-xs">{String(i + 1).padStart(2, "0")}</span>
              <div className="min-w-0 flex-1">
                <Button
                  variant="ghost"
                  className="h-auto max-w-full justify-start p-0 text-left text-sm font-medium whitespace-normal"
                  onClick={() => onTurn(t.id)}
                >
                  {t.title}
                </Button>
                <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant={t.status === "failed" ? "destructive" : "secondary"}>
                    {statusLabels[t.status] ?? t.status}
                  </Badge>
                  <span>{t.model || "模型未知"}</span>
                  <span>{t.effort}</span>
                  <span>{duration(t.startedAt != null && t.endedAt != null ? t.endedAt - t.startedAt : null)}</span>
                  <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => onEvidence(t.line)}>
                    L{t.line}
                  </Button>
                </div>
              </div>
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                aria-label={`查看第 ${i + 1} 轮`}
                onClick={() => onTurn(t.id)}
              >
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
          ))}
        </StaggerList>
      </TracePanel>
      <div className="responsive-panels">
        <TracePanel
          title="Agent 关系"
          help="依据日志中的父会话 ID 建立关系。子 Agent 的用量单独统计，当前摘要不会隐式叠加子会话。"
        >
          <div className="space-y-2 text-sm">
            {parent && (
              <Button
                variant="outline"
                className="h-auto w-full justify-start py-2 text-left whitespace-normal"
                onClick={() => onSession(parent.id)}
              >
                <GitBranch className="size-4 shrink-0" />
                父会话 · {parent.title}
              </Button>
            )}
            {session.parentId && !parent && (
              <p className="text-muted-foreground text-xs">父会话未在当前来源中发现：{session.parentId}</p>
            )}
            <div className="bg-muted/30 rounded-lg border px-3 py-2">
              <span className="text-muted-foreground text-xs">当前会话</span>
              <p className="mt-1 break-words">{session.agentName || session.title}</p>
            </div>
            {children.map((child) => (
              <Button
                key={child.id}
                variant="outline"
                className="ml-4 h-auto w-[calc(100%-1rem)] justify-start py-2 text-left whitespace-normal"
                onClick={() => onSession(child.id)}
              >
                <GitBranch className="size-4 shrink-0" />
                {child.agentName || child.title}
              </Button>
            ))}
            {!children.length && <p className="text-muted-foreground text-xs">当前来源中未发现子会话。</p>}
          </div>
        </TracePanel>
        <TracePanel title="会话信息">
          <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
            <dt className="text-muted-foreground">开始时间</dt>
            <dd>{dateTime(session.startedAt)}</dd>
            <dt className="text-muted-foreground">项目</dt>
            <dd className="break-all">{session.project || "未记录"}</dd>
            <dt className="text-muted-foreground">来源</dt>
            <dd className="break-all">{session.originalPath ?? session.path}</dd>
            <dt className="text-muted-foreground">客户端</dt>
            <dd>{session.cliVersion || "版本未知"}</dd>
            <dt className="text-muted-foreground">会话 ID</dt>
            <dd className="font-mono break-all">{session.nativeId || "未记录"}</dd>
            <dt className="text-muted-foreground">文件大小</dt>
            <dd>{(analysis.diagnostics.sourceBytes / 1024 / 1024).toFixed(2)} MiB</dd>
          </dl>
        </TracePanel>
      </div>
    </div>
  );
}
