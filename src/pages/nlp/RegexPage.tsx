import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { FlaskConical, Play, Search, Replace } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { StaggerList } from "@/components/layout/motion";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { runRegexWorker } from "@/lib/nlp-regex-client";
import { REGEX_PRESETS, type RegexRequest, type RegexResult } from "@/lib/nlp-regex";
import { PatternWorkbench } from "@/components/nlp/PatternWorkbench";
import { RegexStructureGraph } from "@/components/nlp/RegexStructureGraph";
import type { PatternMethod } from "@/lib/nlp-pattern";
import { useNlpResource } from "@/lib/nlp-resources";
import { useWorkbenchMode } from "@/lib/nlp-workbench-mode";
import { WorkbenchModeTabs } from "@/components/nlp/DatasetInput";
import { PatternEvaluation } from "@/components/nlp/PatternEvaluation";
import type { EvaluationRule } from "@/lib/nlp-pattern-evaluation";

export default function RegexPage() {
  const [method, setMethod] = useState<PatternMethod | "regex">("regex");
  const [workbenchMode, setWorkbenchMode] = useWorkbenchMode("/nlp/regex");
  const { setText } = useNlpWorkspace("/nlp/regex");
  const [seed, setSeed] = useState<{ rule: EvaluationRule; id: number } | null>(null);
  return (
    <PageShell>
      <ToolPageHead
        kicker="NLP / LLM ENGINEERING"
        title="模式匹配实验室"
        lead="选择匹配方法，定义单个模式或词典，再检查重叠命中、捕获内容与正则语法结构。"
      />
      <WorkbenchModeTabs value={workbenchMode} onChange={setWorkbenchMode} />
      <PatternEvaluation
        active={workbenchMode === "dataset"}
        onInspect={(text, rule) => {
          setText(text);
          setMethod(rule.method);
          setSeed((previous) => ({ rule, id: (previous?.id ?? 0) + 1 }));
          setWorkbenchMode("sample");
        }}
      />
      {workbenchMode === "sample" && (
        <>
          <section className="mb-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4" aria-label="选择匹配方法">
            {[
              { id: "kmp", title: "KMP · 单模式", detail: "验证固定词片段、特殊标记。前缀表避免重复回退扫描。" },
              { id: "aho", title: "Aho–Corasick · 多模式", detail: "同一扫描匹配词典，检查术语嵌套、重叠与优先级。" },
              { id: "regex", title: "JavaScript Regex", detail: "分析规则、捕获组、断言与替换。真实 AST 关联源码。" },
              { id: "glob", title: "路径 Glob 子集", detail: "逐行筛选语料或模型路径，使用 *、** 与 ?。" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={method === item.id}
                onClick={() => setMethod(item.id as PatternMethod | "regex")}
                className={`interactive-card rounded-xl border p-4 text-left ${method === item.id ? "border-foreground/50 bg-muted/60" : "bg-card"}`}
              >
                <span className="block text-sm font-medium">{item.title}</span>
                <span className="text-muted-foreground mt-2 block text-xs leading-relaxed">{item.detail}</span>
              </button>
            ))}
          </section>
          {method === "regex" ? (
            <RegexWorkbench key={seed?.id} initialRule={seed?.rule.method === "regex" ? seed.rule : undefined} />
          ) : (
            <PatternWorkbench
              key={seed?.id}
              method={method}
              initialRequest={
                seed && seed.rule.method === method
                  ? {
                      patternSource: seed.rule.source,
                      patternFormat: seed.rule.format,
                      overlap: seed.rule.overlap,
                      ignoreAsciiCase: seed.rule.ignoreAsciiCase,
                    }
                  : undefined
              }
            />
          )}
        </>
      )}
    </PageShell>
  );
}

