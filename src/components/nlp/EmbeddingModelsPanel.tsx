import { StaggerList } from "@/components/layout/motion";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { EmbeddingConfig } from "@/lib/nlp-embedding";
import {
  labTaskProgress as onProgress,
  runEmbeddingLabTask as run,
  setLabTaskDetail as setDetail,
} from "@/lib/nlp-embedding-experiments";
import {
  downloadEmbeddingModel,
  getEmbeddingModelOptions,
  importEmbeddingModel,
  refreshEmbeddingCache,
  unloadEmbeddingSession,
  useEmbeddingSession,
  verifyEmbeddingModel,
  type EmbeddingCache,
  type useEmbeddingModels,
} from "@/lib/nlp-embedding-models";
import { Download, RefreshCw, Trash2 } from "@/components/ui/fluent-icons";
import { EmbeddingHubDialog } from "./EmbeddingHubDialog";
import { useState } from "react";
import { Progress } from "@/components/ui/progress";
import { useEmbeddingLabTask } from "@/lib/nlp-embedding-experiments";
import { Card } from "@/components/ui/card";

interface EmbeddingModelsPanelProps {
  assetMode?: boolean;
  cache: ReturnType<typeof useEmbeddingModels>;
  source: EmbeddingConfig["source"];
  effectiveModel: string;
  desktop: boolean;
  locked: boolean;
  onSourceChange: (source: EmbeddingConfig["source"]) => void;
  onModelChange: (model: string) => void;
  onError: (message: string) => void;
  onDelete: (model: EmbeddingCache) => void;
}

