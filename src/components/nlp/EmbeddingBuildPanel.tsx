import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { HelpTooltip } from "@/components/ui/tooltip";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import type { EmbeddingModel } from "@/lib/nlp-embedding";
import { setLabDraft, type LabDraft } from "@/lib/nlp-embedding-experiments";
import type { parseVectorCorpus } from "@/lib/nlp-vector-lab";
import { Database } from "@/components/ui/fluent-icons";
import { EmbeddingDatasetInput } from "./EmbeddingDatasetInput";
import { InputTemplateHelp } from "./InputTemplateHelp";
import { Card } from "@/components/ui/card";

interface EmbeddingBuildPanelProps {
  draft: Pick<LabDraft, "format" | "name" | "truncation" | "executionDevice">;
  text: string;
  parsed: { result: ReturnType<typeof parseVectorCorpus> | null; error: string };
  cachedModels: EmbeddingModel[];
  effectiveModel: string;
  desktop: boolean;
  locked: boolean;
  onTextChange: (value: string) => void;
  onImport: (file: File) => Promise<void>;
  onBuild: () => void;
}

export function EmbeddingBuildPanel({
  draft: { format, name, truncation, executionDevice },
  text,
  parsed,
  cachedModels,
  effectiveModel,
  desktop,
  locked,
  onTextChange,
  onImport,
  onBuild,
}: EmbeddingBuildPanelProps) {
  const selectClass = "bg-background h-9 w-full rounded-md border px-2 text-sm";
  return (
    <WorkbenchSplit
      storageKey="embedding-corpus"
      label="调整语料与建库参数宽度"
      defaultRatio={65}
      minFirst={320}
      minSecond={300}
      className="items-start"
    >
      <Card as="section" className="space-y-4 p-4" aria-label="逐行语料输入">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">语料</h2>
          <HelpTooltip label="逐行语料格式">
            每个非空行生成一个向量，保留原始行号，空行忽略、重复文本保留。JSONL 每行需要字符串 text，可选字符串 label
            作为主题标签、document_id 作为来源文档，两者独立保存；其他标量字段保留为元数据。
          </HelpTooltip>
        </div>
        <EmbeddingDatasetInput
          disabled={locked}
          onApply={(value, sourceName) => {
            onTextChange(value);
            setLabDraft("format", "jsonl");
            setLabDraft("filename", sourceName);
          }}
        />
        <FileDropzone
          label="导入语料文件"
          accessory={<InputTemplateHelp kind="corpus" label="语料" />}
          accept=".txt,.jsonl"
          disabled={locked}
          hint="UTF-8 · 单文件 · 最多 8 MiB / 5000 条；纯文本或 JSONL"
          onFiles={(files) => {
            if (files[0]) void onImport(files[0]);
          }}
        />
        <label className="block space-y-2 text-xs">
          语料格式
          <NativeSelect
            aria-label="语料格式"
            className={selectClass}
            value={format}
            disabled={locked}
            onChange={(e) => setLabDraft("format", e.target.value as "lines" | "jsonl")}
          >
            <NativeSelectOption value="lines">纯文本 · 每行一条</NativeSelectOption>
            <NativeSelectOption value="jsonl">JSONL · text + 可选分组</NativeSelectOption>
          </NativeSelect>
        </label>
        <Textarea
          aria-label="逐行语料"
          value={text}
          disabled={locked}
          onChange={(e) => {
            onTextChange(e.target.value);
            setLabDraft("filename", "");
          }}
          placeholder="输入语料，每个非空行作为一条；最多 5000 条。"
          className="h-[clamp(20rem,50dvh,60rem)] min-h-80 resize-none font-mono text-sm"
        />
        {parsed.error && (
          <p role="alert" className="text-destructive text-sm">
            {parsed.error}
          </p>
        )}
        {parsed.result && (
          <p className="text-muted-foreground text-xs">
            {parsed.result.rows.length} 条有效语料 · 忽略 {parsed.result.blank} 个空行 · 保留 {parsed.result.duplicates}{" "}
            条重复文本 · {parsed.result.rows.filter((r) => r.label).length} 条有分组
          </p>
        )}
      </Card>
      <Card
        as="section"
        className="space-y-4 p-4 lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto"
        aria-label="向量化设置"
      >
        <h2 className="text-sm font-semibold">建立向量库</h2>
        <label htmlFor="vector-collection-name" className="block space-y-2 text-xs">
          向量库名称
          <Input
            id="vector-collection-name"
            aria-label="向量库名称"
            value={name}
            disabled={locked}
            onChange={(e) => setLabDraft("name", e.target.value)}
            maxLength={120}
          />
        </label>
        <label className="block space-y-2 text-xs">
          已缓存的 Embedding 模型
          <NativeSelect
            aria-label="建库模型"
            className={selectClass}
            value={effectiveModel}
            disabled={locked}
            onChange={(e) => setLabDraft("model", e.target.value)}
          >
            {!cachedModels.length && <NativeSelectOption value="">暂无完整缓存</NativeSelectOption>}
            {cachedModels.map((m) => (
              <NativeSelectOption key={m.id} value={m.id}>
                {m.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        {desktop &&
          (() => {
            const selected = cachedModels.find((m) => m.id === effectiveModel);
            return selected && "backend" in selected.protocol && selected.protocol.backend === "gguf" ? (
              <label className="block space-y-2 text-xs">
                GGUF 推理设备
                <NativeSelect
                  aria-label="建库 GGUF 推理设备"
                  className={selectClass}
                  value={executionDevice}
                  disabled={locked}
                  onChange={(e) => setLabDraft("executionDevice", e.target.value as "CPU" | "GPU")}
                >
                  <NativeSelectOption value="CPU">CPU</NativeSelectOption>
                  <NativeSelectOption value="GPU">GPU · Vulkan</NativeSelectOption>
                </NativeSelect>
              </label>
            ) : null;
          })()}
        {!cachedModels.length && (
          <p className="text-muted-foreground text-xs">请在资产中心的模型仓库下载或导入模型。</p>
        )}
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-1"
            checked={truncation}
            disabled={locked}
            onCheckedChange={(e) => setLabDraft("truncation", e === true)}
          />
          允许超长语料截断并记录
        </label>
        <p className="text-muted-foreground text-xs">
          当前模型每条有效上限为 {cachedModels.find((m) => m.id === effectiveModel)?.maxTokens ?? "模型限定"}{" "}
          Tokens（包含任务前缀与特殊 Token）。
          {truncation ? "超出部分不参与向量计算，原文保留。" : "超过上限时停止建库，并报告源行位置。"}
        </p>
        <Button
          className="w-full"
          disabled={!desktop || locked || !effectiveModel || !name.trim() || !parsed.result}
          onClick={onBuild}
        >
          <Database className="size-4" />
          向量化并保存
        </Button>
        <p className="text-muted-foreground text-xs">
          保存为新的本地向量库。切换页面后继续计算；取消或推理失败时不保存部分结果。
        </p>
      </Card>
    </WorkbenchSplit>
  );
}
