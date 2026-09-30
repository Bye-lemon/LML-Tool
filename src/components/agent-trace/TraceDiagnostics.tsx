import { NativeSelect } from "@/components/ui/native-select";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { traceApi } from "@/lib/agent-trace/api";
import { count, duration, percent } from "@/lib/agent-trace/metrics";
import type { TraceAnalysis } from "@/lib/generated/ipc-types";
import { TraceMetric, TracePanel, TracePager } from "./TraceCommon";
import { Button } from "@/components/ui/button";
import { TraceInsightsPanel } from "./TraceInsights";
import { TraceReview } from "./TraceReview";
import type { TraceFocus } from "@/lib/agent-trace/timeline";

export function TraceDiagnostics({
  analysis,
  turnId,
  onEvidence,
  onRaw,
  onLocate,
  reviewFocus,
  reviewMode,
  sessionLabels,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  onEvidence: (line: number) => void;
  onRaw: () => void;
  onLocate?: (focus: TraceFocus) => void;
  reviewFocus?: number | null;
  reviewMode?: string;
  sessionLabels?: ReadonlyMap<string, string>;
}) {
  const s = analysis.summary;
  const d = analysis.diagnostics;
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState("failed");
  const request = { sessionId: analysis.session.id, turnId, kind: filter, query: null, offset, limit: 50 };
  const query = useQuery({
    queryKey: ["agent-trace", "diagnostic-tools", request, analysis.revision],
    queryFn: () => traceApi.tools(request),
    retry: false,
  });
  return (
    <div className="space-y-4">
      <TraceReview
        key={`${analysis.session.id}:${turnId}:${reviewFocus}:${reviewMode}`}
        analysis={analysis}
        turnId={turnId}
        initialFocus={reviewFocus}
        initialMode={reviewMode}
        sessionLabels={sessionLabels}
      />
      <TraceInsightsPanel
        analysis={analysis}
        turnId={turnId}
        onEvidence={onEvidence}
        onLocate={
          onLocate ??
          ((focus) => {
            if (focus.line != null) onEvidence(focus.line);
          })
        }
      />
      <div className="responsive-metrics">
        <TraceMetric label="明确失败" value={count(s.failedTools)} detail={`${s.pendingTools} 次尚无结果`} />
        <TraceMetric
          label="同参数重复调用"
          value={count(s.repeatedTools)}
          help="同一 Turn 中工具名与完整参数完全一致。重复读取可能合理，不能直接认定为浪费。"
        />
        <TraceMetric
          label="同参数失败后重试"
          value={count(s.retries)}
          detail={`${s.recoveredRetries} 次观察到成功恢复`}
        />
        <TraceMetric label="上下文压缩" value={count(s.compactions)} detail={`${s.errorEvents} 条错误事件`} />
      </div>
      <TracePanel
        title="调用诊断证据"
        help="失败依据明确退出码或工具状态。普通文本出现 error 不会自动被判为失败。重试仅识别相同参数的再次调用，不推断策略改进或任务质量。"
        actions={
          <NativeSelect
            aria-label="诊断类别"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setOffset(0);
            }}
            className="h-8 rounded border px-2 text-xs"
          >
            <option value="failed">明确失败</option>
            <option value="repeated">重复调用</option>
            <option value="retry">失败后重试</option>
            <option value="running">待结果</option>
          </NativeSelect>
        }
      >
        {query.error && (
          <p role="alert" className="text-destructive text-sm">
            {String(query.error)}
          </p>
        )}
        <div className="space-y-2">
          {query.data?.items.map((t) => (
            <div key={t.id} className="bg-muted/20 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-3 text-sm">
                <strong>{t.name}</strong>
                <Button variant="outline" size="sm" onClick={() => onEvidence(t.resultLine ?? t.callLine)}>
                  证据 L{t.resultLine ?? t.callLine}
                </Button>
              </div>
              <pre className="text-muted-foreground mt-2 line-clamp-3 text-xs break-words whitespace-pre-wrap">
                {t.arguments}
              </pre>
              <p className="text-muted-foreground mt-2 text-xs">
                {t.exitCode != null ? `退出码 ${t.exitCode}` : "退出码未记录"} ·{" "}
                {t.resultLine == null ? "未观察到返回结果" : "已有结果事件"}
                {t.retryOf && ` · 重试自 ${t.retryOf}`}
              </p>
            </div>
          ))}
          {query.data?.total === 0 && (
            <p className="text-muted-foreground py-8 text-center text-sm">当前范围没有该类证据。</p>
          )}
        </div>
        <TracePager
          offset={offset}
          total={query.data?.total ?? 0}
          size={50}
          onChange={setOffset}
          busy={query.isFetching}
        />
      </TracePanel>
      <div className="responsive-panels">
        <TracePanel
          title="时间分解"
          help="活动时间为 Turn 时间段的并集，不计轮次之间的空闲。工具墙钟时间对重叠工具区间取并集；累计工具耗时允许并行重叠。剩余时间不能直接归因给模型推理或网络。"
        >
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <dt className="text-muted-foreground">执行活动时间</dt>
            <dd className="text-right font-mono">{duration(s.activeMs)}</dd>
            <dt className="text-muted-foreground">工具墙钟时间</dt>
            <dd className="text-right font-mono">{duration(s.toolWallMs)}</dd>
            <dt className="text-muted-foreground">工具累计耗时</dt>
            <dd className="text-right font-mono">{duration(s.toolSumMs)}</dd>
            <dt className="text-muted-foreground">非工具观测时间</dt>
            <dd className="text-right font-mono">{duration(Math.max(0, s.activeMs - s.toolWallMs))}</dd>
            <dt className="text-muted-foreground">首条回复记录延迟</dt>
            <dd className="text-right font-mono">{duration(s.firstResponseMs)}</dd>
          </dl>
          <p className="text-muted-foreground mt-4 text-xs">
            首条回复记录延迟仅对单个 Turn 计算，不代表 API 首 Token 延迟。
          </p>
        </TracePanel>
        <TracePanel
          title="数据完整性（全会话）"
          actions={
            <Button size="sm" variant="outline" onClick={onRaw}>
              查看原始事件
            </Button>
          }
        >
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {[
              ["已索引字节", `${count(d.indexedBytes)} / ${count(d.sourceBytes)}`],
              ["字节覆盖率", percent(d.sourceBytes ? d.indexedBytes / d.sourceBytes : null)],
              ["损坏 / 超大行", `${d.malformedLines} / ${d.oversizedLines}`],
              ["未知事件", count(d.unknownEvents)],
              ["重复封装", count(d.duplicateEvents)],
              ["时间戳缺失", count(d.missingTimestamps)],
              ["累计计数重置", count(d.tokenResets)],
              ["未归因用量记录", count(d.unattributedUsage)],
            ].map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right font-mono">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground mt-4 text-xs">
            字节覆盖不等于所有事件语义都已识别。解析器版本 {analysis.parserVersion}。
          </p>
        </TracePanel>
      </div>
    </div>
  );
}
