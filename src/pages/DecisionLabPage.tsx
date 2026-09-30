/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Bounded JSON evidence regions need keyboard scrolling. */
import { BarChart3, Play, Plus, Trash2 } from "lucide-react";
import { DecisionQuestionEditor } from "@/components/DecisionQuestionEditor";
import { DecisionStateEditor } from "@/components/DecisionStateEditor";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { HelpTooltip } from "@/components/ui/tooltip";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import {
  buildDecisionPayload,
  emptyQuestion,
  inspectDecisionResponse,
  isRecord,
  probability,
  useDecisionLab,
  type DecisionQuestion,
  type DecisionRun,
} from "@/lib/decision-lab";

const json = (value: unknown) => JSON.stringify(value, null, 2);
const display = (value: unknown) =>
  value === undefined || value === null ? "未返回" : typeof value === "object" ? json(value) : String(value);
const percent = (value: unknown) => (probability(value) ? `${(value * 100).toFixed(2)}%` : "未返回 / 无效");

function Result({ run }: { run: DecisionRun }) {
  const { data, issues } = inspectDecisionResponse(run);
  const answers = isRecord(data?.answers) ? data.answers : {};
  const usage = isRecord(data?.usage) ? data.usage : {};
  const success = run.response && run.response.status >= 200 && run.response.status < 300;
  return (
    <div className="space-y-4">
      {(run.error || issues.length > 0) && (
        <Alert variant="destructive">
          <AlertDescription>
            {run.error}
            {issues.map((issue) => (
              <p key={issue}>{issue}</p>
            ))}
          </AlertDescription>
        </Alert>
      )}
      {success && (
        <StaggerList className="space-y-3">
          {run.draft.questions.map((q) => {
            const key = q.key.trim();
            const raw = Object.hasOwn(answers, key) ? answers[key] : undefined;
            const answer = isRecord(raw) ? raw : {};
            const probabilities =
              q.type === "noul" && probability(answer.noul)
                ? { true: answer.noul, false: 1 - answer.noul }
                : isRecord(answer.probabilities)
                  ? answer.probabilities
                  : {};
            const legend =
              q.type === "noul" ? { true: "是", false: "否" } : isRecord(answer.legend) ? answer.legend : {};
            return (
              <section key={key} className="bg-muted/20 space-y-3 rounded-md border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-mono text-xs break-all">{key}</h3>
                  <span className="text-muted-foreground text-xs">
                    {q.type === "noul" ? "是非判断" : q.type === "choice" ? "类别选择" : "等级评分"}
                  </span>
                </div>
                <p className="text-sm break-words whitespace-pre-wrap">{q.instructions}</p>
                <div>
                  <p className="text-primary text-3xl font-semibold break-all tabular-nums">
                    {q.type === "noul" ? percent(answer.noul) : display(answer[q.type])}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {q.type === "noul" ? "回答为“是”的概率" : `Confidence：${percent(answer.confidence)}`}
                  </p>
                </div>
                {Object.entries(probabilities).map(([option, value]) => (
                  <div key={option} className="space-y-1">
                    <div className="flex justify-between gap-3 text-xs">
                      <span className="break-all">
                        {Object.hasOwn(legend, option) ? display(legend[option]) : option}
                      </span>
                      <span className="shrink-0 tabular-nums">{percent(value)}</span>
                    </div>
                    {probability(value) && (
                      <div className="bg-muted h-2 overflow-hidden rounded-full">
                        <div className="bg-primary h-full" style={{ width: `${value * 100}%` }} />
                      </div>
                    )}
                  </div>
                ))}
              </section>
            );
          })}
        </StaggerList>
      )}
      <div className="text-muted-foreground space-y-1 text-xs">
        <p>
          运行快照 · {new Date(run.createdAt).toLocaleString()} · {run.draft.model}
        </p>
        <p className="break-all">{run.draft.endpoint}</p>
        <p>
          {run.response
            ? `HTTP ${run.response.status} · 完整响应耗时 ${run.response.durationMs.toFixed(1)} ms`
            : "未收到完整响应"}
        </p>
        <p>
          返回模型：{display(data?.model)} · 输入 Token：{display(usage.input_tokens)} · 输出 Token：
          {display(usage.output_tokens)}
        </p>
      </div>
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm">输入 JSON · 本次请求快照</summary>
        <div
          role="region"
          aria-label="输入 JSON 滚动区域"
          tabIndex={0}
          className="focus-windows mt-3 max-h-72 overflow-auto"
        >
          <pre className="font-mono text-xs break-all whitespace-pre-wrap">{json(run.payload)}</pre>
        </div>
      </details>
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm">输出 JSON · 原始响应</summary>
        <div
          role="region"
          aria-label="输出 JSON 滚动区域"
          tabIndex={0}
          className="focus-windows mt-3 max-h-72 overflow-auto"
        >
          <pre className="font-mono text-xs break-all whitespace-pre-wrap">{run.response?.body ?? run.error}</pre>
        </div>
      </details>
    </div>
  );
}

