import { CodePreview } from "@/components/ui/code-highlight";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
} from "@/components/ui/dialog";
import type {
  TraceAnalysis,
  TraceReviewEvidence,
  TraceReviewFinding,
  TraceReviewPacket,
  TraceReviewReport,
} from "@/lib/generated/ipc-types";
import { traceApi } from "@/lib/agent-trace/api";
import { exportReviewReport, parseEvidenceId, reviewConfidence, reviewModes } from "@/lib/agent-trace/review";
import { TracePanel } from "./TraceCommon";
import { TraceEvidenceDialog } from "./TraceEvidenceDialog";
import { duration } from "@/lib/agent-trace/metrics";

export function TraceReviewSummary({
  analysis,
  turnId,
  onOpen,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  onOpen: () => void;
}) {
  const history = useQuery({
    queryKey: ["agent-trace", "reviews", analysis.session.id, analysis.revision],
    queryFn: () => traceApi.reviews(analysis.session.id),
    retry: false,
  });
  const report = history.data?.find((r) => r.request.turnId === turnId);
  return (
    <TracePanel
      title="任务与执行复盘"
      actions={
        <Button size="sm" variant="outline" onClick={onOpen}>
          检查任务完成证据
        </Button>
      }
    >
      {history.error ? (
        <p role="alert" className="text-destructive text-xs">
          {String(history.error)}
        </p>
      ) : report ? (
        <>
          <p className="text-sm">{report.summary}</p>
          <p className="text-muted-foreground mt-2 text-xs">
            {reviewModes[report.request.mode]} · {report.model} · {new Date(report.createdAt).toLocaleString()}
            {report.stale ||
            report.snapshots.some((s) => s.sessionId === analysis.session.id && s.revision !== analysis.revision)
              ? " · 旧快照"
              : ""}
          </p>
        </>
      ) : (
        <p className="text-muted-foreground text-xs">当前范围尚无保存的 LLM 复盘。</p>
      )}
    </TracePanel>
  );
}

