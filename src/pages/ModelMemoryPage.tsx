import { type FormEvent, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { toggleVariants } from "@/components/ui/toggle";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { MemoryExplainPanel } from "@/components/memory/MemoryExplainPanel";
import { MemoryNumberField } from "@/components/memory/MemoryNumberField";
import { MemoryResult } from "@/components/memory/MemoryResult";
import { formatError } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import { toast } from "@/lib/toast";
import {
  modelMemoryEstimate,
  modelMemoryEstimateLocal,
  modelMemoryFiles,
  modelMemorySweep,
  modelMemorySweepLocal,
  type InferenceEngine,
  type KvCacheDtype,
  type MemoryEstimate,
  type MemorySweep,
  type MemoryWeightFile,
  type WeightDtype,
} from "@/lib/model-memory";
import { memoryParams, readParamInput, type ParamKey } from "@/lib/model-memory-params";
import { hubSourceLabels, type HubSource } from "@/lib/model-resources";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "model-memory:params";

type StoredParams = {
  mode?: "remote" | "local";
  source?: HubSource;
  repository?: string;
  revision?: string;
  context?: string;
  batch?: string;
  weightDtype?: WeightDtype;
  kvCacheDtype?: KvCacheDtype;
  gpu?: string;
  engine?: InferenceEngine;
  tensorParallel?: string;
  batchedTokens?: string;
  speculative?: string;
  localPath?: string;
};

function loadStored(): StoredParams {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredParams;
  } catch {
    return {};
  }
}

