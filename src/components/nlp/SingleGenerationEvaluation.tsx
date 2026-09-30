import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { runGenerationMetrics } from "@/lib/nlp-generation-client";
import type { GenerationReport, GenerationSettings } from "@/lib/nlp-generation-metrics";

export function SingleGenerationEvaluation({ candidate, reference }: { candidate: string; reference: string }) {
  const [settings, setSettings] = useState<GenerationSettings>({
    tokenization: "character",
    lowercase: false,
    order: 4,
  });
  const [result, setResult] = useState<{ report: GenerationReport; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const key = JSON.stringify([candidate, reference, settings]);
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
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError("");
    try {
      const report = await runGenerationMetrics(
        [{ id: "single", candidate, reference }],
        settings,
        current.signal,
        () => {},
      );
      if (!current.signal.aborted) setResult({ report, key });
    } catch (cause) {
      if (!current.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }
  const score = (value: number | null | undefined) => (value == null ? "—" : (value * 100).toFixed(2));
  return (
    <section className="bg-card mt-4 space-y-4 rounded-xl border p-4" aria-label="单样本生成文本评分">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          A 候选 → B 参考
          <HelpTooltip label="单样本评分含义">
            衡量字面重合，不衡量事实或语义正确性。两段文本各作为完整样本；换行不会产生多条样本。
          </HelpTooltip>
        </div>
        {busy ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              controller.current?.abort();
              setBusy(false);
            }}
          >
            取消计算
          </Button>
        ) : (
          <Button size="sm" disabled={!reference.trim()} onClick={() => void run()}>
            计算 BLEU / ROUGE
          </Button>
        )}
      </div>
      <div className="responsive-fields">
        <label className="space-y-1 text-xs">
          分词方式
          <NativeSelect
            className="bg-background block h-9 w-full rounded-md border px-2"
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
            className="bg-background block h-9 w-full rounded-md border px-2"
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
      <label className="flex items-center gap-2 text-xs">
        <Checkbox
          checked={settings.lowercase}
          onCheckedChange={(e) => setSettings({ ...settings, lowercase: e === true })}
        />
        转为小写
      </label>
      <details className="text-muted-foreground text-xs">
        <summary className="cursor-pointer">指标与计算范围</summary>
        <p className="mt-2 leading-relaxed">
          BLEU 使用裁剪 n-gram 精确率和长度惩罚，不做平滑或降阶；文本短于所选阶数时可能为 0。ROUGE-1/2 使用
          n-gram，ROUGE-L 使用整段最长公共子序列。分数范围 0–100。每侧最多 65,536 个 UTF-16 单元、2,048 个分词单位，LCS
          矩阵最多 2,000,000 个单元；超过 10 秒终止。空候选计 0，空参考不计分。
        </p>
      </details>
      {!reference.trim() && <p className="text-muted-foreground text-xs">请在文本 B 输入参考文本。</p>}
      {busy && (
        <p role="status" className="text-sm">
          正在计算评分…
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {result && (
        <>
          {result.key !== key && (
            <p role="status" className="text-muted-foreground text-sm">
              输入或参数已变化，以下为历史评分，请重新计算。
            </p>
          )}
          {result.report.failed > 0 && (
            <Alert>
              <AlertDescription>{result.report.rows[0]?.error || "当前输入未计分。"}</AlertDescription>
            </Alert>
          )}
          <div className="responsive-metrics">
            {[
              [`BLEU-${result.report.settings.order}`, result.report.bleu],
              ["ROUGE-1 F1", result.report.rouge1?.f1],
              ["ROUGE-2 F1", result.report.rouge2?.f1],
              ["ROUGE-L F1", result.report.rougeL?.f1],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border p-3">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-2 font-mono text-2xl">{score(value as number | undefined | null)}</p>
              </div>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            候选 {result.report.candidateLength} / 参考 {result.report.referenceLength} 单位 · 长度惩罚{" "}
            {result.report.brevityPenalty?.toFixed(3) ?? "—"}
          </p>
        </>
      )}
    </section>
  );
}
