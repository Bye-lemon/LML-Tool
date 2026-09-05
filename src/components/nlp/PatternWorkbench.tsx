import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import {
  exportPatternExperiment,
  type PatternMethod,
  type PatternRequest,
  type PatternResult,
} from "@/lib/nlp-pattern";
import { runPatternWorker } from "@/lib/nlp-pattern-client";
import { useNlpResource } from "@/lib/nlp-resources";

const EXAMPLES = {
  aho: {
    text: "在 retrieval augmented generation 中检查 RAG、generation、augmented generation 的重叠。\n模型词表：Qwen、Qwen3、Qwen3-0.6B。\nhe she hers his",
    patterns: "generation\naugmented generation\nRAG\nQwen\nQwen3\nQwen3-0.6B\nhe\nshe\nhers\nhis",
  },
  kmp: { text: "ababababac\n重复前缀 aaaaab 与完整模式 ababac\n中文模式可直接输入。", patterns: "ababac" },
  glob: {
    text: "data/train.jsonl\ndata/zh/train.jsonl\ndata/train.parquet\nmodels/Qwen/tokenizer.json\nmodels/tokenizer.json",
    patterns: "data/**/*.jsonl\nmodels/**/tokenizer.json",
  },
};
export function PatternWorkbench({
  method,
  initialRequest,
}: {
  method: PatternMethod;
  initialRequest?: Omit<PatternRequest, "text" | "method">;
}) {
  const { text, setText } = useNlpWorkspace("/nlp/regex");
  const [patternSource, setPatternSource] = useState(initialRequest?.patternSource ?? EXAMPLES[method].patterns);
  const [patternFormat, setPatternFormat] = useState<PatternRequest["patternFormat"]>(
    initialRequest?.patternFormat ?? "lines",
  );
  const [overlap, setOverlap] = useState<PatternRequest["overlap"]>(initialRequest?.overlap ?? "all");
  const [ignoreAsciiCase, setIgnoreAsciiCase] = useState(initialRequest?.ignoreAsciiCase ?? false);
  const [result, setResult] = useState<PatternResult | null>(null);
  const [requestSnapshot, setRequestSnapshot] = useState<PatternRequest | null>(null);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [filter, setFilter] = useState("");
  const [visible, setVisible] = useState(100);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const controller = useRef<AbortController | null>(null);
  const importVersion = useRef(0);
  useNlpResource({
    source: "模式匹配实验报告",
    kind: "json",
    filename: "pattern-experiment.json",
    description: "输入、模式集合、算法设置和完整匹配统计",
    getText: useCallback(
      () => (result && requestSnapshot ? exportPatternExperiment(requestSnapshot, result) : ""),
      [result, requestSnapshot],
    ),
    enabled: !!result && !!requestSnapshot,
  });
  useEffect(() => {
    controller.current?.abort();
    setResult(null);
    setRequestSnapshot(null);
    setRange(null);
    setFilter("");
    setVisible(100);
    setBusy(false);
    setError("");
    return () => controller.current?.abort();
  }, [text, method, patternSource, patternFormat, overlap, ignoreAsciiCase]);
  useEffect(
    () => () => {
      importVersion.current++;
    },
    [],
  );
  async function run() {
    controller.current?.abort();
    const task = new AbortController();
    controller.current = task;
    const request = { text, method, patternSource, patternFormat, overlap, ignoreAsciiCase };
    setBusy(true);
    setError("");
    setResult(null);
    setRequestSnapshot(null);
    setRange(null);
    try {
      const next = await runPatternWorker(request, task.signal);
      if (!task.signal.aborted) {
        setResult(next);
        setRequestSnapshot(request);
      }
    } catch (error) {
      if (!task.signal.aborted) setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (!task.signal.aborted) setBusy(false);
    }
  }
  const matches = result?.matches.filter((match) => !filter || result.patterns[match.patternIndex].id === filter) ?? [];
  const select = (start: number, end: number) => {
    setRange({ start, end });
    input.current?.focus();
    input.current?.setSelectionRange(start, end);
  };
  function download() {
    if (!result || !requestSnapshot) return;
    const url = URL.createObjectURL(
      new Blob([exportPatternExperiment(requestSnapshot, result)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "pattern-experiment.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(20rem,1fr)]">
        <section className="bg-card space-y-3 rounded-xl border p-5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="pattern-corpus" className="font-medium">
              测试文本
            </label>
            <span className="text-muted-foreground text-xs">{text.length.toLocaleString()} UTF-16</span>
          </div>
          <Textarea
            ref={input}
            id="pattern-corpus"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="min-h-80 font-mono leading-relaxed"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setText(EXAMPLES[method].text);
              setPatternSource(EXAMPLES[method].patterns);
              setPatternFormat("lines");
            }}
          >
            载入{method === "aho" ? "重叠词典" : method === "kmp" ? "重复前缀" : "路径筛选"}实验
          </Button>
          {range && (
            <div className="space-y-2 border-t pt-3">
              <p className="text-muted-foreground text-xs">
                定位 UTF-16 [{range.start}, {range.end})
              </p>
              <pre className="max-h-36 overflow-auto rounded-md border p-3 font-mono text-xs break-all whitespace-pre-wrap">
                {text.slice(Math.max(0, range.start - 160), range.start)}
                <mark>{text.slice(range.start, range.end) || "ε"}</mark>
                {text.slice(range.end, range.end + 160)}
              </pre>
            </div>
          )}
        </section>
        <section className="bg-card space-y-3 rounded-xl border p-5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="pattern-set" className="font-medium">
              {method === "kmp" ? "单个字面量模式" : "模式集合"}
            </label>
            <select
              className="bg-background rounded-md border p-2 text-xs"
              aria-label="模式集合格式"
              value={patternFormat}
              onChange={(event) => setPatternFormat(event.target.value as PatternRequest["patternFormat"])}
            >
              <option value="lines">每行一个</option>
              <option value="json">JSON 集合</option>
            </select>
          </div>
          <Textarea
            id="pattern-set"
            value={patternSource}
            onChange={(event) => {
              importVersion.current++;
              setPatternSource(event.target.value);
            }}
            className="min-h-56 font-mono text-sm"
          />
          <label htmlFor="pattern-import-file" className="block space-y-2 text-xs">
            从文件导入模式集合
            <Input
              id="pattern-import-file"
              aria-label="导入模式集合文件"
              type="file"
              accept=".txt,.json"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                const version = ++importVersion.current;
                if (file.size > 256 * 1024) {
                  setError("模式集合文件最多 256 KiB。");
                  return;
                }
                try {
                  const source = await file.text();
                  if (version === importVersion.current) {
                    setPatternSource(source);
                    setPatternFormat(file.name.toLowerCase().endsWith(".json") ? "json" : "lines");
                  }
                } catch {
                  if (version === importVersion.current) setError("无法读取模式集合文件。");
                }
              }}
            />
          </label>
          <p className="text-muted-foreground text-xs">
            逐行格式跳过空行，保留模式首尾空格。JSON 支持字符串数组或 {`{id, pattern, label?}`}{" "}
            数组；相同文本可保留多个不同 ID。
          </p>
        </section>
      </div>
      <section className="bg-card mt-5 space-y-3 rounded-xl border p-5">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">
            重叠策略
            <select
              aria-label="重叠策略"
              className="bg-background rounded-md border p-2"
              value={overlap}
              onChange={(event) => setOverlap(event.target.value as PatternRequest["overlap"])}
            >
              <option value="all">全部匹配，保留重叠</option>
              <option value="leftmost-first">最左优先，同位置按模式顺序</option>
              <option value="leftmost-longest">最左最长，同长度按模式顺序</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={ignoreAsciiCase}
              onChange={(event) => setIgnoreAsciiCase(event.target.checked)}
            />
            忽略 ASCII 大小写
          </label>
          <Button disabled={busy} onClick={() => void run()}>
            {busy ? "执行中…" : "运行匹配实验"}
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
        </div>
        <p className="text-muted-foreground text-xs">
          {method === "glob"
            ? "路径 Glob 子集：每行匹配完整路径；* / ? 不跨目录，独立目录段 ** 可跨目录，**/ 可匹配零层目录。统一 \\ 为 /，包含点文件；不支持 []、{}、!、转义或 extglob。"
            : "KMP 与 Aho–Corasick 按 UTF-16 单元精确匹配。ASCII 大小写折叠保留原始位置；不会执行 Unicode 规范化或语言分词。"}{" "}
          重叠消解在完整候选集合上执行；排除重叠会影响每模式保留数。
        </p>
        <p className="text-muted-foreground text-xs">
          输入最多 1 Mi 个 UTF-16 单元、256 个模式，总模式长度 32,768；候选最多 20,000。超过容量或 2
          秒预算则停止并报错，不返回部分统计。
        </p>
      </section>
      {error && (
        <Alert variant="destructive" className="mt-5">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {result && (
        <section className="bg-card mt-5 space-y-5 rounded-xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-medium">匹配报告</h2>
            <Button variant="outline" onClick={download}>
              导出可复现实验 JSON（含原文）
            </Button>
          </div>
          <div className="bg-muted/40 grid grid-cols-2 gap-4 rounded-lg p-4 lg:grid-cols-4">
            {[
              ["候选 / 保留", `${result.stats.candidates} / ${result.stats.retained}`],
              ["覆盖 UTF-16", `${result.stats.coveredUnits} / ${result.stats.textUnits}`],
              [
                "编译 / 搜索 / 消解 ms",
                `${result.stats.compileMs.toFixed(2)} / ${result.stats.searchMs.toFixed(2)} / ${result.stats.resolveMs.toFixed(2)}`,
              ],
              [
                method === "glob" ? "逐行规则测试次数" : "状态数 / 扫描及失败转移步数",
                method === "glob" ? result.stats.searchSteps : `${result.stats.states} / ${result.stats.searchSteps}`,
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-1 font-mono text-sm">{value}</p>
              </div>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            耗时为单次 Worker
            内测量，不含线程启动及传输；仅用于当前样本诊断，不是跨算法性能结论。覆盖长度按保留匹配的区间并集计算。
          </p>
          <div className="max-h-60 overflow-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/40">
                <tr>
                  {["ID / 标签", "模式", "候选", "保留", "首次位置"].map((title) => (
                    <th key={title} className="p-3 font-medium">
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.perPattern.map((stats, index) => (
                  <tr key={stats.id} className="border-t">
                    <td className="p-3">
                      <button
                        className="underline decoration-dotted underline-offset-4"
                        onClick={() => {
                          setFilter(stats.id);
                          setVisible(100);
                        }}
                      >
                        {stats.id} · {result.patterns[index].label}
                      </button>
                    </td>
                    <td className="max-w-96 p-3 font-mono text-xs break-all">{result.patterns[index].pattern}</td>
                    <td className="p-3 font-mono">{stats.candidates}</td>
                    <td className="p-3 font-mono">{stats.retained}</td>
                    <td className="p-3 font-mono">{stats.first ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-sm font-medium">保留匹配 · {matches.length} 条</h3>
            <select
              aria-label="筛选模式命中"
              className="bg-background rounded-md border p-2 text-xs"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setVisible(100);
              }}
            >
              <option value="">全部模式</option>
              {result.patterns.map((pattern) => (
                <option key={pattern.id} value={pattern.id}>
                  {pattern.id} · {pattern.label}
                </option>
              ))}
            </select>
          </div>
          <div className="max-h-96 divide-y overflow-auto rounded-lg border">
            {matches.slice(0, visible).map((match, index) => (
              <button
                key={`${match.patternIndex}-${match.start}-${match.end}-${index}`}
                className="hover:bg-muted block w-full space-y-1 p-3 text-left"
                onClick={() => select(match.start, match.end)}
              >
                <span className="text-muted-foreground text-xs">
                  {result.patterns[match.patternIndex].id} · 行 {match.line} · [{match.start}, {match.end})
                </span>
                <span className="block truncate font-mono text-sm">
                  {text.slice(match.start, match.end) || "ε（空匹配）"}
                </span>
              </button>
            ))}
            {!matches.length && (
              <p className="text-muted-foreground p-5 text-sm">没有符合当前方法、模式和重叠策略的匹配。</p>
            )}
          </div>
          {matches.length > visible && (
            <Button size="sm" variant="outline" onClick={() => setVisible((value) => value + 100)}>
              再显示 100 条
            </Button>
          )}
          {range && <TextTransfer text={text.slice(range.start, range.end)} source="模式匹配实验室" />}
        </section>
      )}
    </>
  );
}
