import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, FlaskConical, Upload } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { StaggerList } from "@/components/layout/motion";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import {
  cleanText,
  CLEANING_HINTS,
  CLEANING_LABELS,
  CLEANING_RECIPES,
  CLEANING_SAMPLE,
  DEFAULT_CLEANING_STEPS,
  parseCleaningRecipe,
  serializeCleaningRecipe,
  stepsForRecipe,
  type CleaningStep,
} from "@/lib/nlp-cleaning";

function downloadText(text: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TextCleaningPage() {
  const { text, setText } = useNlpWorkspace("/nlp/cleaning");
  const [steps, setSteps] = useState(DEFAULT_CLEANING_STEPS);
  const [undo, setUndo] = useState<string[]>([]);
  const [stepHistory, setStepHistory] = useState<CleaningStep[][]>([]);
  const [recipeJson, setRecipeJson] = useState("");
  const [recipeError, setRecipeError] = useState("");
  const [recipeStatus, setRecipeStatus] = useState("");
  const recipeFile = useRef<HTMLInputElement>(null);
  const result = useMemo(() => {
    try {
      return { ...cleanText(text, steps), error: "" };
    } catch (error) {
      return { text: "", reports: [], error: String(error) };
    }
  }, [text, steps]);
  function changeSteps(next: CleaningStep[]) {
    setStepHistory((previous) => [...previous.slice(-19), steps]);
    setSteps(next);
  }
  function move(index: number, direction: number) {
    const next = [...steps];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    changeSteps(next);
  }
  function importRecipe(value: string) {
    try {
      const next = parseCleaningRecipe(value);
      changeSteps(next);
      setRecipeJson(serializeCleaningRecipe(next));
      setRecipeError("");
      setRecipeStatus(`已导入配方，启用 ${next.filter((step) => step.enabled).length} 个步骤。原文未修改。`);
    } catch (error) {
      setRecipeError(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <PageShell>
      <ToolPageHead
        kicker="NLP 工具箱"
        title="文本清洗工作台"
        lead="从常用配方开始，逐步检查每次修改，确认结果后应用到当前输入。"
      />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground mr-1 text-xs">常用配方</span>
        {CLEANING_RECIPES.map((recipe) => (
          <Button
            key={recipe.id}
            variant="outline"
            size="sm"
            title={recipe.description}
            onClick={() => {
              changeSteps(stepsForRecipe(recipe.kinds));
              setRecipeStatus(recipe.description);
              setRecipeError("");
            }}
          >
            {recipe.label}
          </Button>
        ))}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setUndo((previous) => [...previous.slice(-19), text]);
            setText(CLEANING_SAMPLE);
            changeSteps(stepsForRecipe(CLEANING_RECIPES[1].kinds));
          }}
        >
          <FlaskConical className="size-3.5" />
          载入示例
        </Button>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <section className="bg-card space-y-3 rounded-xl border p-5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="clean-input" className="font-medium">
              原文
            </label>
            <span className="text-muted-foreground text-xs">{text.length.toLocaleString()} UTF-16</span>
          </div>
          <Textarea
            id="clean-input"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="min-h-56 font-mono leading-relaxed"
          />
          <div className="flex items-center justify-between gap-2 border-t pt-3">
            <h2 className="font-medium">结果预览</h2>
            <span className="text-muted-foreground text-xs">
              {result.error ? "—" : `${result.text.length.toLocaleString()} UTF-16`}
            </span>
          </div>
          <Textarea aria-label="清洗结果" readOnly value={result.text} className="min-h-56 font-mono leading-relaxed" />
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!!result.error || text === result.text}
              onClick={() => {
                setUndo((previous) => [...previous.slice(-19), text]);
                setText(result.text);
              }}
            >
              应用到当前输入
            </Button>
            <Button
              variant="outline"
              disabled={!undo.length}
              onClick={() => {
                setText(undo[undo.length - 1]);
                setUndo(undo.slice(0, -1));
              }}
            >
              撤销应用
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!!result.error}
              onClick={() => downloadText(result.text, "cleaned-text.txt", "text/plain;charset=utf-8")}
            >
              <Download className="size-3.5" />
              下载结果
            </Button>
            {!result.error && <TextTransfer text={result.text} source="文本清洗工作台" />}
          </div>
          <p className="text-muted-foreground text-xs">
            最多 65,536 个 UTF-16 单元。规范化和 HTML 提取按整篇计影响次数，其余按替换位置计数。
          </p>
        </section>
        <section className="bg-card space-y-3 rounded-xl border p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">清洗顺序</h2>
            <span className="text-muted-foreground text-xs">
              {steps.filter((step) => step.enabled).length} / {steps.length} 步启用
            </span>
          </div>
          <StaggerList className="divide-y" staggerMs={12}>
            {steps.map((step, index) => (
              <div key={step.kind} className="py-3">
                <div className="flex items-center gap-2">
                  <label className="flex flex-1 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={step.enabled}
                      onChange={() =>
                        changeSteps(
                          steps.map((item) => (item.kind === step.kind ? { ...item, enabled: !item.enabled } : item)),
                        )
                      }
                    />
                    {CLEANING_LABELS[step.kind]}
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`上移${CLEANING_LABELS[step.kind]}`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`下移${CLEANING_LABELS[step.kind]}`}
                    disabled={index === steps.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown className="size-3.5" />
                  </Button>
                </div>
                <p className="text-muted-foreground mt-1.5 pl-5 text-xs leading-relaxed">{CLEANING_HINTS[step.kind]}</p>
              </div>
            ))}
          </StaggerList>
          <Button
            variant="outline"
            disabled={!stepHistory.length}
            onClick={() => {
              setSteps(stepHistory[stepHistory.length - 1]);
              setStepHistory(stepHistory.slice(0, -1));
            }}
          >
            撤销步骤设置
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => changeSteps(DEFAULT_CLEANING_STEPS.map((step) => ({ ...step })))}
          >
            全部关闭
          </Button>
        </section>
      </div>
      {result.error ? (
        <Alert variant="destructive" className="mt-5">
          <AlertDescription>{result.error}</AlertDescription>
        </Alert>
      ) : (
        <section className="bg-card mt-5 space-y-4 rounded-xl border p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-medium">步骤影响</h2>
            <span className="text-muted-foreground text-xs">
              {result.reports.reduce((sum, report) => sum + report.changes, 0)} 次操作影响 · 长度{" "}
              {result.text.length - text.length > 0 ? "+" : ""}
              {result.text.length - text.length}
            </span>
          </div>
          {!result.reports.length && (
            <p className="text-muted-foreground text-sm">选择一个配方或启用步骤，在这里逐步查看处理前后的变化。</p>
          )}
          {result.reports.map((report, index) => (
            <details key={report.kind} className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm">
                {index + 1}. {CLEANING_LABELS[report.kind]} · 影响 {report.changes} 次 · 长度变化{" "}
                {report.delta > 0 ? "+" : ""}
                {report.delta}
              </summary>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
                  <p className="text-muted-foreground text-xs">步骤前</p>
                  <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">{report.before}</pre>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">步骤后</p>
                  <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">{report.after}</pre>
                </div>
              </div>
            </details>
          ))}
        </section>
      )}
      <details className="bg-card mt-5 rounded-xl border p-4">
        <summary className="cursor-pointer text-sm font-medium">保存与导入配方</summary>
        <p className="text-muted-foreground my-3 text-xs">
          JSON 只包含步骤与顺序，不含输入文本。导入先校验版本、步骤名称和重复项，原文保持不变。
        </p>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const value = serializeCleaningRecipe(steps);
              setRecipeJson(value);
              downloadText(value, "cleaning-recipe.json", "application/json");
            }}
          >
            <Download className="size-3.5" />
            导出配方 JSON
          </Button>
          <Button variant="outline" size="sm" onClick={() => recipeFile.current?.click()}>
            <Upload className="size-3.5" />
            导入配方文件
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setRecipeJson(serializeCleaningRecipe(steps))}>
            查看当前配方
          </Button>
          <input
            ref={recipeFile}
            type="file"
            className="hidden"
            accept=".json,application/json"
            aria-label="配方文件"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > 65536) {
                setRecipeError("配方文件最多 64 KiB。");
                return;
              }
              try {
                importRecipe(await file.text());
              } catch {
                setRecipeError("无法读取配方文件。");
              }
            }}
          />
        </div>
        <Textarea
          aria-label="配方 JSON"
          value={recipeJson}
          onChange={(event) => setRecipeJson(event.target.value)}
          placeholder={'{ "version": 1, "steps": [{ "kind": "newlines", "enabled": true }] }'}
          className="min-h-32 font-mono text-xs"
        />
        <Button
          className="mt-3"
          variant="outline"
          size="sm"
          disabled={!recipeJson.trim()}
          onClick={() => importRecipe(recipeJson)}
        >
          校验并导入 JSON
        </Button>
      </details>
      {recipeError && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{recipeError}</AlertDescription>
        </Alert>
      )}
      <p role="status" className="text-muted-foreground mt-3 text-xs">
        {recipeStatus}
      </p>
    </PageShell>
  );
}
