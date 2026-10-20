import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import {
  DataGridCaption,
  DataGridCell,
  DataGridHead,
  DataGridHeader,
  DataGridRow,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { HelpTooltip } from "@/components/ui/tooltip";
import { downloadBlob } from "@/lib/browser-download";
import { EMBEDDING_MODELS, nearestAlignment, vectorMetrics, type EmbeddingConfig } from "@/lib/nlp-embedding";
import { cancelEmbedding, startEmbedding, useEmbeddingTask } from "@/lib/nlp-embedding-client";
import { getEmbeddingModelOptions, useEmbeddingModels, useEmbeddingOwner } from "@/lib/nlp-embedding-models";
import { useNlpResource } from "@/lib/nlp-resources";
import { useMemo, useState } from "react";

export function EmbeddingComparison({ left, right }: { left: string; right: string }) {
  const task = useEmbeddingTask();
  const cache = useEmbeddingModels();
  const owner = useEmbeddingOwner();
  const [config, setConfig] = useState<EmbeddingConfig>(() =>
    task.input?.config
      ? { ...task.input.config, executionDevice: task.input.config.executionDevice ?? "CPU", offline: true }
      : {
          model: EMBEDDING_MODELS[0].id,
          source: "hf-mirror",
          mode: "symmetric",
          units: "document",
          allowTruncation: false,
          offline: true,
          executionDevice: "CPU",
        },
  );
  const [threshold, setThreshold] = useState(0.8);
  const [pair, setPair] = useState<[number, number]>([0, 0]);
  const result = task.result;
  const fresh =
    task.input?.left === left &&
    task.input?.right === right &&
    JSON.stringify({ ...task.input?.config, executionDevice: task.input?.config.executionDevice ?? "CPU" }) ===
      JSON.stringify(config);
  const alignment = useMemo(() => (result ? nearestAlignment(result.matrix, threshold) : null), [result, threshold]);
  useNlpResource({
    source: "语义表征实验 JSON",
    kind: "json",
    filename: "embedding-experiment.json",
    enabled: !!result,
    description: fresh ? "向量、实际编码、模型版本与双向覆盖" : "上一份实验快照（输入或参数已变化）",
    getText: () =>
      result
        ? JSON.stringify({ ...result, original: task.input, alignmentThreshold: threshold, alignment }, null, 2)
        : "",
  });
  const a = result?.left[pair[0]] ?? result?.left[0],
    b = result?.right[pair[1]] ?? result?.right[0];
  const metrics = a && b ? vectorMetrics(a.vector, b.vector) : null;
  const running = task.status === "running";
  const cachedModels = getEmbeddingModelOptions(cache.models).filter((m) =>
    cache.models.some((c) => c.model === m.id && c.ready),
  );
  const selectedModel = cachedModels.find((m) => m.id === config.model);
  const supportsGgufGpu =
    !!selectedModel && "backend" in selectedModel.protocol && selectedModel.protocol.backend === "gguf";
  const modelReady = cachedModels.some((m) => m.id === config.model);
  const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";
  return (
    <section className="min-w-0 space-y-4" aria-label="本地语义表征实验">
      <div className="bg-card space-y-4 rounded-xl border p-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-medium">本地 embedding · 语义表征</h2>
              <HelpTooltip label="模型输入与截断范围">
                {selectedModel
                  ? `${selectedModel.maxTokens} Tokens / 条，${selectedModel.pooling} Pooling。对称模式使用 Query 前缀；检索模式 A 使用 Query 前缀、B 使用语料前缀。`
                  : "请先选择已缓存模型。"}
              </HelpTooltip>
            </div>
            <HelpTooltip label="语义分数的含义">
              比较向量方向与逐行语义对应关系。结果取决于模型及任务前缀，分数不是判断同义、事实一致或蕴含关系的概率。
            </HelpTooltip>
          </div>
        </div>
        <div className="responsive-fields">
          <label className="space-y-1 text-xs">
            Embedding 模型
            <NativeSelect
              className={selectClass}
              aria-label="Embedding 模型"
              value={config.model}
              disabled={running}
              onChange={(e) => setConfig({ ...config, model: e.target.value })}
            >
              {!modelReady && <NativeSelectOption value={config.model}>请选择已缓存模型</NativeSelectOption>}
              {cachedModels.map((model) => (
                <NativeSelectOption key={model.id} value={model.id}>
                  {model.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label className="space-y-1 text-xs">
            实验任务
            <NativeSelect
              className={selectClass}
              aria-label="Embedding 任务"
              value={config.mode}
              disabled={running}
              onChange={(e) => setConfig({ ...config, mode: e.target.value as EmbeddingConfig["mode"] })}
            >
              <NativeSelectOption value="symmetric">对称文本相似度</NativeSelectOption>
              <NativeSelectOption value="retrieval">检索：A 查询 / B 文档</NativeSelectOption>
            </NativeSelect>
          </label>
          <label className="space-y-1 text-xs">
            比较单位
            <NativeSelect
              className={selectClass}
              aria-label="Embedding 比较单位"
              value={config.units}
              disabled={running}
              onChange={(e) => setConfig({ ...config, units: e.target.value as EmbeddingConfig["units"] })}
            >
              <NativeSelectOption value="document">每侧完整文本</NativeSelectOption>
              <NativeSelectOption value="lines">每个非空行 · 最大 32 × 32</NativeSelectOption>
            </NativeSelect>
          </label>
        </div>

        {supportsGgufGpu && (
          <label className="block max-w-sm space-y-1 text-xs">
            GGUF 推理设备
            <NativeSelect
              className={selectClass}
              aria-label="GGUF 推理设备"
              value={config.executionDevice ?? "CPU"}
              disabled={running}
              onChange={(e) => setConfig({ ...config, executionDevice: e.target.value as "CPU" | "GPU" })}
            >
              <NativeSelectOption value="CPU">CPU</NativeSelectOption>
              <NativeSelectOption value="GPU">GPU · Vulkan</NativeSelectOption>
            </NativeSelect>
          </label>
        )}

        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex items-center gap-2">
            <Checkbox
              checked={config.allowTruncation}
              disabled={running}
              onCheckedChange={(e) => setConfig({ ...config, allowTruncation: e === true })}
            />
            允许超长输入截断并记录
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={running || !!owner || !modelReady || !left.trim() || !right.trim()}
            onClick={() => {
              setPair([0, 0]);
              void startEmbedding(left, right, config);
            }}
          >
            计算本地语义表征
          </Button>
          {running && (
            <Button variant="outline" onClick={cancelEmbedding}>
              取消推理
            </Button>
          )}
          <span role="status" className="text-muted-foreground text-xs">
            {task.detail}
          </span>
        </div>
        {running && task.progress !== undefined && (
          <Progress aria-label="Embedding 进度" value={task.progress} max={1} className="h-2 w-full" />
        )}
        <p className="text-muted-foreground text-xs">
          仅使用 Embedding 实验室中的完整缓存，文本在本机推理。
          {!modelReady && "请先在侧栏的 Embedding 实验室中下载模型，再从此处选择。"}
          {owner && !running && `当前任务：${owner}。`}
        </p>
        {cache.error && (
          <p role="alert" className="text-destructive text-xs">
            {cache.error}
          </p>
        )}
      </div>
      {task.error && (
        <Alert variant="destructive">
          <AlertDescription>{task.error}</AlertDescription>
        </Alert>
      )}
      {task.input && !fresh && (
        <Alert>
          <AlertDescription>
            输入或参数已变化。下方内容属于上一份实验快照，重新计算后才对应当前两侧文本。
          </AlertDescription>
        </Alert>
      )}
      {result && alignment && metrics && a && b && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-medium">
              语义相似矩阵 · A {result.left.length} × B {result.right.length}
            </h3>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const blob = new Blob(
                  [
                    JSON.stringify(
                      { ...result, original: task.input, alignmentThreshold: threshold, alignment },
                      null,
                      2,
                    ),
                  ],
                  { type: "application/json" },
                );
                downloadBlob(blob, "embedding-experiment.json");
              }}
            >
              导出向量与实验 JSON
            </Button>
          </div>
          <DataGridScrollRegion label="逐行余弦相似度，可横向滚动" axis="horizontal" className="rounded-lg border">
            <DataGridRecords
              unwrapped
              aria-label="逐行余弦相似度"
              className="w-full text-xs"
              records={result.matrix.map((row, i) => {
                return {
                  id: String(i),
                  cells: [
                    <DataGridHead scope="row" className="h-auto p-2">
                      A{result.left[i].index + 1}
                    </DataGridHead>,
                    ...row.map((score, j) => (
                      <DataGridCell key={j} className="p-1">
                        <Button
                          variant="ghost"
                          size="bare"
                          aria-label={`比较 A${result.left[i].index + 1} 与 B${result.right[j].index + 1}，余弦 ${score.toFixed(4)}`}
                          onClick={() => setPair([i, j])}
                          className={`w-full rounded border px-2 py-2 font-mono ${i === pair[0] && j === pair[1] ? "ring-2 ring-current" : ""}`}
                          style={{ background: `rgba(128,128,128,${0.05 + (score + 1) * 0.2})` }}
                        >
                          {score.toFixed(3)}
                        </Button>
                      </DataGridCell>
                    )),
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                };
              })}
              header={
                <>
                  <DataGridCaption className="sr-only">逐行余弦相似度，点击单元格检查对应文本</DataGridCaption>
                  <DataGridHeader>
                    <DataGridRow>
                      <DataGridHead scope="col" className="p-2">
                        A / B
                      </DataGridHead>
                      {result.right.map((row, j) => (
                        <DataGridHead scope="col" key={j} className="p-2">
                          B{row.index + 1}
                        </DataGridHead>
                      ))}
                    </DataGridRow>
                  </DataGridHeader>
                </>
              }
            />
          </DataGridScrollRegion>
          <div className="responsive-metrics">
            {[
              ["Cosine similarity", metrics.cosine.toFixed(6)],
              ["L2 距离", metrics.euclidean.toFixed(6)],
              ["夹角（度）", metrics.angleDegrees.toFixed(3)],
            ].map(([label, value]) => (
              <div key={label} className="bg-card rounded-lg border p-4">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-2 font-mono text-xl">{value}</p>
              </div>
            ))}
          </div>
          <div className="responsive-cards">
            {[
              ["A", a],
              ["B", b],
            ].map(([label, unit]) => {
              const row = unit as typeof a;
              return (
                <div key={label as string} className="min-w-0 rounded-lg border p-3">
                  <p className="mb-2 text-xs">
                    {label as string}
                    {row.index + 1} · {row.usedTokens} / {row.tokens} Tokens
                    {row.tokens > row.usedTokens ? " · 已截断" : ""}
                  </p>
                  <pre className="max-h-48 overflow-auto text-xs break-words whitespace-pre-wrap">{row.text}</pre>
                  <details className="mt-3 text-xs">
                    <summary className="cursor-pointer">实际模型输入与 Token IDs</summary>
                    <p className="text-muted-foreground mt-2">
                      包含任务前缀与特殊 Token，已去掉 padding；预算 {result.effectiveMaxTokens}，从右侧截断。
                    </p>
                    <pre className="mt-2 max-h-40 overflow-auto break-words whitespace-pre-wrap">{row.encodedText}</pre>
                    <pre className="mt-2 max-h-28 overflow-auto break-words whitespace-pre-wrap">
                      {JSON.stringify(row.inputIds)}
                    </pre>
                  </details>
                </div>
              );
            })}
          </div>
          <div className="bg-card space-y-3 rounded-lg border p-4">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              最近邻覆盖阈值
              <Input
                aria-label="语义覆盖阈值"
                type="number"
                step="0.01"
                min="-1"
                max="1"
                value={threshold}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value) && value >= -1 && value <= 1) setThreshold(value);
                }}
                className="bg-background w-24 rounded border px-2 py-1"
              />
            </label>
            <p className="text-sm">
              A → B 覆盖 {(alignment.leftCoverage * 100).toFixed(1)}% · B → A 覆盖{" "}
              {(alignment.rightCoverage * 100).toFixed(1)}%
            </p>
            <p className="text-muted-foreground text-xs">
              逐条取另一侧最高余弦值，达到阈值即计覆盖；允许多个样本指向同一个最近邻，不是一对一对齐，也不是事实保留率。请用标注样本校准阈值。
            </p>
            <details>
              <summary className="cursor-pointer text-sm">查看最近邻对应与模型记录</summary>
              <pre className="mt-2 max-h-64 overflow-auto text-xs whitespace-pre-wrap">
                {JSON.stringify(
                  {
                    model: result.config.model,
                    revision: result.revision,
                    runtime: result.runtime,
                    batchSize: result.batchSize,
                    inferenceMs: result.inferenceMs,
                    leftPrefix: result.leftPrefix,
                    rightPrefix: result.rightPrefix,
                    alignment,
                  },
                  null,
                  2,
                )}
              </pre>
            </details>
          </div>
        </>
      )}
    </section>
  );
}
