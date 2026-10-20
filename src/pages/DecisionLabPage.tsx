/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- Bounded JSON evidence regions need keyboard scrolling. */
import { CodePreview } from "@/components/ui/code-highlight";
import { BarChart3, Play, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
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
import { Checkbox } from "@/components/ui/checkbox";
import { readDecisionImage } from "@/lib/decision-images";
import { FileDropzone } from "@/components/ui/file-dropzone";
import {
  buildDecisionPayload,
  emptyQuestion,
  inspectDecisionResponse,
  isRecord,
  probability,
  validDecisionBox,
  useDecisionLab,
  useOpenAIDecisionLab,
  type DecisionQuestion,
  type DecisionRun,
} from "@/lib/decision-lab";

const json = (value: unknown) => JSON.stringify(value, null, 2);
const requestPreview = (value: unknown) =>
  JSON.stringify(
    value,
    (key, item: unknown) => {
      if (
        typeof item === "string" &&
        (key === "data_base64" || (key === "image_url" && item.startsWith("data:image/")))
      )
        return `[图片编码：${item.length} 个字符，预览已折叠]`;
      return item;
    },
    2,
  );
const display = (value: unknown) =>
  value === undefined || value === null ? "未返回" : typeof value === "object" ? json(value) : String(value);
const percent = (value: unknown) => (probability(value) ? `${(value * 100).toFixed(2)}%` : "未返回 / 无效");

function BoxPreview({
  run,
  box,
}: {
  run: DecisionRun;
  box: { left: number; right: number; top: number; bottom: number };
}) {
  const [index, setIndex] = useState(0);
  const images = run.draft.images ?? [];
  const image = images[index];
  return (
    <div className="space-y-2">
      {images.length > 1 && (
        <div className="space-y-1">
          <Label>叠加查看图片（请按本题指令选择）</Label>
          <Select value={String(index)} onValueChange={(value) => setIndex(Number(value))}>
            <SelectTrigger aria-label="定位框预览图片">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {images.map((item, i) => (
                <SelectItem key={i} value={String(i)}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {image && (
        <div className="relative w-fit max-w-full">
          <img src={image.dataUrl} alt={`定位预览：${image.name}`} className="block max-h-96 max-w-full" />
          <div
            aria-label="模型返回的定位框"
            className="border-primary pointer-events-none absolute border-2"
            style={{
              left: `${box.left * 100}%`,
              top: `${box.top * 100}%`,
              width: `${(box.right - box.left) * 100}%`,
              height: `${(box.bottom - box.top) * 100}%`,
            }}
          />
        </div>
      )}
      <p className="text-muted-foreground text-xs">定位框不代表目标存在；请结合本题图片与是非判断结果确认。</p>
    </div>
  );
}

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
                    {q.type === "noul"
                      ? "是非判断"
                      : q.type === "choice"
                        ? "类别选择"
                        : q.type === "box"
                          ? "目标定位"
                          : "等级评分"}
                  </span>
                </div>
                <p className="text-sm break-words whitespace-pre-wrap">{q.instructions}</p>
                <div>
                  <p className="text-primary text-3xl font-semibold break-all tabular-nums">
                    {answer.type === "refusal"
                      ? "模型拒绝回答"
                      : q.type === "noul"
                        ? percent(answer.noul)
                        : display(answer[q.type])}
                  </p>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {answer.type === "refusal"
                      ? "本题未生成决策；其他问题的结果仍可查看。"
                      : q.type === "noul"
                        ? "回答为“是”的概率"
                        : `Confidence：${percent(answer.confidence)}`}
                  </p>
                </div>
                {q.type === "box" && validDecisionBox(answer.box) && (
                  <BoxPreview key={run.id} run={run} box={answer.box} />
                )}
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
          <CodePreview className="font-mono text-xs break-all whitespace-pre-wrap" text={requestPreview(run.payload)} />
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
  const [tab, setTab] = useState("systemone");
  return (
    <PageShell wide>
      <ToolPageHead
        title="决策模型试验台"
        help="Choice 选择类别；Score 按有序等级返回从 0 开始的加权分值；Noul / Predicate 返回条件成立的概率。Confidence 描述分布的确定程度，不代表实测准确率。"
      />
      <Tabs value={tab} onValueChange={setTab} activationMode="manual">
        <TabsList>
          <TabsTrigger value="systemone">SystemOne API</TabsTrigger>
          <TabsTrigger value="openai">Decision API</TabsTrigger>
        </TabsList>
        <TabsContent value="systemone">
          <DecisionWorkbench protocol="systemone" />
        </TabsContent>
        <TabsContent value="openai">
          <DecisionWorkbench protocol="openai" />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function DecisionWorkbench({ protocol }: { protocol: "systemone" | "openai" }) {
  const store = protocol === "openai" ? useOpenAIDecisionLab : useDecisionLab;
  const systemOneLab = useDecisionLab();
  const openAILab = useOpenAIDecisionLab();
  const lab = protocol === "openai" ? openAILab : systemOneLab;
  const { draft, update } = lab;
  const [importing, setImporting] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const busy = lab.busy || importing;
  async function importImages(files: File[]) {
    setImporting(true);
    store.setState({ busy: true });
    setImageError(null);
    try {
      if ((draft.images?.length ?? 0) + files.length > 128) throw new Error("每次最多 128 张图片。");
      const limit = protocol === "openai" ? 2 : 32;
      const existingBytes = (draft.images ?? []).reduce((sum, image) => sum + image.dataUrl.length, 0);
      if (existingBytes + files.reduce((sum, file) => sum + Math.ceil(file.size / 3) * 4 + 64, 0) > limit * 1024 * 1024)
        throw new Error(`图片编码后超过 ${limit} MiB；请减少图片或使用更小的图片。`);
      const images = await Promise.all(files.map((file) => readDecisionImage(file, protocol)));
      update({ images: [...(draft.images ?? []), ...images] });
    } catch (error) {
      setImageError(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(false);
      store.setState({ busy: false });
    }
  }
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
    preview = requestPreview(buildDecisionPayload(draft));
  } catch (e) {
    preview = e instanceof Error ? e.message : String(e);
  }
  const changed = selected && json(draft) !== json(selected.draft);
  return (
    <div>
      {protocol === "openai" && (
        <p className="text-muted-foreground mb-3 text-xs">
          OpenAI Decisions 公开 Beta。结构化上下文与问题描述会转换为 JSON 文本；是 / 否判定说明合并到 Predicate
          指令中。当前支持 gpt-6-luna。
        </p>
      )}
      <p className="text-muted-foreground mb-3 text-xs">
        运行会将上下文与问题发送到填写的接口。草稿、密钥和最近 20 次记录仅保留在本次窗口会话中；关闭窗口后清除。
      </p>
      <WorkbenchSplit
        storageKey={`decision-lab-${protocol}`}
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
            {lab.busy && !importing && (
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
                      填写完整 POST 地址，包含服务商要求的路径；不会自动追加路径。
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
                  {protocol === "systemone" && (
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={draft.longContext ?? false}
                        onCheckedChange={(value) => update({ longContext: value === true })}
                      />
                      长上下文（实验，最多 262k Token；速度与准确率可能下降）
                    </label>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="decision-key">API Key（Bearer，可留空）</Label>
                    <Input
                      id="decision-key"
                      type="password"
                      autoComplete="off"
                      value={lab.apiKey}
                      onChange={(e) => store.setState({ apiKey: e.target.value })}
                    />
                  </div>
                </div>
              </details>
              {protocol === "systemone" && (
                <p className="text-muted-foreground text-xs">
                  图片与 Box 为实验能力；Box 总会返回一个框，不能单凭定位框判断目标存在。
                </p>
              )}
              <DecisionStateEditor draft={draft} disabled={busy} onChange={update} />
              {
                <section className="space-y-2" aria-label="图片输入">
                  <FileDropzone
                    label="添加图片"
                    inputLabel="选择决策图片"
                    accept={
                      protocol === "openai" ? "image/png,image/jpeg,image/webp,image/gif" : "image/png,image/jpeg"
                    }
                    multiple
                    disabled={busy}
                    hint={
                      protocol === "openai"
                        ? "PNG、JPEG、WebP、GIF；最多 128 张，完整请求（含图片编码）不得超过 2 MiB。"
                        : "PNG、JPEG；每边 280–1568 像素，单张最多 16 MiB，完整请求最多 32 MiB。图片会随运行发送到当前接口。"
                    }
                    onFiles={(files) => void importImages(files)}
                  />
                  {importing && (
                    <p role="status" className="text-sm">
                      正在读取图片…
                    </p>
                  )}
                  {imageError && (
                    <p role="alert" className="text-destructive text-sm">
                      {imageError}
                    </p>
                  )}
                  {protocol === "systemone" && !!draft.images?.length && (
                    <p className="text-muted-foreground text-xs">
                      图片按导入顺序放在 images[0] 等路径，原上下文放在 context 下。下方图片引用可用于问题和判定标准。
                    </p>
                  )}
                  {(draft.images ?? []).map((image, index) => (
                    <div key={index} className="flex items-center gap-2 rounded-md border p-2">
                      <img src={image.dataUrl} alt={image.name} className="size-12 rounded object-contain" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="truncate text-sm">{image.name}</p>
                        {image.reference && (
                          <p className="text-muted-foreground font-mono text-xs break-all">{image.reference}</p>
                        )}
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy}
                        aria-label={`移除图片 ${image.name}`}
                        onClick={() => update({ images: draft.images?.filter((_, i) => i !== index) })}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ))}
                </section>
              }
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
                        protocol={protocol}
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
                <Select value={lab.selected ?? undefined} onValueChange={(id) => store.setState({ selected: id })}>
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
                  onClick={() => selected && store.setState({ draft: structuredClone(selected.draft), error: null })}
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
    </div>
  );
}
