import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { InputTemplateHelp } from "@/components/nlp/InputTemplateHelp";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridHeader,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { Card } from "@/components/ui/card";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { HelpTooltip } from "@/components/ui/tooltip";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  useNlpDataset,
  jsonDataset,
  defaultDatasetTextField,
  type DatasetFile,
  type DatasetConfig,
} from "@/lib/nlp-dataset";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { useNlpResource } from "@/lib/nlp-resources";

export function DatasetInput({
  scope,
  label = "语料数据集",
  allowId = true,
  allowGroup = true,
  previewRows = 50,
  previewInitially = false,
}: {
  scope: string;
  label?: string;
  allowId?: boolean;
  allowGroup?: boolean;
  previewRows?: number;
  previewInitially?: boolean;
}) {
  const dataset = useNlpDataset(scope);
  const pasteDetails = useRef<HTMLDetailsElement>(null);
  const id = useId();
  const [paste, setPaste] = useState("");
  const [format, setFormat] = useState("txt");
  const [localError, setLocalError] = useState<string | null>(null);
  const [preview, setPreview] = useState(previewInitially);
  const fields = (
    file: DatasetFile,
    key: "field" | "idField" | "groupField",
    index: number,
    name: string,
    optional = false,
  ) => (
    <label className="flex min-w-32 flex-1 items-center gap-2 text-xs">
      {name}
      <NativeSelect
        className="bg-background min-w-0 flex-1 rounded-md border p-2"
        aria-label={`${label} ${index + 1} ${name}`}
        disabled={dataset.busy}
        value={file[key]}
        onChange={(event) =>
          dataset.setFiles(
            dataset.files.map((item, i) => (i === index ? { ...item, [key]: event.target.value } : item)),
          )
        }
      >
        {optional && <NativeSelectOption value="">未指定</NativeSelectOption>}
        {file.data.fields.map((field) => (
          <NativeSelectOption key={field}>{field}</NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  );
  useNlpResource({
    source: `${label} · 输入快照`,
    kind: "json",
    filename: "dataset-snapshot.json",
    description: "采样后的原始记录、字段配置、文件 SHA-256 与采样种子",
    enabled: dataset.records.length > 0,
    getText: () => jsonDataset({ manifest: dataset.manifest, records: dataset.records }),
  });
  const invalid = dataset.records.filter((record) => record.error).length;
  const empty = dataset.records.filter((record) => !record.error && !record.text?.trim()).length;
  return (
    <Card
      as="section"
      className={`p-4 ${previewInitially && dataset.records.length ? "responsive-panels" : "space-y-4"}`}
      aria-label={label}
    >
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">{label}</h2>
          </div>
          <div className="flex items-center gap-2">
            {dataset.files.length > 0 && (
              <Button size="sm" variant="ghost" disabled={dataset.busy} onClick={dataset.clear}>
                清空输入
              </Button>
            )}
          </div>
        </div>
        <FileDropzone
          label="导入数据集"
          accessory={<InputTemplateHelp kind="dataset" label="数据集" />}
          inputLabel={`导入${label}`}
          accept=".txt,.jsonl,.ndjson,.csv,.parquet"
          multiple
          disabled={dataset.busy}
          hint="TXT / JSONL / CSV / Parquet · 单文件 ≤32 MiB，最多 10 个文件"
          onFiles={(files) => void dataset.importFiles(files)}
        />
        {dataset.busy && (
          <div role="status" className="flex items-center justify-between gap-3 text-sm">
            <span>{dataset.progress} · 切换页面后继续导入</span>
            <Button variant="outline" size="sm" onClick={dataset.cancel}>
              取消导入
            </Button>
          </div>
        )}
        {(dataset.error || localError) && (
          <Alert variant="destructive">
            <AlertDescription>{dataset.error || localError}</AlertDescription>
          </Alert>
        )}
        {dataset.files.map((file, index) => (
          <div key={index} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 font-medium break-all">
                {file.data.name}{" "}
                <span className="text-muted-foreground font-normal">
                  · {file.data.rows.length.toLocaleString()} / {file.data.total.toLocaleString()} 行
                  {file.data.limited ? "（文件前 5,000 行）" : ""}
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`移除 ${file.data.name}`}
                disabled={dataset.busy}
                onClick={() => dataset.setFiles(dataset.files.filter((_, i) => index !== i))}
              >
                移除
              </Button>
            </div>
            <div className="flex flex-wrap gap-3">
              {fields(file, "field", index, "文本字段")}
              {allowId && fields(file, "idField", index, "记录 ID", true)}
              {allowGroup && fields(file, "groupField", index, "分组字段", true)}
            </div>
          </div>
        ))}
        <details ref={pasteDetails} className="text-sm">
          <summary className="cursor-pointer">粘贴数据</summary>
          <div className="mt-3 space-y-2">
            <NativeSelect
              aria-label={`${label} 粘贴格式`}
              className="bg-background rounded-md border p-2 text-xs"
              value={format}
              onChange={(event) => setFormat(event.target.value)}
            >
              <NativeSelectOption value="txt">TXT · 每行一条</NativeSelectOption>
              <NativeSelectOption value="jsonl">JSONL · 每行一个对象</NativeSelectOption>
              <NativeSelectOption value="csv">CSV · 首行为列名</NativeSelectOption>
            </NativeSelect>
            <Textarea
              aria-label={`${label} 粘贴内容`}
              className="min-h-28 font-mono text-xs"
              value={paste}
              onChange={(event) => setPaste(event.target.value)}
              placeholder={format === "jsonl" ? "每行一个 JSON 对象，文本字段需为字符串" : "每行一条文本"}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={dataset.busy || !paste}
              onClick={() => {
                try {
                  if (new TextEncoder().encode(paste).length > 32 * 1024 * 1024) throw new Error("粘贴输入超过 32 MiB");
                  const data = parseTextCorpus(`粘贴-${dataset.files.length + 1}.${format}`, paste);
                  dataset.setFiles([
                    ...dataset.files,
                    {
                      data,
                      field: defaultDatasetTextField(data.fields),
                      idField: data.fields.includes("id") ? "id" : "",
                      groupField: "",
                    },
                  ]);
                  setLocalError(null);
                  setPaste("");
                  if (pasteDetails.current) pasteDetails.current.open = false;
                } catch (error) {
                  setLocalError(String(error));
                }
              }}
            >
              加入数据集
            </Button>
          </div>
        </details>
        <div className="flex flex-wrap items-end gap-3 border-t pt-3">
          <HelpTooltip label="采样范围与统计口径">
            单文件 ≤32 MiB，最多 10 个文件；每文件解析前 5,000 行，采样范围仅为已解析记录，每次分析 ≤5,000 条。
            {dataset.config.strategy === "stratified"
              ? "均衡抽样按显式分组轮流抽取，缺失分组单列；组占比不代表原始数据分布。"
              : "随机抽样记录种子，不代表未解析部分。"}{" "}
            解析异常和空数据保留在分母中，由各分析明确成功范围。
          </HelpTooltip>

          <label className="space-y-2 text-xs">
            <span>采样方式</span>
            <NativeSelect
              className="w-full"
              aria-label={`${label} 采样方式`}
              value={dataset.config.strategy}
              onChange={(event) => dataset.setConfig({ strategy: event.target.value as DatasetConfig["strategy"] })}
            >
              <NativeSelectOption value="first">顺序取前 N 条</NativeSelectOption>
              <NativeSelectOption value="random">固定种子随机抽样</NativeSelectOption>
              <NativeSelectOption value="stratified">按分组均衡抽样</NativeSelectOption>
            </NativeSelect>
          </label>
          <label htmlFor={`${id}-limit`} className="space-y-2 text-xs">
            <span>最多记录数</span>
            <Input
              id={`${id}-limit`}
              type="number"
              min={1}
              max={5000}
              className="h-9 w-28"
              value={dataset.config.limit}
              onChange={(event) => dataset.setConfig({ limit: Number(event.target.value) })}
            />
          </label>
          {dataset.config.strategy !== "first" && (
            <label htmlFor={`${id}-seed`} className="space-y-2 text-xs">
              <span>随机种子</span>
              <Input
                id={`${id}-seed`}
                type="number"
                min={0}
                max={4294967295}
                className="h-9 w-28"
                value={dataset.config.seed}
                onChange={(event) => dataset.setConfig({ seed: Number(event.target.value) })}
              />
            </label>
          )}
          <span className="text-muted-foreground pb-2 text-xs">
            {dataset.records.length.toLocaleString()} 条入选 / {dataset.manifest.sampling.population.toLocaleString()}{" "}
            条已解析 · 异常 {invalid} · 空白 {empty}
          </span>
        </div>
      </div>
      {dataset.records.length > 0 && (
        <div className={previewInitially ? "min-w-0 lg:border-l lg:pl-4" : "border-t pt-3"}>
          <Button variant="ghost" size="sm" onClick={() => setPreview(!preview)}>
            {preview ? "收起" : "预览"}入选记录
          </Button>
          {preview && (
            <DataGridScrollRegion
              label={`${label}入选记录预览，可横向和纵向滚动`}
              className={previewInitially ? "mt-2 max-h-[60dvh] rounded-md border" : "mt-2 max-h-64 rounded-md border"}
            >
              <DataGridRecords
                unwrapped
                aria-label={`${label}入选记录预览`}
                className="w-full text-left text-xs"
                records={dataset.records.slice(0, previewRows).map((record, __gridIndex) => {
                  return {
                    id: String(record.key),
                    cells: [
                      <DataGridHead scope="row" className="h-auto border-b p-2 align-top font-normal">
                        {record.file}:{record.line}
                      </DataGridHead>,
                      <DataGridCell className="border-b p-2">
                        {record.id ?? "—"} / {record.group ?? "—"}
                      </DataGridCell>,
                      <DataGridCell className="max-w-96 border-b p-2 break-all whitespace-pre-wrap">
                        <span className={previewInitially ? "line-clamp-2" : undefined}>
                          {record.error || record.text?.slice(0, 200) || "（空白）"}
                        </span>
                      </DataGridCell>,
                      <DataGridCell className="max-w-96 border-b p-2 align-top">
                        <details>
                          <summary className="cursor-pointer whitespace-nowrap">查看字段</summary>
                          <pre className="mt-2 max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">
                            {(record.raw ?? jsonDataset(record.values)).slice(0, 4000)}
                          </pre>
                          <p className="text-muted-foreground mt-1">
                            原始字段预览最多 4,000 单元，完整记录在输入快照中。
                          </p>
                        </details>
                      </DataGridCell>,
                    ],
                    renderRow: (__gridCells: DataGridRowContent) => <DataGridRow>{__gridCells}</DataGridRow>,
                  };
                })}
                header={
                  <>
                    <DataGridHeader>
                      <DataGridRow>
                        {["来源行", "ID / 分组", "文本 / 异常", "原始记录"].map((text) => (
                          <DataGridHead key={text} scope="col" className="border-b p-2 font-medium">
                            {text}
                          </DataGridHead>
                        ))}
                      </DataGridRow>
                    </DataGridHeader>
                  </>
                }
              />
              <p className="text-muted-foreground mt-2">
                预览前 {previewRows} 条，每条前 200 个 UTF-16 单元；分析使用完整入选文本。
              </p>
            </DataGridScrollRegion>
          )}
        </div>
      )}
    </Card>
  );
}
