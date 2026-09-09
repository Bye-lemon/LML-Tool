import { Checkbox } from "@/components/ui/checkbox";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import { HelpTooltip } from "@/components/ui/tooltip";
import { LabModeTabs } from "@/components/layout/LabModeTabs";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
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
import { type RegexRequest, type RegexResult } from "@/lib/nlp-regex";
import { RegexStructureGraph } from "@/components/nlp/RegexStructureGraph";
import { useNlpResource } from "@/lib/nlp-resources";

export default function RegexPage() {
  return (
    <PageShell>
      <ToolPageHead kicker="NLP 工具箱" title="正则实验室" actions={<NlpShareButton />} />
      <RegexWorkbench />
    </PageShell>
  );
}
function RegexWorkbench() {
  const { text, setText } = useNlpWorkspace("/nlp/regex");
  const [pattern, setPattern] = useState<string>("");
  const [flags, setFlags] = useState<string>("u");
  const [batch, setBatch] = useState(false);

  const [replacement, setReplacement] = useState<string>("");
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
      <section className="bg-card space-y-4 rounded-xl border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
          <LabModeTabs
            label="正则操作"
            value={mode}
            onChange={setMode}
            options={[
              { value: "extract", label: "提取与检查" },
              { value: "replace", label: "替换预览" },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <HelpTooltip label="正则运行范围">
            自动全局匹配；支持 g i m s u y。输入最多 65,536 个 UTF-16 单元、5,000 行；输出最多 2,000 个匹配、 10,000
            个捕获组、2 Mi 个 UTF-16 单元。超过 2 秒自动终止。位置均为 UTF-16 偏移。
          </HelpTooltip>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={batch} onCheckedChange={(event) => setBatch(event === true)} />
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
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            {" "}
            <label htmlFor="regex-input" className="font-medium">
              输入文本
            </label>
            <Textarea
              ref={input}
              id="regex-input"
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="h-[clamp(10rem,28dvh,24rem)] min-h-32 resize-y font-mono"
            />
          </div>
          <div className="space-y-3">
            {" "}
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
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {[
                { flag: "i", label: "忽略大小写" },
                { flag: "m", label: "多行锚点" },
                { flag: "s", label: "点匹配换行" },
                { flag: "u", label: "Unicode" },
              ].map((item) => (
                <label key={item.flag} className="flex items-center gap-1.5 text-xs">
                  <Checkbox
                    checked={flags.includes(item.flag)}
                    onCheckedChange={(event) =>
                      setFlags(event === true ? flags + item.flag : flags.replaceAll(item.flag, ""))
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
          </div>
        </div>{" "}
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
                <mark className="search-match">
                  {range.start === range.end ? "▏" : text.slice(range.start, range.end)}
                </mark>
                {text.slice(range.end)}
              </>
            ) : result.matches.length ? (
              <>
                {result.matches.map((match, index) => (
                  <Fragment key={index}>
                    {text.slice(index === 0 ? 0 : result.matches[index - 1].end, match.start)}
                    <mark className="search-match" title={`匹配 ${index + 1} · [${match.start}, ${match.end})`}>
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
