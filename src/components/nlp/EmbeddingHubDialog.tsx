import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import { downloadEmbeddingHub, inspectEmbeddingHub, type EmbeddingHubPreview } from "@/lib/nlp-embedding-hub";
import {
  cancelEmbeddingLabTask,
  labTaskProgress,
  runEmbeddingLabTask,
  setLabTaskDetail,
  useEmbeddingLabTask,
} from "@/lib/nlp-embedding-experiments";
import type { EmbeddingConfig } from "@/lib/nlp-embedding";

export function EmbeddingHubDialog({ disabled, source }: { disabled: boolean; source: EmbeddingConfig["source"] }) {
  const [open, setOpen] = useState(false);
  const [repository, setRepository] = useState("");
  const [revision, setRevision] = useState("main");
  const [weightFile, setWeightFile] = useState("");
  const [plan, setPlan] = useState<{ preview: EmbeddingHubPreview; source: string } | null>(null);
  const [pooling, setPooling] = useState("");
  const [maxTokens, setMaxTokens] = useState("");
  const [queryPrefix, setQueryPrefix] = useState("");
  const [passagePrefix, setPassagePrefix] = useState("");
  const task = useEmbeddingLabTask();
  const preview = plan?.source === source ? plan.preview : null;
  const nativePreview = !!preview && preview.backend !== "wasm";
  const max = Number(maxTokens);
  const valid =
    !!preview &&
    ["mean", "cls", ...(nativePreview ? ["last"] : [])].includes(pooling) &&
    Number.isInteger(max) &&
    max >= 8 &&
    max <= preview.maxTokens &&
    new TextEncoder().encode(queryPrefix).length <= 512 &&
    new TextEncoder().encode(passagePrefix).length <= 512;
  return (
    <Dialog open={open} onOpenChange={setOpen} busy={task.running}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          从 Hugging Face 添加
        </Button>
      </DialogTrigger>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>添加 Hugging Face 模型</DialogTitle>
          <DialogDescription>公开仓库 · ONNX、PyTorch、Safetensors、GGUF · 支持分片权重</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="responsive-fields">
            <label className="space-y-1 text-xs">
              模型仓库
              <Input
                aria-label="HF 模型仓库"
                value={repository}
                disabled={task.running}
                onChange={(e) => {
                  setRepository(e.target.value);
                  setPlan(null);
                }}
                placeholder="组织/模型名，或 HF 模型主页链接"
              />
            </label>
            <label className="space-y-1 text-xs">
              分支 / 标签 / SHA
              <Input
                aria-label="HF 模型版本"
                value={revision}
                disabled={task.running}
                onChange={(e) => {
                  setRevision(e.target.value);
                  setPlan(null);
                }}
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs">
            权重文件路径（可选）
            <Input
              aria-label="HF 权重文件"
              value={weightFile}
              disabled={task.running}
              onChange={(e) => {
                setWeightFile(e.target.value);
                setPlan(null);
              }}
              placeholder="留空自动选择；GGUF 可指定仓库内的量化文件路径"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              disabled={disabled || task.running || !repository.trim() || !revision.trim()}
              onClick={() => {
                setPlan(null);
                void runEmbeddingLabTask(async (signal) => {
                  const value = await inspectEmbeddingHub(
                    repository.trim(),
                    revision.trim(),
                    source,
                    signal,
                    labTaskProgress,
                    weightFile,
                  );
                  setPlan({ preview: value, source });
                  setPooling(value.pooling ?? "");
                  setMaxTokens(String(value.maxTokens));
                  setQueryPrefix(value.queryPrefix);
                  setPassagePrefix(value.passagePrefix);
                  setLabTaskDetail("仓库检查完成，请核对编码参数后下载。");
                });
              }}
            >
              检查仓库
            </Button>
            <span className="text-muted-foreground text-xs">
              下载源：{source === "huggingface" ? "huggingface.co" : "hf-mirror.com"}
            </span>
          </div>
          {preview && (
            <div className="space-y-3 rounded-lg border p-3">
              <p className="text-sm font-medium break-all">
                {preview.repository} · {preview.dimensions} 维
              </p>
              <p className="text-muted-foreground text-xs break-all">提交：{preview.revision}</p>
              <p className="text-muted-foreground text-xs break-all">
                {preview.weightFile} ·{" "}
                {preview.weightBytes === null
                  ? "仓库未提供权重大小，下载时校验（单文件上限 64 GiB）"
                  : `${(preview.weightBytes / 1048576).toFixed(1)} MiB`}
              </p>
              {preview.warnings.map((warning) => (
                <p key={warning} className="text-muted-foreground text-xs">
                  {warning}
                </p>
              ))}
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium">编码参数</span>
                <HelpTooltip label="HF 模型编码参数说明">
                  Pooling 与任务前缀需符合模型卡的训练约定；前缀保留末尾空格，留空表示不添加。Token 上限包含前缀和特殊
                  Token。下载后会做本地推理验证，通过后才能用于实验。
                </HelpTooltip>
              </div>
              <div className="responsive-fields">
                <label className="space-y-1 text-xs">
                  Pooling
                  <NativeSelect
                    aria-label="HF Pooling"
                    className="bg-background block w-full rounded-md border p-2"
                    value={pooling}
                    disabled={task.running}
                    onChange={(e) => setPooling(e.target.value)}
                  >
                    <NativeSelectOption value="">按模型卡选择</NativeSelectOption>
                    <NativeSelectOption value="mean">mean · 平均池化</NativeSelectOption>
                    <NativeSelectOption value="cls">cls · 起始 Token</NativeSelectOption>
                    {nativePreview && <NativeSelectOption value="last">last · 末尾 Token</NativeSelectOption>}
                  </NativeSelect>
                </label>
                <label className="space-y-1 text-xs">
                  Token 上限（8–{preview.maxTokens}）
                  <Input
                    aria-label="HF Token 上限"
                    type="number"
                    min={8}
                    max={preview.maxTokens}
                    value={maxTokens}
                    disabled={task.running}
                    onChange={(e) => setMaxTokens(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-xs">
                  Query 前缀
                  <Input
                    aria-label="HF Query 前缀"
                    value={queryPrefix}
                    disabled={task.running}
                    onChange={(e) => setQueryPrefix(e.target.value)}
                    placeholder="留空表示不添加"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  语料前缀
                  <Input
                    aria-label="HF 语料前缀"
                    value={passagePrefix}
                    disabled={task.running}
                    onChange={(e) => setPassagePrefix(e.target.value)}
                    placeholder="留空表示不添加"
                  />
                </label>
              </div>
            </div>
          )}
          {task.error && (
            <p role="alert" className="text-destructive text-xs break-all">
              {task.error}
            </p>
          )}
          {task.detail && (
            <p role="status" className="text-muted-foreground text-xs break-all">
              {task.detail}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          {task.running ? (
            <Button variant="outline" onClick={cancelEmbeddingLabTask}>
              取消任务
            </Button>
          ) : (
            <Button variant="outline" onClick={() => setOpen(false)}>
              关闭
            </Button>
          )}
          <Button
            disabled={disabled || task.running || !valid}
            onClick={() => {
              if (!preview || !valid) return;
              void runEmbeddingLabTask(async (signal) => {
                const result = await downloadEmbeddingHub(
                  {
                    repository: preview.repository,
                    weightFile: preview.weightFile,
                    revision: preview.revision,
                    source,
                    maxTokens: max,
                    pooling,
                    queryPrefix,
                    passagePrefix,
                  },
                  signal,
                  labTaskProgress,
                );
                setLabTaskDetail(`已添加 HF 模型：${result.descriptor?.label ?? result.model}`);
                setOpen(false);
              });
            }}
          >
            下载并验证
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
