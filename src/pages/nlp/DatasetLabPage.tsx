import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import {
  Stepper,
  StepperList,
  StepperItem,
  StepperTrigger,
  StepperIndicator,
  StepperTitle,
  StepperContent,
} from "@/components/ui/stepper";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { DatasetInput } from "@/components/nlp/DatasetInput";
import { useNlpDataset } from "@/lib/nlp-dataset";
import { projectDatasetColumn } from "@/lib/nlp-dataset-columns";

import { listTokenizers } from "@/lib/tauri-commands";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import type { TokenizerInfo } from "@/types/nlp";

const DatasetComparison = lazy(() =>
  import("@/components/nlp/DatasetComparison").then((module) => ({ default: module.DatasetComparison })),
);
const TokenizerCorpusBenchmark = lazy(() =>
  import("@/components/nlp/TokenizerCorpusBenchmark").then((module) => ({ default: module.TokenizerCorpusBenchmark })),
);
const UnicodeDataset = lazy(() =>
  import("@/components/nlp/UnicodeDataset").then((module) => ({ default: module.UnicodeDataset })),
);
const GenerationEvaluation = lazy(() =>
  import("@/components/nlp/GenerationEvaluation").then((module) => ({ default: module.GenerationEvaluation })),
);
const SCOPE = "/nlp/datasets";
const ANALYSES = [
  { id: "tokenizer", label: "分词评估", help: "需要桌面端已缓存 Tokenizer，可比较 1–4 个模型。" },
  { id: "comparison", label: "逐行文本对比", help: "同一文件的两个文本列，按来源行号配对。" },
  { id: "generation", label: "BLEU / ROUGE", help: "同一条记录中的候选文本与参考文本；用于生成文本评测。" },
  { id: "unicode", label: "Unicode 检查", help: "定位不可见字符、编码异常和规范化变化。" },
] as const;
type Analysis = (typeof ANALYSES)[number]["id"];
let draft: { step: number; analysis: Analysis; left: string; right: string } = {
  step: 1,
  analysis: "tokenizer",
  left: "before",
  right: "after",
};

