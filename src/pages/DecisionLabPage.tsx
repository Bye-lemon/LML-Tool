import { useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import { DecisionQuestionEditor } from "@/components/DecisionQuestionEditor";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  buildDecisionPayload,
  buildDecisionQuestion,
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
            const probabilities = isRecord(answer.probabilities) ? answer.probabilities : {};
            const legend = isRecord(answer.legend) ? answer.legend : {};
            return (
              <section key={key} className="bg-card space-y-3 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium break-all">{key}</h3>
                  <span className="text-muted-foreground text-xs">{q.type}</span>
                </div>
                <p className="text-muted-foreground text-xs whitespace-pre-wrap">{q.instructions}</p>
                <p className="text-xl font-semibold break-all">
                  {q.type === "noul" ? percent(answer.noul) : display(answer[q.type])}
                </p>
                <p className="text-muted-foreground text-xs">
                  {q.type === "noul" ? "回答为“是”的概率" : `Confidence：${percent(answer.confidence)}`}
                </p>
                {Object.entries(probabilities).map(([option, value]) => (
                  <div key={option} className="space-y-1">
                    <div className="flex justify-between gap-3 text-xs">
                      <span className="break-all">
                        {option}
                        {Object.hasOwn(legend, option) ? ` · ${display(legend[option])}` : ""}
                      </span>
                      <span className="shrink-0">{percent(value)}</span>
                    </div>
                    {probability(value) && (
                      <div className="bg-muted h-1.5 overflow-hidden rounded-full">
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
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm">本次请求快照</summary>
        <pre className="mt-2 overflow-auto text-xs break-all whitespace-pre-wrap">{json(run.payload)}</pre>
      </details>
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm">原始响应</summary>
        <pre className="mt-2 overflow-auto text-xs break-all whitespace-pre-wrap">
          {run.response?.body ?? run.error}
        </pre>
      </details>
    </div>
  );
}

function questionCriteriaSummary(q: DecisionQuestion): string {
  try {
    const criteria = buildDecisionQuestion(q).criteria;
    if (q.type === "score" && Array.isArray(criteria)) return `${criteria.length} 个等级`;
    if (q.type === "choice" && isRecord(criteria)) return `${Object.keys(criteria).length} 个选项`;
    return criteria ? "已设置是 / 否说明" : "按问题判断";
  } catch {
    return "待完善";
  }
}

export default function DecisionLabPage() {
  const lab = useDecisionLab();
  const { draft, update, busy } = lab;
  const selected = lab.runs.find((run) => run.id === lab.selected);
  const [editing, setEditing] = useState<{ index: number | null; question: DecisionQuestion } | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  function openEditor(index: number | null, trigger: HTMLButtonElement) {
    let number = 1;
    while (draft.questions.some((q) => q.key.trim() === `question_${number}`)) number++;
    editTrigger.current = trigger;
    setEditorError(null);
    setEditing({
      index,
      question: index === null ? emptyQuestion(`question_${number}`) : structuredClone(draft.questions[index]),
    });
  }
  function saveQuestion() {
    if (!editing || busy) return;
    try {
      buildDecisionQuestion(editing.question);
      if (draft.questions.some((q, i) => i !== editing.index && q.key.trim() === editing.question.key.trim()))
        throw new Error("问题 ID 不能重复。");
      update({
        questions:
          editing.index === null
            ? [...draft.questions, editing.question]
            : draft.questions.map((q, i) => (i === editing.index ? editing.question : q)),
      });
      setEditing(null);
    } catch (e) {
      setEditorError(e instanceof Error ? e.message : String(e));
    }
  }
  let preview: string;
  try {
    preview = json(buildDecisionPayload(draft));
  } catch (e) {
    preview = e instanceof Error ? e.message : String(e);
  }
  return (
    <PageShell wide>
      <ToolPageHead
        title="决策模型试验台"
        help="Jev 使用 state 与 questions 返回结构化决策。Choice 选择类别；Score 按有序等级返回从 0 开始的加权分值；Noul 返回“是”的概率。Confidence 描述分布的确定程度，不代表实测准确率。"
        actions={
          <Button disabled={busy} onClick={() => void lab.run()}>
            {busy ? "请求中…" : "运行实验"}
          </Button>
        }
      />
      <p className="text-muted-foreground mb-3 text-xs">
        运行会将状态与问题发送到填写的接口。草稿、密钥和最近 20 次记录仅保留在本次窗口会话中；关闭窗口后清除。
      </p>
      {lab.error && (
        <Alert variant="destructive" className="mb-3">
          <AlertDescription>{lab.error}</AlertDescription>
        </Alert>
      )}
      {busy && (
        <p role="status" className="mb-3 text-sm">
          正在等待接口响应，最长 {draft.timeoutSeconds} 秒。
        </p>
      )}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <section className="bg-card grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
            <h2 className="font-medium sm:col-span-2">接口</h2>
            <div className="space-y-1 sm:col-span-2">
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
                <Input id="decision-model" value={draft.model} onChange={(e) => update({ model: e.target.value })} />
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
          </section>
          <section className="bg-card space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="decision-state">状态 · state</Label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox
                  checked={draft.structuredState}
                  onCheckedChange={(v) => update({ structuredState: v === true })}
                />
                JSON 输入
              </label>
            </div>
            <Textarea
              id="decision-state"
              className="h-28 min-h-20 font-mono"
              value={draft.state}
              onChange={(e) => update({ state: e.target.value })}
            />
          </section>
          <section className="bg-card rounded-lg border" aria-label="问题列表">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <h2 className="text-sm font-medium">
                问题 <span className="text-muted-foreground">{draft.questions.length} / 100</span>
              </h2>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || draft.questions.length >= 100}
                onClick={(e) => openEditor(null, e.currentTarget)}
              >
                添加问题
              </Button>
            </div>
            <StaggerList className="divide-y">
              {draft.questions.map((q, index) => (
                <div key={index} className="flex items-center gap-2 px-3 py-2">
                  <span className="bg-muted w-14 shrink-0 rounded px-1.5 py-1 text-center text-xs">
                    {q.type === "choice" ? "Choice" : q.type === "score" ? "Score" : "Noul"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm" title={q.instructions}>
                      {q.instructions || "尚未填写问题"}
                    </p>
                    <p className="text-muted-foreground truncate text-xs">
                      {q.key} · {questionCriteriaSummary(q)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`编辑问题 ${index + 1}`}
                    onClick={(e) => openEditor(index, e.currentTarget)}
                  >
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`移除问题 ${index + 1}`}
                    onClick={() => update({ questions: draft.questions.filter((_, i) => i !== index) })}
                  >
                    移除
                  </Button>
                </div>
              ))}
            </StaggerList>
            {!draft.questions.length && <p className="text-muted-foreground px-3 py-4 text-sm">添加问题后运行实验。</p>}
          </section>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm">当前请求预览</summary>
            <pre className="mt-2 overflow-auto text-xs break-all whitespace-pre-wrap">{preview}</pre>
          </details>
        </fieldset>
        <section
          className="bg-card min-w-0 space-y-3 rounded-lg border p-4 lg:sticky lg:top-0 lg:max-h-[calc(100vh-11rem)] lg:overflow-y-auto"
          aria-label="实验结果"
        >
          <div className="flex items-center gap-2">
            <h2 className="font-medium">实验结果</h2>
            <HelpTooltip label="结果快照说明">
              结果对应运行时的输入快照。编辑左侧输入不会修改历史结果；加载到编辑区后需重新运行。
            </HelpTooltip>
          </div>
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
          {selected ? (
            <Result run={selected} />
          ) : (
            <p className="text-muted-foreground text-sm">尚无实验记录。填写状态和问题后运行实验。</p>
          )}
        </section>
      </div>
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        busy={busy}
      >
        <DialogContent
          size="large"
          className="gap-3 p-4"
          onPointerDownOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{editing?.index === null ? "添加问题" : "编辑问题"}</DialogTitle>
            <DialogDescription className="text-xs">保存后加入本次实验；取消或关闭不会改动问题列表。</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 pr-1">
            {editing && (
              <DecisionQuestionEditor
                question={editing.question}
                index={editing.index ?? draft.questions.length}
                disabled={busy}
                onChange={(patch) => {
                  setEditorError(null);
                  setEditing((current) =>
                    current ? { ...current, question: { ...current.question, ...patch } } : null,
                  );
                }}
              />
            )}
          </DialogBody>
          {editorError && (
            <p role="alert" className="text-destructive text-sm">
              {editorError}
            </p>
          )}
          <DialogFooter className="pt-3">
            <Button variant="outline" disabled={busy} onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button disabled={busy} onClick={saveQuestion}>
              保存问题
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
