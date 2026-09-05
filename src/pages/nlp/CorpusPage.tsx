import { useEffect, useState } from "react";
import { readCorpusInWorker, inspectCorpusInWorker } from "@/lib/nlp-corpus-worker";
import { AlertTriangle, FileSearch } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { inspectCorpus, type CorpusFile, type CorpusSample, type CorpusDuplicateMode } from "@/lib/nlp-corpus";

export default function CorpusPage() {
  const { text, setText } = useNlpWorkspace("/nlp/corpus");
  const [files, setFiles] = useState<{ data: CorpusFile; field: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [maxLength, setMaxLength] = useState(10000);
  const [duplicateMode, setDuplicateMode] = useState<CorpusDuplicateMode>("exact");
  const [sampleFilter, setSampleFilter] = useState("");
  const [sampleQuery, setSampleQuery] = useState("");
  const [selected, setSelected] = useState<CorpusSample | null>(null);
  const selectedFile = selected
    ? selected.fileIndex == null
      ? files.find((f) => f.data.name === selected.file)
      : files[selected.fileIndex]
    : undefined;
  const selectedRow = selectedFile?.data.rows.find((row) => row.line === selected?.line);
  const originalRecord = selectedRow
    ? (selectedRow.raw ??
      JSON.stringify(
        selectedRow.values,
        (_key, value: unknown) => (typeof value === "bigint" ? value.toString() : value),
        2,
      ))
    : "";
  const [report, setReport] = useState(() => inspectCorpus([]));
  const filteredSamples = report.samples.filter(
    (sample) =>
      (!sampleFilter || sample.issues.includes(sampleFilter)) &&
      (!sampleQuery || `${sample.file}\n${sample.text}`.toLowerCase().includes(sampleQuery.toLowerCase())),
  );
  const sampleIssues = [...new Set(report.samples.flatMap((sample) => sample.issues))];
  const [analyzing, setAnalyzing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let stale = false;
    setAnalyzing(true);
    void inspectCorpusInWorker(files, maxLength, controller.signal, duplicateMode)
      .then((result) => {
        if (!stale) {
          setReport(result);
          setSelected(null);
          setSampleFilter((current) =>
            result.samples.some((sample) => sample.issues.includes(current)) ? current : "",
          );
        }
      })
      .catch((error) => {
        if (!stale) setErrors([String(error)]);
      })
      .finally(() => {
        if (!stale) setAnalyzing(false);
      });
    return () => {
      stale = true;
      controller.abort();
    };
  }, [files, maxLength, duplicateMode]);
  async function load(items: File[]) {
    if (!items.length) return;
    if (items.length > 10 || items.reduce((s, f) => s + f.size, 0) > 128 * 1024 * 1024) {
      setErrors(["每批最多 10 个文件，总大小不超过 128 MiB"]);
      return;
    }
    setBusy(true);
    setErrors([]);
    setSelected(null);
    setSampleFilter("");
    setSampleQuery("");
    const loaded: { data: CorpusFile; field: string }[] = [];
    const failures: string[] = [];
    for (const [index, item] of items.entries()) {
      setStatus(`读取 ${index + 1}/${items.length}：${item.name}`);
      try {
        const data = await readCorpusInWorker(item);
        loaded.push({
          data,
          field: ["text", "content", "sentence"].find((f) => data.fields.includes(f)) ?? data.fields[0] ?? "text",
        });
      } catch (error) {
        failures.push(`${item.name}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    setFiles(loaded);
    setErrors(failures);
    setBusy(false);
    setStatus("");
  }
  function download() {
    const payload = {
      createdAt: new Date().toISOString(),
      scope: "每个文件前 5000 条记录；字符按 Unicode 码点计数；按 duplicateMode 跨文件比较，不修改原始字段",
      maxLength,
      duplicateMode,
      files: files.map(({ data, field }) => ({
        name: data.name,
        field,
        total: data.total,
        scanned: data.rows.length,
        limited: data.limited,
      })),
      ...report,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "corpus-report.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <PageShell>
      <ToolPageHead
        kicker="NLP TOOLBOX"
        title="批量语料体检"
        lead="检查文本字段的空值、重复、长度和异常字符，定位样本并回看原始记录。"
        actions={
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void load([
                new File(
                  [
                    [
                      { text: "你好，世界", source: "中文" },
                      { text: "你好，世界", source: "重复" },
                      { text: "", source: "空值" },
                      { text: "zero\u200bwidth", source: "隐形字符" },
                      { text: "bad\ufffd", source: "替换字符" },
                      { text: " ＡＢＣ ", source: "全角" },
                      { text: "abc", source: "规范化对照" },
                    ]
                      .map((row) => JSON.stringify(row))
                      .join("\n"),
                  ],
                  "示例语料.jsonl",
                  { type: "application/x-ndjson" },
                ),
              ])
            }
          >
            体验示例语料
          </Button>
        }
      />
      <div className="space-y-6">
        <section className="bg-card space-y-4 rounded-xl border p-5">
          <div className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="corpus-text" className="text-sm font-medium">
                逐行文本
              </label>
              <Button
                variant="outline"
                disabled={busy || !text}
                onClick={() => void load([new File([text], "逐行文本.txt", { type: "text/plain" })])}
              >
                检查文本（逐行）
              </Button>
            </div>
            <Textarea
              id="corpus-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="max-h-64 min-h-28 font-mono text-xs"
              placeholder="粘贴或输入文本，每行作为一条记录。"
            />
            <p className="text-muted-foreground text-xs">
              每行作为一条记录；也可从下方导入 TXT、CSV、JSONL 或 Parquet 文件。
            </p>
          </div>
          <label htmlFor="corpus-files" className="block space-y-2 text-sm font-medium">
            导入语料文件
            <Input
              id="corpus-files"
              aria-label="导入语料文件"
              type="file"
              multiple
              accept=".txt,.csv,.jsonl,.ndjson,.parquet"
              disabled={busy}
              onChange={(e) => {
                void load(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
          <p className="text-muted-foreground text-xs">
            TXT 每行一条；CSV 首行为列名；JSONL 每行一个对象或字符串；Parquet 支持压缩列式文件。全部在本机处理。每批最多
            10 个文件、128 MiB，单文件最多 32 MiB；每个文件检查前 5000 条记录，Parquet 解压大小上限 256 MiB。
          </p>
          {(busy || analyzing) && (
            <p role="status" className="text-sm">
              {busy ? status : "正在分析语料…"}
            </p>
          )}
          {errors.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>部分文件无法读取</AlertTitle>
              <AlertDescription>
                {errors.map((e, i) => (
                  <p key={i}>{e}</p>
                ))}
              </AlertDescription>
            </Alert>
          )}
          {files.map(({ data, field }, index) => (
            <div
              key={`${data.name}-${index}`}
              className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
            >
              <span className="min-w-0 flex-1 font-medium break-all">{data.name}</span>
              <span className="text-muted-foreground">
                {data.rows.length.toLocaleString()} / {data.total.toLocaleString()} 条
                {data.limited ? "（截取前 5000 条）" : ""}
              </span>
              <label className="flex items-center gap-2">
                文本字段
                <select
                  aria-label={`${data.name} 文本字段`}
                  value={field}
                  className="bg-background max-w-64 rounded-md border p-2"
                  onChange={(e) => {
                    const value = e.target.value;
                    setSelected(null);
                    setFiles((prev) => prev.map((f, i) => (i === index ? { ...f, field: value } : f)));
                  }}
                >
                  {data.fields.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              重复判定
              <select
                aria-label="重复判定"
                className="bg-background rounded-md border p-2"
                value={duplicateMode}
                onChange={(event) => {
                  setDuplicateMode(event.target.value as CorpusDuplicateMode);
                  setSelected(null);
                }}
              >
                <option value="exact">完全相同</option>
                <option value="trim">忽略首尾空白</option>
                <option value="normalized">NFKC + 小写 + 合并空白</option>
              </select>
            </label>
            <label htmlFor="corpus-threshold" className="flex items-center gap-2 text-sm">
              超长阈值（字符）
              <Input
                id="corpus-threshold"
                aria-label="超长阈值"
                className="w-28"
                type="number"
                min={1}
                max={1000000}
                value={maxLength}
                onChange={(e) => {
                  setSelected(null);
                  setMaxLength(Math.max(1, Math.min(1000000, Number(e.target.value) || 1)));
                }}
              />
            </label>
            <Button variant="outline" disabled={!files.length || busy || analyzing} onClick={download}>
              导出 JSON 报告
            </Button>
          </div>
          {duplicateMode !== "exact" && (
            <p className="text-muted-foreground text-xs">
              当前仅对比较键进行规范化，不改写原文；相同键是潜在重复，不保证语义相同。
            </p>
          )}
        </section>
        {files.length > 0 ? (
          <>
            <section
              aria-label="语料摘要"
              className="bg-muted/30 flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border px-5 py-4 text-sm"
            >
              <span>
                异常记录 <strong className="font-mono">{report.flagged}</strong> / {report.scanned}{" "}
                <span className="text-muted-foreground">
                  ({(report.scanned ? (report.flagged / report.scanned) * 100 : 0).toFixed(1)}%)
                </span>
              </span>
              <span>
                平均长度 <strong className="font-mono">{report.lengthStats.mean.toFixed(1)}</strong>
              </span>
              <span>
                P50 <strong className="font-mono">{report.lengthStats.median}</strong>
              </span>
              <span>
                P95 <strong className="font-mono">{report.lengthStats.p95}</strong>
              </span>
              <span>
                最大 <strong className="font-mono">{report.lengthStats.max}</strong>
              </span>
              <span className="text-muted-foreground text-xs">
                长度基于 {report.lengthStats.count} 条有效字符串，含空字符串
              </span>
            </section>
            <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ["已检查", report.scanned],
                ["空值 / 空白", report.empty],
                ["重复记录", report.duplicate],
                ["超长", report.tooLong],
                ["格式异常", report.invalid],
                ["非文本字段", report.nonText],
                ["替换字符", report.replacement],
                ["隐形 / 方向字符", report.invisible],
              ].map(([label, count]) => (
                <div key={label} className="bg-card rounded-xl border p-4">
                  <p className="text-muted-foreground text-xs">{label}</p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums">{Number(count).toLocaleString()}</p>
                </div>
              ))}
            </section>
            <p className="text-muted-foreground text-xs">
              指标可以重叠；重复按所选规则跨文件匹配，首次出现不计为重复。隐形字符不一定是错误，请结合原文判断。长度按
              Unicode 码点统计，不是 Token 数。
            </p>
            <section className="bg-card space-y-3 rounded-xl border p-5">
              <h2 className="font-medium">文本长度分布</h2>
              {report.histogram.map((bin) => (
                <div key={bin.label} className="flex items-center gap-3 text-xs">
                  <span className="w-24">{bin.label}</span>
                  <div className="bg-muted h-3 flex-1 overflow-hidden rounded">
                    <div
                      className="bg-primary h-full"
                      style={{ width: `${(100 * bin.count) / Math.max(1, report.lengthStats.count)}%` }}
                    />
                  </div>
                  <span className="w-16 text-right tabular-nums">{bin.count}</span>
                </div>
              ))}
            </section>
            <section className="bg-card space-y-4 rounded-xl border p-5">
              <h2 className="font-medium">异常样本（最多展示前 500 条）</h2>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="搜索异常样本"
                  className="w-64"
                  placeholder="搜索文本或文件名…"
                  value={sampleQuery}
                  onChange={(event) => setSampleQuery(event.target.value)}
                />
                <select
                  aria-label="筛选异常类型"
                  className="bg-background rounded-md border p-2 text-sm"
                  value={sampleFilter}
                  onChange={(event) => setSampleFilter(event.target.value)}
                >
                  <option value="">全部异常</option>
                  {sampleIssues.map((issue) => (
                    <option key={issue}>{issue}</option>
                  ))}
                </select>
                <span className="text-muted-foreground text-xs">
                  {filteredSamples.length} / {report.samples.length} 条已保留样本
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!filteredSamples.length || busy || analyzing}
                  onClick={() => {
                    const url = URL.createObjectURL(
                      new Blob([filteredSamples.map((sample) => JSON.stringify(sample)).join("\n")], {
                        type: "application/x-ndjson",
                      }),
                    );
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = "corpus-filtered-samples.jsonl";
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                >
                  导出筛选样本 JSONL
                </Button>
              </div>
              {!!report.samples.length && !filteredSamples.length && (
                <p className="text-muted-foreground text-sm">没有符合当前筛选的样本。</p>
              )}
              {report.samples.length ? (
                <div className="max-h-80 space-y-2 overflow-auto">
                  {filteredSamples.map((s, i) => (
                    <button
                      type="button"
                      key={i}
                      onClick={() => setSelected(s)}
                      disabled={busy || analyzing}
                      className="interactive-card hover:bg-muted w-full rounded-lg border p-3 text-left text-sm"
                    >
                      <span className="font-medium">
                        {s.file} · 记录位置 {s.line}
                      </span>
                      <span className="text-muted-foreground ml-3">{s.issues.join(" · ")}</span>
                      <p className="mt-1 truncate">{s.text || "（空值、格式错误或非文本内容）"}</p>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">在已检查范围内未发现上述异常。</p>
              )}
              {selected && !busy && !analyzing && (
                <div className="space-y-3 border-t pt-4">
                  <p className="text-sm">
                    {selected.file} · 记录位置 {selected.line} · {selected.length} 字符
                  </p>
                  <pre className="bg-muted max-h-64 overflow-auto rounded-lg p-3 text-xs break-all whitespace-pre-wrap">
                    {selected.text || "（无文本内容）"}
                  </pre>
                  {selected.truncated && (
                    <p className="text-muted-foreground text-xs">样本预览与共享最多保留 100000 个 UTF-16 代码单元。</p>
                  )}
                  <details>
                    <summary className="cursor-pointer text-sm">查看原始记录（全部解析字段）</summary>
                    <pre
                      aria-label="原始语料记录"
                      className="bg-muted mt-2 max-h-72 overflow-auto rounded-lg p-3 text-xs break-all whitespace-pre-wrap"
                    >
                      {originalRecord.slice(0, 100000)}
                    </pre>
                    <p className="text-muted-foreground mt-2 text-xs">
                      结构化文件展示解析后的全部字段；无效 JSONL 展示原始行。预览最多 100000 个 UTF-16 单元
                      {originalRecord.length > 100000 ? "，此记录已截断" : ""}。
                    </p>
                  </details>
                  <TextTransfer text={selected.text} source="语料体检" />
                </div>
              )}
            </section>
          </>
        ) : (
          !busy && (
            <div className="text-muted-foreground flex items-center gap-3 rounded-xl border border-dashed p-8 text-sm">
              <FileSearch className="size-5" />
              导入文件后选择各文件的文本字段，即可查看体检结果。
            </div>
          )
        )}
      </div>
    </PageShell>
  );
}
