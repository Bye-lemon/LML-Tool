import { type FormEvent, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { formatError } from "@/lib/feedback";
import {
  modelMemoryEstimate,
  modelMemoryEstimateLocal,
  modelMemoryFiles,
  type KvCacheDtype,
  type MemoryEstimate,
  type MemoryWeightFile,
  type WeightDtype,
} from "@/lib/model-memory";
import { hubSourceLabels, type HubSource } from "@/lib/model-resources";

const GIB = 1024 ** 3;
const panel = "space-y-3 rounded-lg border bg-card/70 p-4";
const gib = (value: number) => `${(value / GIB).toFixed(2)} GiB`;
const count = (value: number) => {
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  return String(value);
};

function BreakdownRow({
  label,
  value,
  total,
  detail,
  indented = false,
}: {
  label: string;
  value: number;
  total: number;
  detail?: string;
  indented?: boolean;
}) {
  const share = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div className={indented ? "space-y-1 pl-4" : "space-y-1"}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={indented ? "text-muted-foreground text-xs" : "text-sm"}>{label}</p>
          {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
        </div>
        <span className="shrink-0 text-sm tabular-nums">{gib(value)}</span>
      </div>
      <Progress value={share} aria-label={label + "占总量比例"} />
    </div>
  );
}

export default function ModelMemoryPage() {
  const [mode, setMode] = useState<"remote" | "local">("remote");
  const [localPath, setLocalPath] = useState("");
  const [source, setSource] = useState<HubSource>("huggingface");
  const [repository, setRepository] = useState("");
  const [revision, setRevision] = useState("main");
  const [context, setContext] = useState("");
  const [batch, setBatch] = useState("1");
  const [weightDtype, setWeightDtype] = useState<WeightDtype>("auto");
  const [kvCacheDtype, setKvCacheDtype] = useState<KvCacheDtype>("auto");
  const [gpu, setGpu] = useState("");
  const [imageSize, setImageSize] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileGroups, setFileGroups] = useState<{
    scope: string;
    files: MemoryWeightFile[];
    selected: string;
  } | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MemoryEstimate | null>(null);
  const mounted = useRef(true);

  // Loaded groups belong to the source/repository/revision they were read from.
  const fileScope = [mode, source, repository, revision, localPath].join("\u0000");
  const scopedGroups = fileGroups?.scope === fileScope ? fileGroups : null;
  const weightGroups = scopedGroups?.files ?? [];
  const selectedWeightFile = scopedGroups?.selected ?? "";
  const selectedGroup = weightGroups.find((file) => file.id === selectedWeightFile) ?? null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function loadWeightFiles() {
    const repo = repository.trim();
    if (!repo || filesLoading) return;
    const scope = fileScope;
    setFilesLoading(true);
    setError("");
    try {
      const next = await modelMemoryFiles({ source, repository: repo, revision: revision.trim() });
      if (mounted.current) setFileGroups({ scope, files: next.files, selected: "" });
    } catch (cause) {
      if (mounted.current) setError(formatError(cause));
    } finally {
      if (mounted.current) setFilesLoading(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const repo = repository.trim();
    const path = localPath.trim();
    if (mode === "remote" && !repo) {
      setError("填写模型仓库，格式为组织/仓库。");
      return;
    }
    if (mode === "local" && !path) {
      setError("选择本地模型目录。");
      return;
    }
    let contextLength: number | undefined;
    if (context.trim()) {
      const value = Number(context);
      if (!Number.isInteger(value) || value < 32) {
        setError("上下文长度需为不小于 32 的整数；留空使用模型声明值。");
        return;
      }
      contextLength = value;
    }
    const batchSize = Number(batch.trim() || "1");
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 256) {
      setError("批大小需为 1 到 256 的整数。");
      return;
    }
    let gpuMemory: number | undefined;
    if (gpu.trim()) {
      const value = Number(gpu);
      if (!Number.isFinite(value) || value <= 0 || value > 4096) {
        setError("GPU 显存需为大于 0 的数值（GiB），上限 4096。");
        return;
      }
      gpuMemory = value;
    }
    let imageSizeValue: number | undefined;
    if (imageSize.trim()) {
      const value = Number(imageSize);
      if (!Number.isInteger(value) || value < 64 || value > 4096) {
        setError("图像边长需为 64 到 4096 的整数；留空按管线默认值。");
        return;
      }
      imageSizeValue = value;
    }
    setBusy(true);
    setError("");
    try {
      const next =
        mode === "local"
          ? await modelMemoryEstimateLocal({
              path,
              contextLength,
              batchSize,
              weightDtype,
              kvCacheDtype,
              gpuMemory,
              ...(imageSizeValue !== undefined ? { imageSize: imageSizeValue } : {}),
            })
          : await modelMemoryEstimate({
              source,
              repository: repo,
              revision: revision.trim(),
              weightFiles: selectedGroup?.shards,
              contextLength,
              batchSize,
              weightDtype,
              kvCacheDtype,
              gpuMemory,
              ...(imageSizeValue !== undefined ? { imageSize: imageSizeValue } : {}),
            });
      if (mounted.current) setResult(next);
    } catch (cause) {
      if (mounted.current) {
        setResult(null);
        setError(formatError(cause));
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function pickDirectory() {
    if (busy) return;
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "选择本地模型目录",
      });
      if (mounted.current && typeof selected === "string") {
        setLocalPath(selected);
        setResult(null);
        setError("");
      }
    } catch (cause) {
      if (mounted.current) setError(formatError(cause));
    }
  }

  return (
    <PageShell>
      <ToolPageHead
        title="显存估算"
        help="只读取仓库清单或本地目录中的 config.json 与权重文件头部，不下载、不上传权重。估算权重、KV 缓存与运行时开销，推荐显存按 90% 利用率计算。"
      />
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <form onSubmit={submit} aria-label="显存估算参数" className="space-y-3">
          <div className={panel}>
            <h2 className="text-sm font-semibold">模型</h2>
            <Field label="来源">
              <NativeSelect
                value={mode}
                disabled={busy}
                onChange={(event) => {
                  setMode(event.target.value as "remote" | "local");
                  setResult(null);
                  setError("");
                  setFileGroups(null);
                }}
              >
                <NativeSelectOption value="remote">远程仓库</NativeSelectOption>
                <NativeSelectOption value="local">本地目录</NativeSelectOption>
              </NativeSelect>
            </Field>
            {mode === "remote" ? (
              <>
                <Field label="下载源">
                  <NativeSelect
                    value={source}
                    disabled={busy}
                    onChange={(event) => {
                      const next = event.target.value as HubSource;
                      setSource(next);
                      setRevision(next === "modelscope" ? "master" : "main");
                      setResult(null);
                    }}
                  >
                    {Object.entries(hubSourceLabels).map(([value, label]) => (
                      <NativeSelectOption key={value} value={value}>
                        {label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="模型仓库" description="格式：组织/仓库">
                  <Input
                    value={repository}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setRepository(event.target.value)}
                  />
                </Field>
                <Field label="版本" description="分支、标签或 40 位提交 SHA">
                  <Input
                    value={revision}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setRevision(event.target.value)}
                  />
                </Field>
                <div className="flex items-end gap-2">
                  <Field label="权重文件" className="min-w-0 flex-1">
                    <NativeSelect
                      className="w-full"
                      value={selectedWeightFile}
                      disabled={busy || filesLoading || weightGroups.length === 0}
                      onChange={(event) => {
                        const id = event.target.value;
                        setFileGroups((current) =>
                          current?.scope === fileScope ? { ...current, selected: id } : current,
                        );
                        if (weightGroups.find((file) => file.id === id)?.format === "gguf") setWeightDtype("auto");
                      }}
                    >
                      <NativeSelectOption value="">自动</NativeSelectOption>
                      {weightGroups.map((file) => (
                        <NativeSelectOption key={file.id} value={file.id}>
                          {file.label} · {gib(file.bytes)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    disabled={busy || filesLoading || !repository.trim()}
                    onClick={() => void loadWeightFiles()}
                  >
                    读取权重文件
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex items-end gap-2">
                <Field
                  label="本地目录"
                  description="包含 config.json 与权重文件；只读取头部"
                  className="min-w-0 flex-1"
                >
                  <Input
                    value={localPath}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="如 D:\models\Qwen3-8B"
                    onChange={(event) => setLocalPath(event.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  disabled={busy}
                  onClick={() => void pickDirectory()}
                >
                  选择目录
                </Button>
              </div>
            )}
          </div>

          <div className={panel}>
            <h2 className="text-sm font-semibold">工作负载</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="上下文长度" description="留空使用 config.json 声明值">
                <Input
                  value={context}
                  disabled={busy}
                  inputMode="numeric"
                  placeholder="如 32768"
                  onChange={(event) => setContext(event.target.value)}
                />
              </Field>
              <Field label="批大小" description="1–256">
                <Input
                  value={batch}
                  disabled={busy}
                  inputMode="numeric"
                  onChange={(event) => setBatch(event.target.value)}
                />
              </Field>
              <Field label="图像边长" description="仅 Diffusers；留空按管线默认">
                <Input
                  value={imageSize}
                  disabled={busy}
                  inputMode="numeric"
                  placeholder="如 1024"
                  onChange={(event) => setImageSize(event.target.value)}
                />
              </Field>
              <Field label="KV 精度">
                <NativeSelect
                  value={kvCacheDtype}
                  disabled={busy}
                  onChange={(event) => setKvCacheDtype(event.target.value as KvCacheDtype)}
                >
                  <NativeSelectOption value="auto">自动（跟随模型）</NativeSelectOption>
                  <NativeSelectOption value="bf16">BF16</NativeSelectOption>
                  <NativeSelectOption value="fp16">FP16</NativeSelectOption>
                  <NativeSelectOption value="fp8">FP8</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field label="权重精度">
                <NativeSelect
                  value={weightDtype}
                  disabled={busy}
                  onChange={(event) => setWeightDtype(event.target.value as WeightDtype)}
                >
                  <NativeSelectOption value="auto">自动（按文件）</NativeSelectOption>
                  <NativeSelectOption value="bf16">BF16</NativeSelectOption>
                  <NativeSelectOption value="fp16">FP16</NativeSelectOption>
                  <NativeSelectOption value="fp32">FP32</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field
                label="GPU 显存（GiB）"
                description="留空时运行时开销按 80 GiB 单卡估算；填写后给出是否放得下"
                className="sm:col-span-2"
              >
                <Input
                  value={gpu}
                  disabled={busy}
                  inputMode="decimal"
                  placeholder="如 24"
                  onChange={(event) => setGpu(event.target.value)}
                />
              </Field>
            </div>
            <Button
              type="submit"
              disabled={busy || (mode === "remote" ? !repository.trim() : !localPath.trim())}
              className="w-full"
            >
              {busy ? "正在读取元数据…" : "估算显存"}
            </Button>
            <p className="text-muted-foreground text-xs">
              {mode === "remote"
                ? "向所选源发送仓库、版本与分段请求；不支持范围请求的源会直接报错。"
                : "只读取本地文件，不发起网络请求；目录只读，不写入或上传。"}
            </p>
          </div>
        </form>

        <div className="min-w-0 space-y-3" aria-live="polite">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {!result && !error && (
            <div className={panel}>
              <p className="text-muted-foreground text-sm">尚无估算结果</p>
            </div>
          )}
          {result && (
            <section aria-label="估算结果" className="space-y-3">
              <div className={panel}>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-muted-foreground text-xs">合计需求</p>
                    <p className="text-3xl font-semibold tabular-nums">{gib(result.total)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm">
                      推荐显存 <span className="font-semibold tabular-nums">{gib(result.recommendedGpuMemory)}</span>
                    </p>
                    <p className="text-muted-foreground text-xs">按 {Math.round(result.utilization * 100)}% 利用率</p>
                  </div>
                </div>
                {result.fits === true && result.gpuMemoryBytes !== null && (
                  <Badge variant="success">可放入 {gib(result.gpuMemoryBytes)} 显存</Badge>
                )}
                {result.fits === false && result.gpuMemoryBytes !== null && (
                  <Badge variant="destructive">超出 {gib(result.gpuMemoryBytes)} 显存</Badge>
                )}
                <p className="text-muted-foreground text-xs break-all">
                  {result.source === "local"
                    ? result.repository
                    : `${result.repository} @ ${result.revision.slice(0, 12)}`}{" "}
                  · {result.parameters > 0 ? count(result.parameters) + " 参数" : "参数未知"} ·{" "}
                  {result.format === "diffusers"
                    ? `${(result.imageSize ?? 0).toLocaleString()} px × ${result.batchSize}`
                    : `${result.contextLength.toLocaleString()} tokens × ${result.batchSize}`}
                  {result.quantization ? ` · ${result.quantization}` : null}
                </p>
                {!result.generative &&
                  !(result.format === "onnx" && result.parameters === 0) &&
                  result.format !== "diffusers" && (
                    <p className="text-muted-foreground text-xs">未识别为生成式模型，KV 缓存按 0 计。</p>
                  )}
              </div>

              <div className={panel}>
                <h2 className="text-sm font-semibold">构成</h2>
                <BreakdownRow
                  label="权重"
                  value={result.weights.bytes}
                  total={result.total}
                  detail={result.weights.parameters > 0 ? count(result.weights.parameters) + " 参数" : "参数未知"}
                />
                {result.weights.dtypes.map((item) => (
                  <BreakdownRow
                    key={item.dtype}
                    indented
                    label={item.dtype}
                    value={item.bytes}
                    total={result.total}
                    detail={count(item.parameters) + " 参数"}
                  />
                ))}
                {result.components && result.components.length > 0 && (
                  <details className="rounded-md border p-2 text-xs">
                    <summary className="cursor-pointer">组件权重</summary>
                    <ul className="mt-2 space-y-1">
                      {result.components.map((component) => (
                        <li key={component.name} className="flex justify-between gap-3">
                          <span className="min-w-0 truncate">
                            {component.name} · {component.class}
                          </span>
                          <span className="shrink-0 tabular-nums">{gib(component.bytes)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <BreakdownRow
                  label="KV 缓存"
                  value={result.kvCache.bytes}
                  total={result.total}
                  detail={
                    result.format === "diffusers"
                      ? "无 KV 缓存"
                      : result.kvCache.dtype +
                        " · " +
                        result.kvCache.tokens.toLocaleString() +
                        " tokens × " +
                        result.kvCache.batchSize
                  }
                />
                <BreakdownRow
                  label="运行时开销"
                  value={result.overhead.bytes}
                  total={result.total}
                  detail={result.format === "diffusers" ? "阶段激活峰值 + 框架运行时预留" : "激活、计算图与运行时预留"}
                />
                <BreakdownRow indented label="激活" value={result.overhead.activations} total={result.total} />
                <BreakdownRow indented label="计算图" value={result.overhead.graphs} total={result.total} />
                <BreakdownRow indented label="运行时" value={result.overhead.runtime} total={result.total} />
                {result.overhead.encoder > 0 && (
                  <BreakdownRow indented label="视觉/音频编码器" value={result.overhead.encoder} total={result.total} />
                )}
              </div>

              {result.warnings.length > 0 && (
                <Alert variant="warning">
                  <AlertDescription>
                    <ul className="list-disc space-y-1 pl-5">
                      {result.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              <details className="rounded-lg border p-4 text-sm">
                <summary className="cursor-pointer font-medium">估算口径与限制</summary>
                <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-5 text-xs">
                  {result.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                  {result.assumptions?.map((assumption) => (
                    <li key={assumption}>{assumption}</li>
                  ))}
                  <li>ONNX 只统计权重与检测到的 KV 缓存，不计运行时开销。</li>
                  <li>方法参考 hf-mem（MIT），数值不保证与 hf-mem CLI 完全一致。</li>
                </ul>
              </details>
            </section>
          )}
        </div>
      </div>
    </PageShell>
  );
}