export default function DecisionLabPage() {
  const lab = useDecisionLab();
  const { draft, update, busy } = lab;
  const selected = lab.runs.find((run) => run.id === lab.selected);
  function addQuestion() {
    let number = 1;
    while (draft.questions.some((q) => q.key.trim() === `question_${number}`)) number++;
    update({ questions: [...draft.questions, emptyQuestion(`question_${number}`)] });
  }
  function updateQuestion(index: number, patch: Partial<DecisionQuestion>) {
    update({ questions: draft.questions.map((q, i) => (i === index ? { ...q, ...patch } : q)) });
  }
  let preview: string;
  try {
    preview = json(buildDecisionPayload(draft));
  } catch (e) {
    preview = e instanceof Error ? e.message : String(e);
  }
  const changed = selected && json(draft) !== json(selected.draft);
  return (
    <PageShell wide>
      <ToolPageHead
        title="决策模型试验台"
        help="Jev 使用 state 与 questions 返回结构化决策。Choice 选择类别；Score 按有序等级返回从 0 开始的加权分值；Noul 返回“是”的概率。Confidence 描述分布的确定程度，不代表实测准确率。"
      />
      <p className="text-muted-foreground mb-3 text-xs">
        运行会将上下文与问题发送到填写的接口。草稿、密钥和最近 20 次记录仅保留在本次窗口会话中；关闭窗口后清除。
      </p>
      <WorkbenchSplit
        storageKey="decision-lab"
        label="调整实验输入与结果宽度"
        defaultRatio={52}
        minFirst={400}
        minSecond={340}
      >
        <section
          className="bg-card/60 flex min-h-0 min-w-0 flex-col rounded-lg border [@media(min-height:640px)]:group-data-[layout=horizontal]/workbench:max-h-[calc(100dvh-10rem)]"
          aria-label="实验输入"
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <h2 className="font-semibold">实验输入</h2>
            <Button disabled={busy} onClick={() => void lab.run()}>
              <Play className="size-4" />
              {busy ? "请求中…" : "运行实验"}
            </Button>
          </div>
          <div className="min-h-0 space-y-4 overflow-y-auto p-4">
            {lab.error && (
              <Alert variant="destructive">
                <AlertDescription>{lab.error}</AlertDescription>
              </Alert>
            )}
            {busy && (
              <p role="status" className="text-sm">
                正在等待接口响应，最长 {draft.timeoutSeconds} 秒。
              </p>
            )}
            <fieldset disabled={busy} className="min-w-0 space-y-5">
              <details className="rounded-md border p-3">
                <summary className="cursor-pointer text-sm">
                  接口配置 <span className="text-muted-foreground ml-2 font-mono text-xs">{draft.model}</span>
                </summary>
                <div className="@container/config mt-3 grid min-w-0 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="decision-endpoint">完整请求地址</Label>
                    <Input
                      id="decision-endpoint"
                      value={draft.endpoint}
                      onChange={(e) => update({ endpoint: e.target.value })}
                    />
                    <p className="text-muted-foreground text-xs">
                      填写完整 POST 地址，包含服务商要求的路径；不会自动追加 /v1/systemone。
                    </p>
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
                    <div className="space-y-1">
                      <Label htmlFor="decision-model">模型 ID</Label>
                      <Input
                        id="decision-model"
                        value={draft.model}
                        onChange={(e) => update({ model: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="decision-timeout">超时（秒）</Label>
                      <Input
                        id="decision-timeout"
                        type="number"
                        min={1}
                        max={300}
                        value={draft.timeoutSeconds}
                        onChange={(e) => update({ timeoutSeconds: Number(e.target.value) })}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="decision-key">API Key（Bearer，可留空）</Label>
                    <Input
                      id="decision-key"
                      type="password"
                      autoComplete="off"
                      value={lab.apiKey}
                      onChange={(e) => useDecisionLab.setState({ apiKey: e.target.value })}
                    />
                  </div>
                </div>
              </details>
              <DecisionStateEditor draft={draft} disabled={busy} onChange={update} />
              <section className="space-y-3 border-t pt-4" aria-label="问题列表">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">
                    问题 <span className="text-muted-foreground font-normal">{draft.questions.length} / 100</span>
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || draft.questions.length >= 100}
                    onClick={addQuestion}
                  >
                    <Plus className="size-4" />
                    添加问题
                  </Button>
                </div>
                <StaggerList className="space-y-3">
                  {draft.questions.map((q, index) => (
                    <section
                      key={index}
                      className="bg-muted/20 @container/question space-y-3 rounded-md border p-3"
                      aria-label={`问题 ${index + 1}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">问题 {index + 1}</h3>
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={busy}
                          aria-label={`移除问题 ${index + 1}`}
                          onClick={() => update({ questions: draft.questions.filter((_, i) => i !== index) })}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                      <DecisionQuestionEditor
                        question={q}
                        index={index}
                        disabled={busy}
                        onChange={(patch) => updateQuestion(index, patch)}
                      />
                    </section>
                  ))}
                </StaggerList>
                {!draft.questions.length && <p className="text-muted-foreground text-sm">添加问题后运行实验。</p>}
              </section>
            </fieldset>
          </div>
        </section>
        <section
          className="bg-card/60 flex min-h-0 min-w-0 flex-col rounded-lg border [@media(min-height:640px)]:group-data-[layout=horizontal]/workbench:max-h-[calc(100dvh-10rem)]"
          aria-label="实验结果"
        >
          <div className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
            <BarChart3 className="text-primary size-5" />
            <h2 className="font-semibold">实验结果</h2>
            <HelpTooltip label="结果快照说明">
              结果对应运行时的输入快照。编辑左侧输入不会修改历史结果；加载到编辑区后需重新运行。
            </HelpTooltip>
          </div>
          <div className="min-h-0 space-y-4 overflow-y-auto p-4">
            {lab.runs.length > 0 && (
              <div className="space-y-2">
                <Label htmlFor="decision-history">会话记录</Label>
                <Select
                  value={lab.selected ?? undefined}
                  onValueChange={(id) => useDecisionLab.setState({ selected: id })}
                >
                  <SelectTrigger id="decision-history">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {lab.runs.map((run) => (
                      <SelectItem key={run.id} value={run.id}>
                        {new Date(run.createdAt).toLocaleTimeString()} · {run.draft.model} ·{" "}
                        {run.response ? `HTTP ${run.response.status}` : "失败"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !selected}
                  onClick={() =>
                    selected && useDecisionLab.setState({ draft: structuredClone(selected.draft), error: null })
                  }
                >
                  加载此记录到编辑区
                </Button>
              </div>
            )}
            {changed && (
              <p role="status" className="text-muted-foreground rounded-md border p-3 text-xs">
                输入已修改，以下仍为所选记录的运行结果。重新运行后查看新结果。
              </p>
            )}
            {selected ? (
              <Result run={selected} />
            ) : (
              <div className="bg-muted/10 flex min-h-64 flex-col items-center justify-center gap-3 rounded-md border border-dashed p-6 text-center">
                <div className="bg-primary/10 text-primary rounded-lg p-3">
                  <BarChart3 className="size-7" />
                </div>
                <p className="font-medium">运行后在这里查看决策与概率</p>
                <p className="text-muted-foreground max-w-64 text-sm">填写上下文和问题，选择“运行实验”。</p>
              </div>
            )}
            <details className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm">当前输入 JSON</summary>
              <div
                role="region"
                aria-label="当前输入 JSON 滚动区域"
                tabIndex={0}
                className="focus-windows mt-3 max-h-72 overflow-auto"
              >
                <pre className="font-mono text-xs break-all whitespace-pre-wrap">{preview}</pre>
              </div>
            </details>
          </div>
        </section>
      </WorkbenchSplit>
    </PageShell>
  );
}