export default function ModelMemoryPage() {
  const [saved] = useState<StoredParams>(loadStored);
  const [mode, setMode] = useState<"remote" | "local">(saved.mode ?? "remote");
  const [localPath, setLocalPath] = useState(saved.localPath ?? "");
  const [source, setSource] = useState<HubSource>(saved.source ?? "huggingface");
  const [repository, setRepository] = useState(saved.repository ?? "");
  const [revision, setRevision] = useState(saved.revision ?? "main");
  const [context, setContext] = useState(saved.context ?? "");
  const [batch, setBatch] = useState(saved.batch ?? "1");
  const [weightDtype, setWeightDtype] = useState<WeightDtype>(saved.weightDtype ?? "auto");
  const [kvCacheDtype, setKvCacheDtype] = useState<KvCacheDtype>(saved.kvCacheDtype ?? "auto");
  const [gpu, setGpu] = useState(saved.gpu ?? "");
  const [engine, setEngine] = useState<InferenceEngine>(saved.engine ?? "vllm");
  const [tensorParallel, setTensorParallel] = useState(saved.tensorParallel ?? "1");
  const [batchedTokens, setBatchedTokens] = useState(saved.batchedTokens ?? "");
  const [speculative, setSpeculative] = useState(saved.speculative ?? "0");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fileGroups, setFileGroups] = useState<{ scope: string; files: MemoryWeightFile[]; selected: string } | null>(
    null,
  );
  const [filesLoading, setFilesLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MemoryEstimate | null>(null);
  const [resultSignature, setResultSignature] = useState("");
  const [sweep, setSweep] = useState<MemorySweep | null>(null);
  const [previousTotal, setPreviousTotal] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const mounted = useRef(true);
  const sequence = useRef(0);
  const notifiedFallback = useRef("");
  const latestRun = useRef<(auto?: boolean) => Promise<void>>(async () => {});

  const fileScope = [mode, source, repository, revision, localPath].join("\u0000");
  const scopedGroups = fileGroups?.scope === fileScope ? fileGroups : null;
  const weightGroups = scopedGroups?.files ?? [];
  const selectedWeightFile = scopedGroups?.selected ?? "";
  const selectedGroup = weightGroups.find((file) => file.id === selectedWeightFile) ?? null;
  const signature = [
    mode,
    source,
    repository,
    revision,
    localPath,
    context,
    batch,
    weightDtype,
    kvCacheDtype,
    gpu,
    engine,
    tensorParallel,
    batchedTokens,
    speculative,
    selectedWeightFile,
  ].join("\u0000");
  const stale = result !== null && signature !== resultSignature;
  const contextCeiling = Math.max(512, result?.maxTokens ?? 262144);
  const params = memoryParams(contextCeiling);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const payload: StoredParams = {
      mode,
      source,
      repository,
      revision,
      localPath,
      context,
      batch,
      weightDtype,
      kvCacheDtype,
      gpu,
      engine,
      tensorParallel,
      batchedTokens,
      speculative,
    };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage may be unavailable; the estimate still works.
    }
  });

  useEffect(() => {
    if (!result) return;
    if (signature === resultSignature) return;
    const ready = mode === "remote" ? /^[^/\s]+\/[^/\s]+$/.test(repository.trim()) : localPath.trim().length > 2;
    if (!ready) return;
    const timer = window.setTimeout(() => {
      void latestRun.current(true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [signature, resultSignature, result, mode, repository, localPath]);

  const sweepKey = [
    mode,
    source,
    repository,
    revision,
    engine,
    tensorParallel,
    weightDtype,
    kvCacheDtype,
    selectedWeightFile,
    Boolean(result),
  ].join("\u0000");

  useEffect(() => {
    if (!result) return;
    if (mode === "remote" && !/^[^/\s]+\/[^/\s]+$/.test(repository.trim())) return;
    if (mode === "local" && localPath.trim().length <= 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const tp = Number(tensorParallel) || 1;
      const call =
        mode === "local"
          ? modelMemorySweepLocal({
              path: localPath.trim(),
              batchSize: Number(batch) || 1,
              weightDtype,
              kvCacheDtype,
              engine,
              tensorParallel: tp,
            })
          : modelMemorySweep({
              source,
              repository: repository.trim(),
              revision: revision.trim(),
              ...(selectedGroup ? { weightFiles: selectedGroup.shards } : {}),
              batchSize: Number(batch) || 1,
              weightDtype,
              kvCacheDtype,
              engine,
              tensorParallel: tp,
            });
      void Promise.resolve(call)
        .then((next) => {
          if (!cancelled && mounted.current) setSweep(next);
        })
        .catch(() => {
          if (!cancelled && mounted.current) setSweep(null);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sweepKey]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => {
      if (mounted.current) setCopied(false);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const inlinePanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected) return;
    const element = inlinePanel.current;
    if (!element || element.offsetParent === null) return;
    const rect = element.getBoundingClientRect();
    if (rect.top > window.innerHeight - 96 || rect.bottom < 96) {
      element.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [selected]);

  const setParam = (key: ParamKey, next: string) => {
    if (key === "context") setContext(next);
    else if (key === "batch") setBatch(next);
    else if (key === "batchedTokens") setBatchedTokens(next);
    else if (key === "speculative") setSpeculative(next);
    else if (key === "gpu") setGpu(next);
    else setTensorParallel(next);
  };

  async function copySummary() {
    if (!result) return;
    const lines = [
      "显存估算 · " +
        (result.source === "local" ? result.repository : result.repository + " @ " + result.revision.slice(0, 12)),
      "单卡合计 " +
        (result.total / 1024 ** 3).toFixed(2) +
        " GiB（权重 " +
        (result.weights.bytes / 1024 ** 3).toFixed(2) +
        " / KV " +
        (result.kvCache.bytes / 1024 ** 3).toFixed(2) +
        " / 开销 " +
        (result.overhead.bytes / 1024 ** 3).toFixed(2) +
        "）",
      [result.engine, "TP " + (result.tensorParallel ?? 1), result.contextLength + " tokens", "批 " + result.batchSize]
        .filter(Boolean)
        .join(" · "),
      "推荐 " +
        (result.recommendedGpuMemory / 1024 ** 3).toFixed(2) +
        " GiB" +
        (result.fits === null ? "" : result.fits ? " · 可放入所选显存" : " · 超出所选显存"),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      if (mounted.current) setCopied(true);
    } catch {
      if (mounted.current) setError("无法写入剪贴板，请检查系统权限。");
    }
  }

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

  async function runEstimate(auto = false) {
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
    const read = (key: ParamKey, raw: string) => readParamInput(params[key], raw);
    const contextLength = read("context", context);
    const batchSize = read("batch", batch) ?? 1;
    const gpuMemory = read("gpu", gpu);
    const tp = read("tensorParallel", tensorParallel) ?? 1;
    const batched = read("batchedTokens", batchedTokens);
    const draft = read("speculative", speculative) ?? 0;
    if (
      contextLength === null ||
      batchSize === null ||
      gpuMemory === null ||
      tp === null ||
      batched === null ||
      draft === null
    ) {
      setError("请输入数字；留空表示跟随默认值。");
      return;
    }
    const pending = signature;
    const id = ++sequence.current;
    setBusy(true);
    if (!auto) setError("");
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
              engine,
              tensorParallel: tp,
              ...(batched !== undefined ? { maxNumBatchedTokens: batched } : {}),
              ...(draft > 0 ? { numSpeculativeTokens: draft } : {}),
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
              engine,
              tensorParallel: tp,
              ...(batched !== undefined ? { maxNumBatchedTokens: batched } : {}),
              ...(draft > 0 ? { numSpeculativeTokens: draft } : {}),
            });
      if (mounted.current && sequence.current === id) {
        if (next.fallback && notifiedFallback.current !== next.repository + next.revision) {
          notifiedFallback.current = next.repository + next.revision;
          toast.info("已切换到 HF-Mirror", "Hugging Face 无法访问，本次改用镜像读取元数据。");
        }
        setPreviousTotal(result?.total ?? null);
        setResult(next);
        setResultSignature(pending);
        setError("");
      }
    } catch (cause) {
      if (mounted.current && sequence.current === id) {
        if (auto) setError(formatError(cause));
        else {
          setResult(null);
          setResultSignature("");
          setError(formatError(cause));
        }
      }
    } finally {
      if (mounted.current && sequence.current === id) setBusy(false);
    }
  }

  // Keep the debounce timer pointed at the newest closure without re-arming it.
  useEffect(() => {
    latestRun.current = runEstimate;
  });

  // Keep the debounce timer pointed at the newest closure without re-arming it.
  useEffect(() => {
    latestRun.current = runEstimate;
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    void runEstimate(false);
  }

  function resetAll() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* reset still applies to this session */
    }
    setRepository("");
    setRevision("main");
    setContext("");
    setBatch("1");
    setGpu("");
    setEngine("vllm");
    setTensorParallel("1");
    setBatchedTokens("");
    setSpeculative("0");
    setWeightDtype("auto");
    setKvCacheDtype("auto");
    setResult(null);
    setResultSignature("");
    setSweep(null);
    setPreviousTotal(null);
    setSelected(null);
  }

  async function pickDirectory() {
    if (busy) return;
    try {
      const chosen = await openDialog({ directory: true, multiple: false, title: "选择本地模型目录" });
      if (mounted.current && typeof chosen === "string") {
        setLocalPath(chosen);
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
        help="只读取仓库清单或本地目录中的 config.json 与权重头部，不下载权重。按所选引擎与张量并行估算权重、KV 缓存与运行时开销；推荐显存按引擎的利用率计算（vLLM 90%、SGLang 88%）。"
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={resetAll} disabled={busy}>
              重置
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void runEstimate(false)}
              disabled={busy || (mode === "remote" ? !repository.trim() : !localPath.trim())}
            >
              {busy ? "正在读取…" : result || stale ? "重新估算" : "估算显存"}
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-3 @min-[52rem]/page:grid-cols-[17rem_minmax(0,1fr)] @min-[77rem]/page:grid-cols-[17rem_minmax(0,1fr)_19.75rem]">
        <form id="memory-form" onSubmit={submit} aria-label="显存估算参数" className="flex min-w-0 flex-col gap-2.5">
          <Card as="section" className="border-border/70 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold">模型</h2>
              <span className="text-muted-foreground text-[10.5px]">{mode === "remote" ? "远程仓库" : "只读扫描"}</span>
            </div>
            {mode === "remote" ? (
              <>
                <div className="mb-1.5 grid grid-cols-2 gap-2">
                  <Field label="来源">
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
                  <Field label="版本">
                    <Input
                      value={revision}
                      disabled={busy}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setRevision(event.target.value)}
                      className="font-mono text-xs"
                    />
                  </Field>
                </div>
                <Field label="模型仓库" className="mb-1.5">
                  <Input
                    value={repository}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="组织/仓库"
                    onChange={(event) => setRepository(event.target.value)}
                    className="font-mono text-xs"
                  />
                </Field>
                <div className="flex items-end gap-1.5">
                  <Field label="权重文件" className="min-w-0 flex-1">
                    <NativeSelect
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
                          {file.label}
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
                    读取
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Field label="来源" className="mb-1.5">
                  <NativeSelect
                    value={mode}
                    disabled={busy}
                    onChange={(event) => {
                      setMode(event.target.value as "remote" | "local");
                      setResult(null);
                      setSweep(null);
                      setSelected(null);
                    }}
                  >
                    <NativeSelectOption value="local">本地目录</NativeSelectOption>
                    <NativeSelectOption value="remote">远程仓库</NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field label="本地目录" className="mb-1.5">
                  <Input
                    value={localPath}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="如 D:\\models\\Qwen3-8B"
                    onChange={(event) => setLocalPath(event.target.value)}
                    className="font-mono text-xs"
                  />
                </Field>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={busy}
                  onClick={() => void pickDirectory()}
                >
                  选择目录
                </Button>
                <p className="text-muted-foreground mt-1 text-[10.5px] leading-4">
                  同一个目录只放一套权重：Safetensors 与 GGUF 混放会直接报错，需要分开目录。
                </p>
              </>
            )}
            {mode === "remote" && (
              <Button
                type="button"
                variant="link"
                size="bare"
                className="text-muted-foreground hover:text-foreground mt-1 text-[10.5px]"
                onClick={() => {
                  setMode("local");
                  setResult(null);
                }}
              >
                改用本地目录
              </Button>
            )}
          </Card>

          <Card as="section" className="border-border/70 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold">部署</h2>
              <span className="text-muted-foreground text-[10.5px]">
                {engine === "sglang" ? "SGLang 状态池" : "vLLM 分页缓存"}
              </span>
            </div>
            <Field label="推理引擎" className="mb-2">
              <NativeSelect
                value={engine}
                disabled={busy}
                onChange={(event) => setEngine(event.target.value as InferenceEngine)}
              >
                <NativeSelectOption value="vllm">vLLM</NativeSelectOption>
                <NativeSelectOption value="sglang">SGLang</NativeSelectOption>
              </NativeSelect>
            </Field>
            <MemoryNumberField
              param={params.gpu}
              value={gpu}
              onChange={(next) => setParam("gpu", next)}
              disabled={busy}
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {params.gpu.presets?.map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={gpu === String(preset)}
                  disabled={busy}
                  onClick={() => setGpu(gpu === String(preset) ? "" : String(preset))}
                  className={cn(
                    toggleVariants({ variant: "default", size: "default" }),
                    "data-pressed:border-primary/40 data-pressed:bg-primary/10 h-5 gap-0 px-1.5 text-[10.5px] font-normal tabular-nums",
                    gpu === String(preset)
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {preset}G
                </Button>
              ))}
            </div>
            <div className="mt-2.5">
              <MemoryNumberField
                param={params.tensorParallel}
                value={tensorParallel}
                onChange={(next) => setParam("tensorParallel", next)}
                disabled={busy}
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {params.tensorParallel.presets?.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={tensorParallel === String(preset)}
                    disabled={busy}
                    onClick={() => setTensorParallel(String(preset))}
                    className={cn(
                      toggleVariants({ variant: "default", size: "default" }),
                      "data-pressed:border-primary/40 data-pressed:bg-primary/10 h-5 gap-0 px-1.5 text-[10.5px] font-normal tabular-nums",
                      tensorParallel === String(preset)
                        ? "border-primary/40 bg-primary/10 text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    TP {preset}
                  </Button>
                ))}
              </div>
            </div>
          </Card>

          <Card as="section" className="border-border/70 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold">负载</h2>
            </div>
            <div className="space-y-2.5">
              <div>
                <MemoryNumberField
                  param={params.context}
                  value={context}
                  onChange={(next) => setParam("context", next)}
                  disabled={busy}
                  hint={result?.maxTokens ? undefined : "模型未声明上限，按 262,144 处理"}
                />
                <div className="mt-1.5 flex gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setContext(String(params.context.max))}
                    className="text-muted-foreground h-5 gap-0 px-1.5 text-[10.5px] font-normal"
                  >
                    用满
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setContext("")}
                    className="text-muted-foreground h-5 gap-0 px-1.5 text-[10.5px] font-normal"
                  >
                    用默认
                  </Button>
                </div>
              </div>
              <MemoryNumberField
                param={params.batch}
                value={batch}
                onChange={(next) => setParam("batch", next)}
                disabled={busy}
              />
              <MemoryNumberField
                param={params.batchedTokens}
                value={batchedTokens}
                onChange={(next) => setParam("batchedTokens", next)}
                disabled={busy}
              />
              <MemoryNumberField
                param={params.speculative}
                value={speculative}
                onChange={(next) => setParam("speculative", next)}
                disabled={busy}
              />
            </div>
            <details className="border-border/70 mt-2.5 rounded-md border px-2 py-1.5">
              <summary className="text-muted-foreground cursor-pointer text-[11px]">精度与图像</summary>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Field label="权重精度">
                  <NativeSelect
                    value={weightDtype}
                    disabled={busy}
                    onChange={(event) => setWeightDtype(event.target.value as WeightDtype)}
                  >
                    <NativeSelectOption value="auto">自动</NativeSelectOption>
                    <NativeSelectOption value="bf16">BF16</NativeSelectOption>
                    <NativeSelectOption value="fp16">FP16</NativeSelectOption>
                    <NativeSelectOption value="fp32">FP32</NativeSelectOption>
                  </NativeSelect>
                </Field>
                <Field label="KV 精度">
                  <NativeSelect
                    value={kvCacheDtype}
                    disabled={busy}
                    onChange={(event) => setKvCacheDtype(event.target.value as KvCacheDtype)}
                  >
                    <NativeSelectOption value="auto">跟随模型</NativeSelectOption>
                    <NativeSelectOption value="bf16">BF16</NativeSelectOption>
                    <NativeSelectOption value="fp16">FP16</NativeSelectOption>
                    <NativeSelectOption value="fp8">FP8</NativeSelectOption>
                  </NativeSelect>
                </Field>
              </div>
            </details>
          </Card>
        </form>

        <div className="@container/result flex min-w-0 flex-col gap-3">
          {error && (
            <Alert variant="destructive">
              <AlertDescription className="space-y-1">
                <p>{error}</p>
                {/429|限流|too many requests/i.test(error) && (
                  <p className="text-xs">
                    触发了源站限流。元数据已缓存 10 分钟，稍后改任一参数会自动重试；也可先切到 HF-Mirror。
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}
          {!result &&
            !error &&
            (busy ? (
              <Card
                as="div"
                className="border-border/70 flex flex-col items-center justify-center gap-2 px-6 py-14 text-center"
              >
                <svg width={96} height={96} viewBox="0 0 96 96" aria-hidden="true">
                  <circle cx={48} cy={48} r={34} fill="none" stroke="var(--muted)" strokeWidth={12} />
                  <circle
                    cx={48}
                    cy={48}
                    r={34}
                    fill="none"
                    stroke="var(--border)"
                    strokeWidth={12}
                    strokeDasharray="3 7"
                  />
                </svg>
                <p className="text-[13px] font-semibold">正在读取元数据…</p>
                <p className="text-muted-foreground max-w-[38ch] text-xs leading-5">
                  估算后显示单卡合计、构成与上下文曲线。
                </p>
              </Card>
            ) : (
              <EmptyState
                className="py-10"
                illustration={<DrawerArt className="w-[160px]" />}
                title={STATE_COPY.empty.title}
                description="填模型仓库或选本地目录并估算，这里显示显存构成。"
                quote={STATE_COPY.empty.quote}
                quoteBy={STATE_COPY.empty.quoteBy}
              />
            ))}
          {result && (
            <MemoryResult
              estimate={result}
              sweep={sweep}
              previousTotal={previousTotal}
              stale={stale}
              selected={selected}
              onSelect={(key) => setSelected(selected === key ? null : key)}
              onCopy={() => void copySummary()}
              copied={copied}
            />
          )}
          <div ref={inlinePanel} className="flex flex-col gap-3 @min-[77rem]/page:hidden">
            <MemoryExplainPanel estimate={result} selected={selected} onClose={() => setSelected(null)} />
          </div>
        </div>

        <aside className="sticky top-2 hidden flex-col gap-3 @min-[77rem]/page:flex">
          <MemoryExplainPanel estimate={result} selected={selected} onClose={() => setSelected(null)} />
        </aside>
      </div>
    </PageShell>
  );
}