export function EmbeddingModelsPanel({
  assetMode = false,
  cache,
  source,
  effectiveModel,
  desktop,
  locked,
  onSourceChange,
  onModelChange,
  onError,
  onDelete,
}: EmbeddingModelsPanelProps) {
  const session = useEmbeddingSession();
  const task = useEmbeddingLabTask();
  const [activeModel, setActiveModel] = useState("");
  const models = getEmbeddingModelOptions(cache.models);
  const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";
  return (
    <section className="embedding-model-panel space-y-3" aria-label="Embedding 模型管理">
      <h2 className="text-sm font-semibold">模型与缓存</h2>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="min-w-56 space-y-2 text-xs">
          模型下载源
          <NativeSelect
            className={selectClass}
            aria-label="模型下载源"
            value={source}
            disabled={locked}
            onChange={(e) => onSourceChange(e.target.value as EmbeddingConfig["source"])}
          >
            <NativeSelectOption value="hf-mirror">hf-mirror.com</NativeSelectOption>
            <NativeSelectOption value="huggingface">huggingface.co</NativeSelectOption>
          </NativeSelect>
        </label>
        <Button
          variant="outline"
          disabled={!desktop || locked || cache.loading}
          onClick={() => {
            void refreshEmbeddingCache(true).catch((e) => onError(String(e)));
          }}
        >
          <RefreshCw className="size-4" />
          校验并刷新缓存
        </Button>
      </div>
      <Card as="div" className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm">
          内存模型：{session.model ?? "未加载"}
          {session.busy ? " · 推理中" : session.model ? " · 空闲 5 分钟后释放" : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          <EmbeddingHubDialog disabled={!desktop || locked} source={source} />
          <Button
            variant="outline"
            disabled={!session.model || session.busy}
            onClick={() => {
              try {
                unloadEmbeddingSession();
              } catch (e) {
                onError(String(e));
              }
            }}
          >
            释放内存模型
          </Button>
          <Button
            disabled={!desktop || locked}
            onClick={() => {
              void run(async (signal) => {
                const imported = await importEmbeddingModel(signal, setDetail);
                if (imported) setDetail(`已导入本地模型：${imported.descriptor?.label ?? imported.model}`);
              });
            }}
          >
            导入本地模型包
          </Button>
        </div>
      </Card>
      <details className="rounded-xl border p-4 text-xs">
        <summary className="cursor-pointer font-medium">本地模型包格式与适用条件</summary>
        <p className="mt-3">
          选择本地目录，应用复制已验证文件到共享缓存。支持自含的 BERT / XLM-R ONNX q8 模型；外部权重和自定义代码不适用。
        </p>
        <p className="mt-2 font-mono">
          embedding-model.json、config.json、tokenizer.json、tokenizer_config.json、onnx/model_quantized.onnx
        </p>
        <p className="mt-2">
          embedding-model.json 需要 schemaVersion=1、label、dimensions、maxTokens、pooling（mean / cls）、queryPrefix 和
          passagePrefix。维度为 2–4096，前缀必须符合模型训练约定。
        </p>
      </details>
      <StaggerList className="responsive-cards">
        {models.map((m) => {
          const entry = cache.models.find((c) => c.model === m.id);
          return (
            <Card as="article" key={m.id} className="h-full space-y-3 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold">{m.label}</h2>
                  <p className="text-muted-foreground mt-1 font-mono text-xs break-all">{m.hub?.repository ?? m.id}</p>
                </div>
                <span className="bg-muted shrink-0 rounded-md px-2 py-1 text-xs">
                  {entry?.ready
                    ? "已缓存 · 可离线"
                    : entry?.files_verified
                      ? "已缓存 · 待验证"
                      : entry?.bytes
                        ? "缓存不完整"
                        : "未下载"}
                </span>
              </div>
              {entry?.error && (
                <p role="alert" className="text-destructive text-xs">
                  {entry.error}
                </p>
              )}
              <dl className="responsive-metrics text-xs">
                <div>
                  <dt className="text-muted-foreground">向量维度</dt>
                  <dd className="mt-1 font-mono">{m.dimensions}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">单条 Token 上限</dt>
                  <dd className="mt-1 font-mono">{m.maxTokens}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">磁盘占用</dt>
                  <dd className="mt-1 font-mono">{((entry?.bytes ?? 0) / 1048576).toFixed(1)} MiB</dd>
                </div>
              </dl>
              <p className="text-muted-foreground text-xs">
                {m.local
                  ? `${"backend" in m.protocol ? `${m.protocol.backend} · CPU` : "ONNX q8"} · ${m.pooling} Pooling · Query 前缀 ${m.queryPrefix || "无"} · 语料前缀 ${m.passagePrefix || "无"}`
                  : m.prefix
                    ? "中英文检索；Query 自动添加 query:，语料添加 passage:。"
                    : "适用于英语语料，不添加任务前缀。"}
              </p>
              <div className="flex flex-wrap gap-2">
                {entry?.ready && !assetMode && (
                  <Button
                    size="sm"
                    variant={effectiveModel === m.id ? "secondary" : "outline"}
                    disabled={locked}
                    aria-pressed={effectiveModel === m.id}
                    onClick={() => onModelChange(m.id)}
                  >
                    {effectiveModel === m.id ? "当前建库模型" : "用于建库"}
                  </Button>
                )}
                <Button
                  disabled={!desktop || locked || cache.loading}
                  onClick={() => {
                    setActiveModel(m.id);
                    void run(async (signal) => {
                      if (m.local) await verifyEmbeddingModel(m.id, signal, onProgress);
                      else await downloadEmbeddingModel(m.id, source, signal, onProgress);
                      signal.throwIfAborted();
                      setDetail(`${m.label} 缓存已就绪`);
                    });
                  }}
                >
                  <Download className="size-4" />
                  {m.local || entry?.ready ? "校验模型" : entry?.bytes ? "补全模型缓存" : "下载到本地"}
                </Button>
                <Button
                  variant="outline"
                  disabled={locked || !entry?.bytes}
                  aria-label={`删除 ${m.id} 缓存`}
                  onClick={() => {
                    void run(async (signal) => {
                      const entries = await refreshEmbeddingCache(true);
                      signal.throwIfAborted();
                      const plan = entries.find((c) => c.model === m.id);
                      if (plan?.bytes) onDelete(plan);
                      setDetail("");
                    });
                  }}
                >
                  <Trash2 className="size-4" />
                  删除缓存
                </Button>
              </div>
              <div className="min-h-10 space-y-1 text-xs" aria-live="polite">
                {activeModel === m.id && (
                  <>
                    <p className={task.error ? "text-destructive" : "text-muted-foreground"}>
                      {task.error || task.detail}
                    </p>
                    <Progress
                      aria-label={`${m.label} 缓存进度`}
                      value={task.running ? task.progress : entry?.ready ? 1 : 0}
                      max={1}
                    />
                  </>
                )}
              </div>
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">版本与缓存文件</summary>
                <p className="mt-2 break-all">固定版本：{m.revision}</p>
                {m.hub && (
                  <p className="mt-2 break-all">
                    HF 提交：{m.hub.revision} · {m.hub.weightFile}
                  </p>
                )}
                <p className="mt-2 break-all">{entry?.directory ?? "等待桌面缓存信息"}</p>
                <ul className="mt-2 space-y-1">
                  {entry?.files.map((f) => (
                    <li key={f} className="break-all">
                      {f}
                    </li>
                  ))}
                </ul>
              </details>
            </Card>
          );
        })}
      </StaggerList>
      {cache.models
        .filter((entry) => !entry.descriptor && entry.error && !models.some((model) => model.id === entry.model))
        .map((entry) => (
          <Alert key={entry.model} variant="destructive">
            <AlertDescription>
              {entry.model} · {entry.error}。请重新导入原模型包修复登记。
            </AlertDescription>
          </Alert>
        ))}
      <p className="text-muted-foreground text-xs">
        首次下载权重：E5 约 118 MB，MiniLM 约 23 MB。文本对比和此实验室共用设置中的 NLP
        缓存目录。模型下载使用应用网络代理。
      </p>
    </section>
  );
}