function RegexWorkbench({ initialRule }: { initialRule?: EvaluationRule }) {
  const { text, setText } = useNlpWorkspace("/nlp/regex");
  const [pattern, setPattern] = useState<string>(initialRule?.source ?? REGEX_PRESETS[0].pattern);
  const [flags, setFlags] = useState<string>(initialRule?.flags ?? REGEX_PRESETS[0].flags);
  const [batch, setBatch] = useState(false);
  const [preset, setPreset] = useState<string>(initialRule ? "" : "date");
  const [replacement, setReplacement] = useState<string>(REGEX_PRESETS[0].replacement);
  const [mode, setMode] = useState<"extract" | "replace">("extract");
  const [undo, setUndo] = useState<string[]>([]);
  const [result, setResult] = useState<RegexResult | null>(null);
  const [snapshot, setSnapshot] = useState<RegexRequest | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [visible, setVisible] = useState(50);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const patternInput = useRef<HTMLInputElement>(null);
  useNlpResource({
    source: "正则匹配实验报告",
    kind: "json",
    filename: "regex-experiment.json",
    description: "表达式、原文、提取或替换设置与完整结果",
    getText: useCallback(
      () =>
        result && snapshot
          ? JSON.stringify(
              { schema: "lml-pattern-experiment", version: 1, method: "regex", request: snapshot, result },
              null,
              2,
            )
          : "",
      [result, snapshot],
    ),
    enabled: !!result && !!snapshot,
  });
  useEffect(() => {
    controller.current?.abort();
    setBusy(false);
    setResult(null);
    setSnapshot(null);
    setRange(null);
    setError("");
    return () => controller.current?.abort();
  }, [text, pattern, flags, batch, replacement, mode]);
  async function run() {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setResult(null);
    setError("");
    setRange(null);
    setVisible(50);
    try {
      const request = { text, pattern, flags, batch, ...(mode === "replace" ? { replacement } : {}) };
      const next = await runRegexWorker(request, current.signal);
      if (!current.signal.aborted) {
        setResult(next);
        setSnapshot(request);
      }
    } catch (failure) {
      if (!current.signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }
  function select(start: number, end: number) {
    setRange({ start, end });
    input.current?.focus();
    input.current?.setSelectionRange(start, end);
  }
  const jsonl = result
    ? (batch
        ? result.records.map((record) => ({
            ...record,
            matches: result.matches.filter((match) => match.line === record.line),
          }))
        : result.matches
      )
        .map((record) => JSON.stringify(record))
        .join("\n")
    : "";
  const selectedPreset = REGEX_PRESETS.find((item) => item.id === preset);
  function applyPreset(id: string) {
    const selected = REGEX_PRESETS.find((item) => item.id === id);
    if (!selected) return;
    setPreset(id);
    setPattern(selected.pattern);
    setFlags(selected.flags);
    setReplacement(selected.replacement);
  }
  function download() {
    const url = URL.createObjectURL(new Blob([jsonl], { type: "application/x-ndjson;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "regex-results.jsonl";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div>
      <details className="mb-5 rounded-lg border px-4 py-3">
        <summary className="cursor-pointer text-sm">载入基础规则示例</summary>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground mr-1 text-xs">规则预设</span>
          {REGEX_PRESETS.map((item) => (
            <Button
              key={item.id}
              variant={preset === item.id ? "secondary" : "outline"}
              size="sm"
              onClick={() => applyPreset(item.id)}
            >
              {item.label}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            disabled={!selectedPreset}
            onClick={() => {
              if (selectedPreset) {
                setUndo((previous) => [...previous.slice(-19), text]);
                setText(selectedPreset.example);
                applyPreset(selectedPreset.id);
              }
            }}
          >
            <FlaskConical className="size-3.5" />
            载入规则示例
          </Button>
        </div>
      </details>
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <div className="bg-muted inline-flex rounded-lg p-1">
            <Button
              size="sm"
              variant={mode === "extract" ? "secondary" : "ghost"}
              aria-pressed={mode === "extract"}
              onClick={() => setMode("extract")}
            >
              <Search className="size-3.5" />
              提取与检查
            </Button>
            <Button
              size="sm"
              variant={mode === "replace" ? "secondary" : "ghost"}
              aria-pressed={mode === "replace"}
              onClick={() => setMode("replace")}
            >
              <Replace className="size-3.5" />
              替换预览
            </Button>
          </div>
          <span className="text-muted-foreground text-xs">JavaScript RegExp · 本地 Worker 执行</span>
        </div>
        <label htmlFor="regex-input" className="font-medium">
          输入文本
        </label>
        <Textarea
          ref={input}
          id="regex-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="min-h-48 font-mono"
        />
        <div className="grid gap-3 md:grid-cols-[1fr_8rem]">
          <div>
            <label htmlFor="regex-pattern" className="text-sm">
              正则表达式（不含 / 分隔符）
            </label>
            <Input
              ref={patternInput}
              id="regex-pattern"
              value={pattern}
              onChange={(event) => {
                setPattern(event.target.value);
                setPreset("");
              }}
              className="font-mono"
            />
          </div>
          <div>
            <label htmlFor="regex-flags" className="text-sm">
              标志
            </label>
            <Input id="regex-flags" value={flags} onChange={(event) => setFlags(event.target.value)} />
          </div>
        </div>
        {selectedPreset && <p className="text-muted-foreground text-xs">{selectedPreset.description}</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {[
            { flag: "i", label: "忽略大小写" },
            { flag: "m", label: "多行锚点" },
            { flag: "s", label: "点匹配换行" },
            { flag: "u", label: "Unicode" },
          ].map((item) => (
            <label key={item.flag} className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={flags.includes(item.flag)}
                onChange={(event) =>
                  setFlags(event.target.checked ? flags + item.flag : flags.replaceAll(item.flag, ""))
                }
              />
              <code>{item.flag}</code> {item.label}
            </label>
          ))}
        </div>
        {mode === "replace" && (
          <div className="space-y-2 rounded-lg border p-3">
            <label htmlFor="regex-replacement" className="text-sm font-medium">
              替换模板
            </label>
            <Textarea
              id="regex-replacement"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
              className="min-h-20 font-mono"
              placeholder="留空可删除所有匹配"
            />
            <p className="text-muted-foreground text-xs">
              支持 $&（完整匹配）、$1–$99（编号组）、$&lt;name&gt;（命名组）、$$（美元符号）、$` / $'（前缀 /
              后缀）。换行请直接输入；不会执行脚本。
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={batch} onChange={(event) => setBatch(event.target.checked)} />
            逐行批量验证
          </label>
          <Button onClick={() => void run()} disabled={busy}>
            <Play className="size-3.5" />
            {mode === "replace" ? "运行替换预览" : "运行提取"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!undo.length}
            onClick={() => {
              setText(undo[undo.length - 1]);
              setUndo(undo.slice(0, -1));
            }}
          >
            撤销文本修改
          </Button>
          {busy && (
            <Button
              variant="outline"
              onClick={() => {
                controller.current?.abort();
                setBusy(false);
              }}
            >
              取消
            </Button>
          )}
          <span role="status" className="text-muted-foreground text-sm">
            {busy
              ? "提取中…"
              : result
                ? `${result.matches.length} 个匹配 · ${result.records.filter((record) => record.matched).length}/${result.records.length} 条记录命中`
                : ""}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          自动全局匹配；支持 g i m s u y。输入最多 65,536 个 UTF-16 单元、5,000 行；输出最多 2,000 个匹配、 10,000
          个捕获组、2 Mi 个 UTF-16 单元。超过 2 秒自动终止。位置均为 UTF-16 偏移。
        </p>
      </section>
      <RegexStructureGraph
        source={pattern}
        flags={flags}
        onSelect={(start, end) => {
          patternInput.current?.focus();
          patternInput.current?.setSelectionRange(start, end);
        }}
      />
      {error && (
        <Alert variant="destructive" className="mt-5">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {result && (
        <section className="bg-card mt-5 space-y-4 rounded-xl border p-5">
          {result.replacement && (
            <div className="space-y-3 border-b pb-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-medium">替换结果</h2>
                <span className="text-muted-foreground text-xs">
                  {result.replacement.count} 处匹配 · 长度 {result.replacement.text.length.toLocaleString()} UTF-16
                </span>
              </div>
              <Textarea aria-label="替换结果" readOnly value={result.replacement.text} className="min-h-40 font-mono" />
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={text === result.replacement.text}
                  onClick={() => {
                    if (result.replacement) {
                      setUndo((previous) => [...previous.slice(-19), text]);
                      setText(result.replacement.text);
                    }
                  }}
                >
                  应用到当前输入
                </Button>
                <TextTransfer text={result.replacement.text} source="模式匹配替换" />
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={download}>
              导出 JSONL
            </Button>
            <Button
              variant="outline"
              disabled={!snapshot}
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob(
                    [
                      JSON.stringify(
                        {
                          schema: "lml-pattern-experiment",
                          version: 1,
                          method: "regex",
                          engine: "JavaScript RegExp",
                          offsets: "UTF-16, [start,end)",
                          request: snapshot,
                          result,
                        },
                        null,
                        2,
                      ),
                    ],
                    { type: "application/json" },
                  ),
                );
                const link = document.createElement("a");
                link.href = url;
                link.download = "regex-experiment.json";
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              导出可复现实验 JSON（含原文）
            </Button>
            <TextTransfer text={result.matches.map((match) => match.value).join("\n")} source="模式匹配实验室" />
          </div>
          {result.truncated && (
            <Alert>
              <AlertDescription>
                达到匹配或输出容量上限，以下结果及导出仅包含已检查部分。为避免遗漏，未生成替换结果。
              </AlertDescription>
            </Alert>
          )}
          <div className="flex items-center justify-between">
            <h2 className="font-medium">原文定位</h2>
            {range && (
              <Button variant="ghost" size="sm" onClick={() => setRange(null)}>
                显示全部匹配
              </Button>
            )}
          </div>
          <pre className="max-h-64 overflow-auto rounded-md border p-3 text-sm break-all whitespace-pre-wrap">
            {range ? (
              <>
                {text.slice(0, range.start)}
                <mark className="bg-amber-200 text-black">
                  {range.start === range.end ? "▏" : text.slice(range.start, range.end)}
                </mark>
                {text.slice(range.end)}
              </>
            ) : result.matches.length ? (
              <>
                {result.matches.map((match, index) => (
                  <Fragment key={index}>
                    {text.slice(index === 0 ? 0 : result.matches[index - 1].end, match.start)}
                    <mark
                      className="bg-amber-200/70 text-black"
                      title={`匹配 ${index + 1} · [${match.start}, ${match.end})`}
                    >
                      {match.start === match.end ? "▏" : match.value}
                    </mark>
                  </Fragment>
                ))}
                {text.slice(result.matches[result.matches.length - 1].end)}
              </>
            ) : (
              text
            )}
          </pre>
          <p className="text-muted-foreground text-xs">
            点击匹配或捕获组，在原文中高亮并选中对应范围。未参与匹配的组记为 null。
          </p>
          {!result.matches.length && <p className="text-muted-foreground text-sm">没有匹配结果。</p>}
          <StaggerList className="grid gap-3 xl:grid-cols-2" staggerMs={8}>
            {result.matches.slice(0, visible).map((match, index) => (
              <div key={index} className="space-y-2 rounded-md border p-3">
                <Button variant="outline" size="sm" onClick={() => select(match.start, match.end)}>
                  #{index + 1} · 行 {match.line} · [{match.start}, {match.end})
                </Button>
                <pre className="overflow-auto text-xs break-all whitespace-pre-wrap">{JSON.stringify(match.value)}</pre>
                <div className="flex flex-wrap gap-2">
                  {match.captures.map((capture) => (
                    <Button
                      key={capture.name}
                      variant="ghost"
                      size="sm"
                      disabled={capture.start === null}
                      onClick={() => select(capture.start!, capture.end!)}
                      className="h-auto max-w-full break-all whitespace-normal"
                    >
                      组 {capture.name}: {JSON.stringify(capture.value)}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </StaggerList>
          {visible < result.matches.length && (
            <Button variant="outline" onClick={() => setVisible(visible + 50)}>
              再显示 50 个匹配
            </Button>
          )}
          {batch && (
            <details>
              <summary className="cursor-pointer text-sm">逐行验证记录（含未命中）</summary>
              <pre className="mt-3 max-h-64 overflow-auto text-xs whitespace-pre-wrap">
                {result.records
                  .map((record) => `行 ${record.line}: ${record.count} 个匹配 ${JSON.stringify(record.text)}`)
                  .join("\n")}
              </pre>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
