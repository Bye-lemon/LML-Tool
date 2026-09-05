import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useNlpDataset, jsonDataset, type DatasetFile, type DatasetConfig } from "@/lib/nlp-dataset";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { useNlpResource } from "@/lib/nlp-resources";

export function WorkbenchModeTabs({
  value,
  onChange,
}: {
  value: "sample" | "dataset";
  onChange: (mode: "sample" | "dataset") => void;
}) {
  return (
    <div className="mb-5 flex w-fit gap-1 rounded-lg border p-1" role="group" aria-label="分析模式">
      {(
        [
          ["sample", "单样本"],
          ["dataset", "数据集"],
        ] as const
      ).map(([mode, label]) => (
        <Button
          key={mode}
          size="sm"
          variant={value === mode ? "default" : "ghost"}
          aria-pressed={value === mode}
          onClick={() => onChange(mode)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

export function DatasetInput({
  scope,
  label = "语料数据集",
  allowId = true,
  allowGroup = true,
}: {
  scope: string;
  label?: string;
  allowId?: boolean;
  allowGroup?: boolean;
}) {
  const dataset = useNlpDataset(scope);
  const input = useRef<HTMLInputElement>(null);
  const pasteDetails = useRef<HTMLDetailsElement>(null);
  const id = useId();
  const [paste, setPaste] = useState("");
  const [format, setFormat] = useState("txt");
  const [localError, setLocalError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const fields = (
    file: DatasetFile,
    key: "field" | "idField" | "groupField",
    index: number,
    name: string,
    optional = false,
  ) => (
    <label className="flex min-w-32 flex-1 items-center gap-2 text-xs">
      {name}
      <select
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
        {optional && <option value="">未指定</option>}
        {file.data.fields.map((field) => (
          <option key={field}>{field}</option>
        ))}
      </select>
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
    <section className="bg-card space-y-4 rounded-xl border p-4" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">{label}</h2>
          <p className="text-muted-foreground mt-1 text-xs">TXT · JSONL · CSV · Parquet · 数据留在本机</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={input}
            type="file"
            className="hidden"
            accept=".txt,.jsonl,.ndjson,.csv,.parquet"
            multiple
            aria-label={`导入${label}`}
            onChange={(event) => {
              void dataset.importFiles(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <Button size="sm" variant="outline" disabled={dataset.busy} onClick={() => input.current?.click()}>
            导入文件
          </Button>
          {dataset.files.length > 0 && (
            <Button size="sm" variant="ghost" disabled={dataset.busy} onClick={dataset.clear}>
              清空输入
            </Button>
          )}
        </div>
      </div>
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
          <select
            aria-label={`${label} 粘贴格式`}
            className="bg-background rounded-md border p-2 text-xs"
            value={format}
            onChange={(event) => setFormat(event.target.value)}
          >
            <option value="txt">TXT · 每行一条</option>
            <option value="jsonl">JSONL · 每行一个对象</option>
            <option value="csv">CSV · 首行为列名</option>
          </select>
          <Textarea
            aria-label={`${label} 粘贴内容`}
            className="min-h-28 font-mono text-xs"
            value={paste}
            onChange={(event) => setPaste(event.target.value)}
            placeholder={format === "jsonl" ? '{"id":"1","text":"示例","domain":"技术"}' : "每行一条文本"}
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
                    field: data.fields.includes("text") ? "text" : data.fields[0],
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
        <label className="space-y-1 text-xs">
          <span>采样方式</span>
          <select
            className="bg-background block rounded-md border p-2"
            aria-label={`${label} 采样方式`}
            value={dataset.config.strategy}
            onChange={(event) => dataset.setConfig({ strategy: event.target.value as DatasetConfig["strategy"] })}
          >
            <option value="first">顺序取前 N 条</option>
            <option value="random">固定种子随机抽样</option>
            <option value="stratified">按分组均衡抽样</option>
          </select>
        </label>
        <label htmlFor={`${id}-limit`} className="space-y-1 text-xs">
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
          <label htmlFor={`${id}-seed`} className="space-y-1 text-xs">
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
      <p className="text-muted-foreground text-xs leading-relaxed">
        单文件 ≤32 MiB，最多 10 个文件；每文件解析前 5,000 行，采样范围仅为已解析记录，每次分析 ≤5,000 条。
        {dataset.config.strategy === "stratified"
          ? "均衡抽样按显式分组轮流抽取，缺失分组单列；组占比不代表原始数据分布。"
          : "随机抽样记录种子，不代表未解析部分。"}{" "}
        解析异常和空数据保留在分母中，由各分析明确成功范围。
      </p>
      {dataset.records.length > 0 && (
        <div className="border-t pt-3">
          <Button variant="ghost" size="sm" onClick={() => setPreview(!preview)}>
            {preview ? "收起" : "预览"}入选记录
          </Button>
          {preview && (
            <div className="mt-2 max-h-64 overflow-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    {["来源行", "ID / 分组", "文本 / 异常", "原始记录"].map((text) => (
                      <th key={text} className="border-b p-2 font-medium">
                        {text}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dataset.records.slice(0, 50).map((record) => (
                    <tr key={record.key}>
                      <td className="border-b p-2">
                        {record.file}:{record.line}
                      </td>
                      <td className="border-b p-2">
                        {record.id ?? "—"} / {record.group ?? "—"}
                      </td>
                      <td className="max-w-96 border-b p-2 break-all whitespace-pre-wrap">
                        {record.error || record.text?.slice(0, 200) || "（空白）"}
                      </td>
                      <td className="max-w-96 border-b p-2 align-top">
                        <details>
                          <summary className="cursor-pointer whitespace-nowrap">查看字段</summary>
                          <pre className="mt-2 max-h-40 overflow-auto font-mono break-all whitespace-pre-wrap">
                            {(record.raw ?? jsonDataset(record.values)).slice(0, 4000)}
                          </pre>
                          <p className="text-muted-foreground mt-1">
                            原始字段预览最多 4,000 单元，完整记录在输入快照中。
                          </p>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-muted-foreground mt-2">
                预览前 50 条，每条前 200 个 UTF-16 单元；分析使用完整入选文本。
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