export default function DatasetLabPage() {
  const dataset = useNlpDataset(SCOPE),
    navigate = useNavigate(),
    [query] = useSearchParams();
  const initial = query.get("analysis");
  const [step, setStep] = useState(draft.step),
    [analysis, setAnalysis] = useState<Analysis>(
      () => ANALYSES.find((item) => item.id === initial)?.id ?? draft.analysis,
    );
  const [visited, setVisited] = useState(draft.step === 3),
    [left, setLeft] = useState(draft.left),
    [right, setRight] = useState(draft.right);
  const [cached, setCached] = useState<TokenizerInfo[]>([]),
    [cacheError, setCacheError] = useState("");
  const diff = useNlpWorkspace("/nlp/diff"),
    unicode = useNlpWorkspace("/nlp/unicode");
  useEffect(() => {
    draft = { step, analysis, left, right };
  }, [step, analysis, left, right]);
  useEffect(() => {
    let alive = true;
    if (step === 3 && analysis === "tokenizer")
      void listTokenizers()
        .then((items) => {
          if (alive) {
            setCached(items);
            setCacheError("");
          }
        })
        .catch((error) => {
          if (alive) setCacheError(String(error));
        });
    return () => {
      alive = false;
    };
  }, [step, analysis]);
  const fields = [...new Set(dataset.files.flatMap((file) => file.data.fields))];
  const columns = useMemo(
    () => ({ a: projectDatasetColumn(dataset, left), b: projectDatasetColumn(dataset, right) }),
    [dataset, left, right],
  );
  const ready = dataset.records.length > 0 && !dataset.busy;
  const go = (next: number) => {
    if (next === 1 || ready) {
      setStep(next);
      if (next === 3) setVisited(true);
    }
  };
  const selected = ANALYSES.find((item) => item.id === analysis)!;
  return (
    <PageShell wide>
      <ToolPageHead title="数据集实验室" />
      <Stepper value={String(step)} onValueChange={(value) => go(Number(value))} activationMode="manual">
        <StepperList
          aria-label="数据集分析步骤"
          className="bg-background/90 sticky top-0 z-20 mb-4 grid min-w-0 grid-cols-3 gap-1 border-b py-2 backdrop-blur-sm"
        >
          {["准备数据", "选择分析", "计算与结果"].map((label, i) => (
            <StepperItem key={label} value={String(i + 1)} disabled={i > 0 && !ready}>
              <StepperTrigger
                aria-current={step === i + 1 ? "step" : undefined}
                disabled={i > 0 && !ready}
                className="focus-windows hover:bg-accent data-[state=active]:bg-accent data-[state=active]:text-foreground data-[state=active]:after:bg-primary disabled:text-text-disabled relative h-auto min-h-11 w-full min-w-0 justify-start gap-2 rounded-md px-2 py-2 text-left whitespace-normal after:absolute after:right-2 after:bottom-0 after:left-2 after:h-0.5 after:rounded-full disabled:opacity-100"
              >
                <StepperIndicator className="size-6 font-mono" />
                <StepperTitle className="min-w-0 text-xs leading-5 sm:text-sm">{label}</StepperTitle>
              </StepperTrigger>
            </StepperItem>
          ))}
        </StepperList>
        {step === 1 && (
          <StepperContent value="1" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">数据与样本</h2>
              <div className="flex gap-2">
                <Button disabled={!ready} onClick={() => go(2)}>
                  下一步：选择分析
                </Button>
              </div>
            </div>
            <DatasetInput scope={SCOPE} label="分析数据集" previewRows={16} previewInitially />
          </StepperContent>
        )}
        {step === 2 && (
          <StepperContent value="2" className="space-y-4">
            <p className="text-muted-foreground text-sm">
              {dataset.files.length} 个文件 · {dataset.records.length} 条入选记录 ·{" "}
              {dataset.records.filter((row) => row.error).length} 条输入异常
            </p>
            <div className="responsive-fields">
              {ANALYSES.map((item) => (
                <div key={item.id} className="flex items-center gap-2 rounded-lg border p-3">
                  <Button
                    className="min-w-0 flex-1 justify-start"
                    variant={analysis === item.id ? "default" : "ghost"}
                    aria-pressed={analysis === item.id}
                    onClick={() => setAnalysis(item.id)}
                  >
                    {item.label}
                  </Button>
                  <HelpTooltip label={`${item.label}适用条件`}>{item.help}</HelpTooltip>
                </div>
              ))}
            </div>
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => go(1)}>
                上一步：准备数据
              </Button>
              <Button disabled={!ready} onClick={() => go(3)}>
                下一步：配置与计算
              </Button>
            </div>
          </StepperContent>
        )}
        <StepperContent value="3" forceMount hidden={step !== 3} className="space-y-4">
          <Suspense
            fallback={
              <p role="status" className="text-muted-foreground text-sm">
                加载分析工具…
              </p>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-1">
                <h2 className="text-sm font-semibold">{selected.label}</h2>
                {analysis === "generation" && (
                  <HelpTooltip label="生成文本评分含义">
                    衡量候选与参考文本的字面重合，不代表事实正确性。只有相同数据、分词和参数下的分数才适合比较。
                  </HelpTooltip>
                )}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <span className="text-muted-foreground text-xs tabular-nums">
                  {dataset.records.length} 条入选记录 · 来源：
                  {dataset.files.map((file) => file.data.name).join("、") || "未选择"}
                </span>
                <Button size="sm" variant="outline" onClick={() => go(2)}>
                  更换分析
                </Button>
              </div>
            </div>
            {!ready && (
              <Alert>
                <AlertDescription>请先返回第一步导入数据。</AlertDescription>
              </Alert>
            )}
            {visited && ready && analysis === "tokenizer" && (
              <>
                <div className="flex items-center gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to="/nlp?tab=manage">管理 / 下载 Tokenizer</Link>
                  </Button>
                  <HelpTooltip label="分词器缓存说明">
                    使用本机已缓存分词器；下载后返回本页，数据和采样设置仍保留。
                  </HelpTooltip>
                </div>
                {cacheError && (
                  <Alert>
                    <AlertDescription>{cacheError}</AlertDescription>
                  </Alert>
                )}
                <TokenizerCorpusBenchmark cached={cached} special={false} scope={SCOPE} showInput={false} />
              </>
            )}
            {visited && ready && analysis === "comparison" && (
              <>
                <div className="responsive-fields">
                  {[
                    { label: "文本 A 列", value: left, set: setLeft },
                    { label: "文本 B 列", value: right, set: setRight },
                  ].map((item) => (
                    <label key={item.label} className="space-y-2 text-xs">
                      {item.label}
                      <NativeSelect className="w-full" value={item.value} onChange={(e) => item.set(e.target.value)}>
                        {!fields.includes(item.value) && (
                          <NativeSelectOption value={item.value}>请选择列</NativeSelectOption>
                        )}
                        {fields.map((field) => (
                          <NativeSelectOption key={field}>{field}</NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </label>
                  ))}
                </div>
                {left === right || !fields.includes(left) || !fields.includes(right) ? (
                  <p className="text-muted-foreground text-sm">请选择两个不同的文本列。</p>
                ) : (
                  <DatasetComparison
                    prepared={columns}
                    onReplay={(a, b) => {
                      diff.setText(a);
                      diff.setSecondaryText(b);
                      navigate("/nlp/diff");
                    }}
                  />
                )}
              </>
            )}
            {visited && ready && analysis === "generation" && <GenerationEvaluation scope={SCOPE} />}
            {visited && ready && analysis === "unicode" && (
              <UnicodeDataset
                scope={SCOPE}
                showInput={false}
                onInspect={(text) => {
                  unicode.setText(text);
                  navigate("/nlp/unicode");
                }}
              />
            )}
          </Suspense>
        </StepperContent>
      </Stepper>
    </PageShell>
  );
}
