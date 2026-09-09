import { useState } from "react";
import { DatasetInput } from "./DatasetInput";
import { Button } from "@/components/ui/button";
import { useNlpDataset, type DatasetRecord } from "@/lib/nlp-dataset";
import { parseVectorCorpus } from "@/lib/nlp-vector-lab";

export function datasetToVectorJsonl(records: DatasetRecord[]) {
  const lines = records
    .map((row) => {
      if (row.error || !row.text?.trim())
        throw new Error(`${row.file} 第 ${row.line} 行：${row.error || "文本为空"}，请先修复列映射或数据。`);
      const documentId = row.values.document_id ?? row.values.documentId;
      const metadata = Object.fromEntries(
        Object.entries(row.values).filter(
          ([key, value]) =>
            !["text", "id", "label", "document_id", "documentId", "metadata"].includes(key) &&
            value !== row.text &&
            (typeof value === "string" ||
              typeof value === "boolean" ||
              (typeof value === "number" && Number.isFinite(value)) ||
              value === null),
        ),
      );
      return JSON.stringify({
        id: row.id || row.key,
        text: row.text,
        label: row.group ?? (typeof row.values.label === "string" ? row.values.label : null),
        ...(typeof documentId === "string" ? { document_id: documentId } : {}),
        metadata: { ...metadata, source_file: row.file, source_line: row.line },
      });
    })
    .join("\n");
  parseVectorCorpus(lines, "jsonl");
  return lines;
}
export function EmbeddingDatasetInput({
  disabled,
  onApply,
}: {
  disabled: boolean;
  onApply: (text: string, source: string) => void;
}) {
  const dataset = useNlpDataset("/nlp/datasets");
  const [error, setError] = useState("");
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer text-sm">
        从数据集选择文本列与元数据{dataset.records.length ? ` · 当前 ${dataset.records.length} 条` : ""}
      </summary>
      <fieldset disabled={disabled} className="mt-3 min-w-0 space-y-3">
        <DatasetInput scope="/nlp/datasets" label="Embedding 数据集" allowId allowGroup />
        <p className="text-muted-foreground text-xs">
          与数据集实验室共享文件、列映射及采样范围。源文件和源行写入元数据；使用选定 ID，没有 ID 时保留数据集记录键。
        </p>
        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
        <Button
          variant="outline"
          disabled={disabled || dataset.busy || !dataset.records.length}
          onClick={() => {
            try {
              const text = datasetToVectorJsonl(dataset.records);
              onApply(text, "数据集选中记录");
              setError("");
            } catch (e) {
              setError(String(e).replace(/^Error: /, ""));
            }
          }}
        >
          将当前选中记录载入语料
        </Button>
      </fieldset>
    </details>
  );
}
