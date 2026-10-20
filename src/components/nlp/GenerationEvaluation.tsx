import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DataGridHeader,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { projectDatasetColumn } from "@/lib/nlp-dataset-columns";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useNlpDataset, jsonDataset, type DatasetManifest } from "@/lib/nlp-dataset";
import { runGenerationMetrics } from "@/lib/nlp-generation-client";
import type { GenerationReport, GenerationSettings } from "@/lib/nlp-generation-metrics";
import { downloadNlpJson } from "@/lib/nlp-tokenizer-report";

type SavedReport = {
  result: GenerationReport;
  manifest: DatasetManifest;
  key: string;
  candidate: string;
  reference: string;
};
const drafts = new Map<
  string,
  { candidate: string; reference: string; settings: GenerationSettings; report: SavedReport | null }
>();
const score = (value: number | null | undefined) => (value == null ? "—" : (value * 100).toFixed(2));
export function GenerationEvaluation({ scope }: { scope: string }) {
  const dataset = useNlpDataset(scope);
  const saved = drafts.get(scope);
  const fields = [...new Set(dataset.files.flatMap((file) => file.data.fields))];
  const [candidate, setCandidate] = useState(
    () =>
      saved?.candidate ??
      (fields.includes("prediction") ? "prediction" : fields.includes("candidate") ? "candidate" : (fields[0] ?? "")),
  );
  const [reference, setReference] = useState(
    () =>
      saved?.reference ??
      (fields.includes("reference") ? "reference" : fields.includes("target") ? "target" : (fields[1] ?? "")),
  );
  const [settings, setSettings] = useState<GenerationSettings>(
    saved?.settings ?? {
      tokenization: "character",
      lowercase: false,
      order: 4,
    },
  );
  const [report, setReport] = useState<SavedReport | null>(saved?.report ?? null);
  useEffect(() => {
    drafts.set(scope, { candidate, reference, settings, report });
  }, [scope, candidate, reference, settings, report]);
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0),
    [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const key = jsonDataset({ fingerprint: dataset.manifest.fingerprint, candidate, reference, settings });
  const [previousKey, setPreviousKey] = useState(key);
  if (previousKey !== key) {
    setPreviousKey(key);
    setBusy(false);
    setError("");
  }
  useEffect(() => {
    controller.current?.abort();
    return () => controller.current?.abort();
  }, [key]);
  async function run() {
    const current = new AbortController();
    controller.current?.abort();
    controller.current = current;
    setBusy(true);
    setError("");
    setProgress(0);
    const manifest = dataset.manifest;
    try {
      const result = await runGenerationMetrics(
        projectDatasetColumn(dataset, candidate).records.map((row) => ({
          id: `${row.file}:${row.line}`,
          candidate: row.values[candidate],
          reference: row.values[reference],
          error: row.error,
        })),
        settings,
        current.signal,
        setProgress,
      );
      if (!current.signal.aborted) setReport({ result, manifest, key, candidate, reference });
    } catch (reason) {
      if (!current.signal.aborted) setError(String(reason));
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }
  return (
    <section className="space-y-4" aria-label="生成文本评测">
      <div className="responsive-fields">
        {[
          { label: "候选文本字段", value: candidate, set: setCandidate },
          { label: "参考文本字段", value: reference, set: setReference },
        ].map((item) => (
          <label key={item.label} className="space-y-1 text-xs">
            {item.label}
            <NativeSelect className="w-full" value={item.value} onChange={(e) => item.set(e.target.value)}>
              {!fields.includes(item.value) && <NativeSelectOption value="">请选择</NativeSelectOption>}
              {fields.map((field) => (
                <NativeSelectOption key={field}>{field}</NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        ))}
        <label className="space-y-1 text-xs">
          分词方式
          <NativeSelect
            className="w-full"
            value={settings.tokenization}
            onChange={(e) =>
              setSettings({ ...settings, tokenization: e.target.value as GenerationSettings["tokenization"] })
            }
          >
            <NativeSelectOption value="character">逐字 / Unicode 码点（忽略空白）</NativeSelectOption>
            <NativeSelectOption value="whitespace">空白分词（已分词文本）</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="space-y-1 text-xs">
          BLEU 最高阶数
          <NativeSelect
            className="w-full"
            value={settings.order}
            onChange={(e) => setSettings({ ...settings, order: Number(e.target.value) as GenerationSettings["order"] })}
          >
            {[1, 2, 3, 4].map((n) => (
              <NativeSelectOption key={n} value={n}>
                BLEU-{n}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={settings.lowercase}
            onCheckedChange={(e) => setSettings({ ...settings, lowercase: e === true })}
          />
          转为小写
        </label>
        <Button
          onClick={() => void run()}
          disabled={
            busy ||
            dataset.busy ||
            !dataset.records.length ||
            !fields.includes(candidate) ||
            !fields.includes(reference) ||
            candidate === reference
          }
        >
          计算 BLEU / ROUGE
        </Button>
        {busy && (
          <>
            <span role="status" className="text-muted-foreground text-xs">
              已处理 {progress} / {dataset.records.length}
            </span>
            <Button
              variant="outline"
              onClick={() => {
                controller.current?.abort();
                setBusy(false);
              }}
            >
              取消计算
            </Button>
          </>
        )}
      </div>
      {candidate === reference && (
        <p className="text-destructive text-xs">请选择不同的候选与参考字段，避免文本与自身评分。</p>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer">指标与计算范围</summary>
        <div className="text-muted-foreground mt-2 space-y-2 leading-relaxed">
          <p>
            单参考。BLEU 汇总整批逐条裁剪的 n-gram
            计数，乘语料级长度惩罚；各阶等权，不平滑、不自动降低阶数，短文本可能为 0。ROUGE-1 / 2 / L 为逐条
            Precision、Recall、F1 的宏平均，L 使用整条最长公共子序列，非 ROUGE-Lsum。分数显示 0–100。
          </p>
          <p>
            不去标点、不做词干化或 Unicode 规范化。空候选计
            0；空参考、非字符串和超限记录单列并排除，全部失败时不显示总分。单侧最多 2,048 Tokens，单对 LCS ≤200
            万格，整批 ≤2,000 万格；超过 10 秒停止。
          </p>
        </div>
      </details>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {report && (
        <>
          {report.key !== key && (
            <Alert>
              <AlertDescription>输入或参数已变化，下方是上次快照的结果，请重新计算。</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              成功 {report.result.success} · 未计分 {report.result.failed} · 候选 {report.result.candidateLength} / 参考{" "}
              {report.result.referenceLength} Tokens
            </p>
            <Button variant="outline" size="sm" onClick={() => downloadNlpJson("generation-evaluation.json", report)}>
              导出评分与来源
            </Button>
          </div>
          <div className="responsive-metrics">
            {[
              [`BLEU-${report.result.settings.order}`, report.result.bleu],
              ["ROUGE-1 F1", report.result.rouge1?.f1],
              ["ROUGE-2 F1", report.result.rouge2?.f1],
              ["ROUGE-L F1", report.result.rougeL?.f1],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border p-4">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-2 font-mono text-2xl">{score(value as number | null | undefined)}</p>
              </div>
            ))}
          </div>
          <DataGridScrollRegion
            label="逐行生成评分，可键盘滚动"
            className="max-h-80 rounded-lg border"
            focusable={report.result.rows.length > 0}
          >
            <DataGridRecords
              unwrapped
              aria-label="逐行生成评分"
              className="w-full text-left text-xs"
              records={report.result.rows.slice(0, 100).map((row, i) => {
                return {
                  id: String(i),
                  cells: [
                    <DataGridHead scope="row" className="h-auto p-3 font-normal break-all">
                      {row.id}
                    </DataGridHead>,
                    <DataGridCell className="p-3">{score(row.rouge1?.f1)}</DataGridCell>,
                    <DataGridCell className="p-3">{score(row.rouge2?.f1)}</DataGridCell>,
                    <DataGridCell className="p-3">{score(row.rougeL?.f1)}</DataGridCell>,
                    <DataGridCell className="p-3">{row.error ?? "已计分"}</DataGridCell>,
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => (
                    <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                  ),
                };
              })}
              header={
                <>
                  <DataGridHeader className="fluent-toolbar sticky top-0">
                    <DataGridRow>
                      {["来源", "ROUGE-1 F1", "ROUGE-2 F1", "ROUGE-L F1", "状态"].map((label) => (
                        <DataGridHead key={label} scope="col" className="p-3">
                          {label}
                        </DataGridHead>
                      ))}
                    </DataGridRow>
                  </DataGridHeader>
                </>
              }
            />
          </DataGridScrollRegion>
          {report.result.rows.length > 100 && (
            <p className="text-muted-foreground text-xs">显示前 100 条，完整评分与失败原因见导出文件。</p>
          )}
        </>
      )}
    </section>
  );
}