export function TraceReview({
  analysis,
  turnId,
  initialFocus = null,
  initialMode = "completion",
  sessionLabels,
}: {
  analysis: TraceAnalysis;
  turnId: string | null;
  initialFocus?: number | null;
  initialMode?: string;
  sessionLabels?: ReadonlyMap<string, string>;
}) {
  const [mode, setMode] = useState(initialMode);
  const [family, setFamily] = useState(initialMode === "collaboration");
  const [focus, setFocus] = useState(initialFocus);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(20);
  const [packet, setPacket] = useState<TraceReviewPacket | null>(null);
  const [selectedReport, setSelectedReport] = useState<TraceReviewReport | null>(null);
  const [busy, setBusy] = useState<"prepare" | "run" | null>(null);
  const [error, setError] = useState("");
  const [source, setSource] = useState<{ sessionId: string; line: number } | null>(null);
  const [snapshot, setSnapshot] = useState<TraceReviewEvidence | null>(null);
  const [includeEvidence, setIncludeEvidence] = useState(false);
  const active = useRef<string | null>(null);
  const mounted = useRef(true);
  const client = useQueryClient();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (active.current) void traceApi.cancelReview(active.current);
    };
  }, []);
  const request = { sessionId: analysis.session.id, turnId, mode, focusLine: focus, includeFamily: family };
  const rules = useQuery({
    queryKey: ["agent-trace", "review-rules", analysis.session.id, turnId, analysis.revision],
    queryFn: () => traceApi.reviewRules(request),
    retry: false,
  });
  const history = useQuery({
    queryKey: ["agent-trace", "reviews", analysis.session.id, analysis.revision],
    queryFn: () => traceApi.reviews(analysis.session.id),
    retry: false,
  });
  const report = selectedReport
    ? (history.data?.find((r) => r.id === selectedReport.id) ?? selectedReport)
    : (history.data?.find((r) => r.request.turnId === turnId) ?? null);
  const stale =
    report &&
    (report.stale ||
      report.snapshots.some((s) => s.sessionId === analysis.session.id && s.revision !== analysis.revision));
  const findings = (rules.data?.findings ?? []).filter((f) => !filter || f.category === filter);
  function resetPacket() {
    setPacket(null);
    setError("");
  }
  function openEvidence(id: string, evidence?: TraceReviewEvidence[]) {
    const saved = evidence?.find((e) => e.id === id);
    if (saved) setSnapshot(saved);
    else setSource(parseEvidenceId(id));
  }
  async function prepare() {
    setBusy("prepare");
    setError("");
    setPacket(null);
    try {
      const result = await traceApi.prepareReview(request);
      if (mounted.current) setPacket(result);
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      if (mounted.current) setBusy(null);
    }
  }
  async function run() {
    if (!packet) return;
    active.current = packet.id;
    setBusy("run");
    setError("");
    try {
      const result = await traceApi.runReview(packet.id);
      if (mounted.current) {
        setSelectedReport(result);
        setPacket(null);
        void client.invalidateQueries({ queryKey: ["agent-trace", "reviews", analysis.session.id] });
      }
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      active.current = null;
      if (mounted.current) setBusy(null);
    }
  }
  function findingCard(f: TraceReviewFinding, index: number, evidence?: TraceReviewEvidence[]) {
    return (
      <article key={`${f.category}-${index}`} className="bg-muted/10 space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">{f.title}</h4>
          <Badge variant="secondary">{reviewConfidence[f.confidence] ?? f.confidence}</Badge>
        </div>
        <p className="text-sm whitespace-pre-wrap">{f.detail}</p>
        {f.recommendation && (
          <p className="text-sm">
            <strong>建议：</strong>
            {f.recommendation}
          </p>
        )}
        {f.verification && (
          <p className="text-sm">
            <strong>验证：</strong>
            {f.verification}
          </p>
        )}
        <div className="flex flex-wrap gap-1">
          {f.evidenceIds.slice(0, 8).map((id) => (
            <Button
              key={id}
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={() => openEvidence(id, evidence)}
            >
              {evidence && parseEvidenceId(id)?.sessionId !== analysis.session.id ? "关联会话 · " : ""}L
              {parseEvidenceId(id)?.line}
            </Button>
          ))}
        </div>
        {f.evidenceIds.length > 8 && (
          <details className="text-xs">
            <summary>其余 {f.evidenceIds.length - 8} 条证据</summary>
            <div className="flex flex-wrap gap-1">
              {f.evidenceIds.slice(8).map((id) => (
                <Button key={id} size="sm" variant="ghost" onClick={() => openEvidence(id, evidence)}>
                  L{parseEvidenceId(id)?.line}
                </Button>
              ))}
            </div>
          </details>
        )}
        {!evidence && (
          <Button
            size="sm"
            variant="outline"
            disabled={!!busy}
            onClick={() => {
              setFocus(parseEvidenceId(f.evidenceIds[0])?.line ?? null);
              setMode(f.category === "context" ? "context" : "root_cause");
              resetPacket();
            }}
          >
            围绕此问题复盘
          </Button>
        )}
      </article>
    );
  }
  return (
    <div className="@container space-y-3">
      <div className="grid min-w-0 gap-3 @min-[850px]:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.4fr)]">
        <TracePanel title="规则发现" help="自动在本机计算。结构事实与启发式候选分开展示，不产生质量总分。">
          {rules.isFetching && (
            <p role="status" className="text-sm">
              正在读取诊断证据…
            </p>
          )}
          {rules.error && (
            <p role="alert" className="text-destructive text-sm">
              {String(rules.error)}
            </p>
          )}
          {rules.data && (
            <>
              <details className="mb-3 text-xs">
                <summary>数据可用性与应用语义</summary>
                <ul className="mt-2 space-y-1">
                  {rules.data.availability.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </details>
              {rules.data.warnings.map((w) => (
                <p key={w} role="status" className="text-warning mb-2 text-xs">
                  {w}
                </p>
              ))}
              <NativeSelect
                aria-label="规则发现类别"
                className="mb-3 h-8 w-full rounded border px-2 text-xs"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setLimit(20);
                }}
              >
                <option value="">全部发现（{rules.data.findings.length}）</option>
                {Object.entries({
                  error: "错误分类",
                  recovery: "恢复效果",
                  verification: "验证活动",
                  repetition: "重复行为",
                  context: "上下文检查点",
                  attempt: "原生尝试",
                  resource: "资源与耗时",
                }).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              <div className="max-h-[65vh] space-y-2 overflow-y-auto">
                {findings.slice(0, limit).map((f, i) => findingCard(f, i))}
                {!findings.length && <p className="text-muted-foreground py-5 text-sm">当前范围没有该类发现。</p>}
              </div>
              {findings.length > limit && (
                <Button variant="ghost" size="sm" onClick={() => setLimit((v) => v + 20)}>
                  显示更多（剩余 {findings.length - limit}）
                </Button>
              )}
              {!!rules.data.steps.length && (
                <details className="mt-4 text-xs">
                  <summary>原生步骤与尝试（{rules.data.steps.length}）</summary>
                  <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                    {rules.data.steps.map((s) => (
                      <div key={`${s.turnId}:${s.step}`} className="rounded border p-2">
                        <p>
                          {s.turnId} · Step {s.step}
                        </p>
                        <p>
                          Attempt：{s.attempts.join("、") || "未记录"} ·{" "}
                          {duration(
                            s.startedAt != null && s.endedAt != null && s.endedAt >= s.startedAt
                              ? s.endedAt - s.startedAt
                              : null,
                          )}
                        </p>
                        <div className="flex flex-wrap">
                          {s.lines.map((line) => (
                            <Button
                              key={line}
                              size="sm"
                              variant="ghost"
                              onClick={() => setSource({ sessionId: analysis.session.id, line })}
                            >
                              L{line}
                            </Button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
              <details className="mt-4 text-xs">
                <summary>应用原生字段（{rules.data.native.length} 条）</summary>
                <div className="mt-2 max-h-80 space-y-2 overflow-y-auto">
                  {rules.data.native.map((n) => (
                    <div key={n.line} className="rounded border p-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSource({ sessionId: analysis.session.id, line: n.line })}
                      >
                        L{n.line} · {n.eventType}
                      </Button>
                      <dl className="space-y-1 break-all">
                        {Object.entries({
                          step: n.step,
                          attempt: n.attempt,
                          request: n.requestId,
                          message: n.messageId,
                          parentMessage: n.parentMessageId,
                        })
                          .filter(([, v]) => v != null)
                          .map(([k, v]) => (
                            <div key={k}>
                              <dt className="text-muted-foreground inline">{k}：</dt>
                              <dd className="inline">{v}</dd>
                            </div>
                          ))}
                      </dl>
                      {n.detail !== "{}" && <pre className="mt-1 break-all whitespace-pre-wrap">{n.detail}</pre>}
                    </div>
                  ))}
                </div>
              </details>
            </>
          )}
        </TracePanel>
        <TracePanel
          title="LLM 复盘"
          help="使用历史日志判断任务证据、执行路径、约束、压缩及交接。结论需要证据支持，不等于实际环境验收。"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="trace-review-mode" className="text-xs">
                分析模式
              </label>
              <NativeSelect
                id="trace-review-mode"
                className="h-8 min-w-0 rounded border px-2 text-xs"
                value={mode}
                disabled={!!busy}
                onChange={(e) => {
                  setMode(e.target.value);
                  resetPacket();
                }}
              >
                {Object.entries(reviewModes).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
              <span className="text-muted-foreground text-xs">{turnId ? "当前 Turn" : "整个会话"}</span>
            </div>
            <label className="flex items-start gap-2 text-xs">
              <Checkbox
                checked={family}
                disabled={!!busy}
                onCheckedChange={(checked) => {
                  setFamily(checked === true);
                  resetPacket();
                }}
              />
              包含已发现 Agent 家族（关联成员按全会话读取）
            </label>
            {focus != null && (
              <div className="flex items-center gap-2 text-xs">
                问题焦点 L{focus}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy}
                  onClick={() => {
                    setFocus(null);
                    resetPacket();
                  }}
                >
                  清除焦点
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void prepare()}>
                {busy === "prepare" ? "正在准备证据…" : "准备证据包"}
              </Button>
              {busy === "run" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (active.current) void traceApi.cancelReview(active.current).catch((e) => setError(String(e)));
                  }}
                >
                  取消复盘
                </Button>
              )}
            </div>
            {busy === "prepare" && (
              <p role="status" className="text-muted-foreground text-xs">
                准备任务可在任务中心取消。
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
            {packet && (
              <div className="bg-muted/20 space-y-2 rounded-md border p-3">
                <p className="text-xs break-all">
                  目标：{packet.endpoint} · {packet.model}
                </p>
                <p className="text-xs">
                  {packet.evidence.length} 条证据 · {packet.snapshots.length} 个会话 · 约{" "}
                  {packet.estimatedTokens.toLocaleString()} Token（文本估算）
                </p>
                <p className="text-warning text-xs">
                  启动后将向上述服务发送日志片段与规则发现，可能包含提示词、源代码、路径和凭证。结果与发送的证据快照保存在本机。
                </p>
                {packet.warnings.map((w) => (
                  <p key={w} className="text-warning text-xs">
                    {w}
                  </p>
                ))}
                {packet.snapshots.some(
                  (s) => s.sessionId === analysis.session.id && s.revision !== analysis.revision,
                ) && (
                  <p role="status" className="text-warning text-xs">
                    日志已有新索引；此证据包仍对应准备时的快照。
                  </p>
                )}
                <details className="text-xs">
                  <summary>检查将发送的原文与规则</summary>
                  <CodePreview
                    className="mt-2 max-h-80 overflow-auto break-all whitespace-pre-wrap"
                    text={JSON.stringify(
                      { evidence: packet.evidence, rules: packet.rules, relationships: packet.relationships },
                      null,
                      2,
                    )}
                  />
                </details>
                <Button size="sm" disabled={!!busy} onClick={() => void run()}>
                  {busy === "run" ? "模型分析中…" : "发送并开始复盘"}
                </Button>
              </div>
            )}
            {history.error && (
              <p role="alert" className="text-destructive text-xs">
                读取历史失败：{String(history.error)}
              </p>
            )}
            {!!history.data?.length && (
              <label className="grid gap-1 text-xs">
                已保存复盘（最近 20 次）
                <NativeSelect
                  className="h-8 min-w-0 rounded border px-2"
                  value={report?.id ?? ""}
                  onChange={(e) => setSelectedReport(history.data?.find((r) => r.id === e.target.value) ?? null)}
                >
                  <option value="">选择记录</option>
                  {history.data.map((r) => (
                    <option key={r.id} value={r.id}>
                      {new Date(r.createdAt).toLocaleString()} · {reviewModes[r.request.mode]} ·{" "}
                      {r.request.turnId ?? "全会话"}
                      {r.stale ? " · 旧快照" : ""}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
            {report && (
              <div className="space-y-3 border-t pt-3">
                <div className="text-muted-foreground text-xs">
                  {report.model} · {new Date(report.createdAt).toLocaleString()} · {report.analyzerVersion}
                </div>
                <p className="text-xs">
                  结果范围：{report.request.turnId ?? "全会话"}
                  {report.request.includeFamily ? " + 关联家族" : ""} · {reviewModes[report.request.mode]}
                </p>
                {stale && (
                  <p role="status" className="text-warning text-sm">
                    日志已更新或来源不可用。以下为旧快照的结论，证据按钮显示当时发送的内容。
                  </p>
                )}
                <p className="text-sm whitespace-pre-wrap">{report.summary}</p>
                {report.warnings.map((w) => (
                  <p key={w} className="text-warning text-xs">
                    {w}
                  </p>
                ))}
                <div className="max-h-[65vh] space-y-2 overflow-y-auto">
                  {report.findings.map((f, i) => findingCard(f, i, report.evidence))}
                </div>
                <div className="space-y-2">
                  <p className="text-warning text-xs">导出包含模型结论，可能引用会话内容。</p>
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={includeEvidence}
                      onCheckedChange={(checked) => setIncludeEvidence(checked === true)}
                    />
                    附带发送的原文快照
                  </label>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void exportReviewReport({ ...report, stale: !!stale }, includeEvidence).catch((e) =>
                        setError(String(e)),
                      )
                    }
                  >
                    导出离线复盘
                  </Button>
                </div>
              </div>
            )}
          </div>
        </TracePanel>
      </div>
      {source && (
        <TraceEvidenceDialog
          key={`${source.sessionId}:${source.line}`}
          {...source}
          sessionLabel={
            sessionLabels?.get(source.sessionId) ??
            (source.sessionId === analysis.session.id ? analysis.session.title : undefined)
          }
          onClose={() => setSource(null)}
        />
      )}
      {snapshot && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSnapshot(null);
          }}
        >
          <DialogContent size="workspace">
            <DialogHeader>
              <DialogTitle>复盘证据快照 · L{snapshot.line}</DialogTitle>
              <DialogDescription>
                这是当时发送给模型的内容。{snapshot.truncated ? "原文已截断。" : ""}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <pre className="max-h-[60vh] overflow-auto text-xs break-all whitespace-pre-wrap">{snapshot.text}</pre>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSource({ sessionId: snapshot.sessionId, line: snapshot.line });
                  setSnapshot(null);
                }}
              >
                读取当前原始事件
              </Button>
            </DialogBody>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
