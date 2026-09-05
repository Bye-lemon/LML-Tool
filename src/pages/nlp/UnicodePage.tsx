import { useMemo, useRef, useState } from "react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { WorkbenchModeTabs } from "@/components/nlp/DatasetInput";
import { UnicodeDataset } from "@/components/nlp/UnicodeDataset";
import { useWorkbenchMode } from "@/lib/nlp-workbench-mode";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import {
  inspectUnicode,
  visibleCharacter,
  representUnicode,
  type NormalizationForm,
  type UnicodeRepresentation,
} from "@/lib/nlp-unicode";

export default function UnicodePage() {
  const [mode, setMode] = useWorkbenchMode("/nlp/unicode");
  const { text, setText } = useNlpWorkspace("/nlp/unicode");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [selection, setSelection] = useState<{ text: string; start: number; end: number } | null>(null);
  const active = selection?.text === text ? selection : null;
  const [form, setForm] = useState<NormalizationForm>("NFC");
  const [flagged, setFlagged] = useState(false);
  const [limit, setLimit] = useState(200);
  const [query, setQuery] = useState("");
  const [representation, setRepresentation] = useState<UnicodeRepresentation>("codepoints");
  const tooLong = text.length > 64000;
  const analysis = useMemo(() => inspectUnicode(tooLong ? "" : text), [text, tooLong]);
  const normalized = useMemo(() => (tooLong ? "" : text.normalize(form)), [text, form, tooLong]);
  const entries = analysis.entries.filter(
    (entry) =>
      (!flagged || entry.flags.length > 0) &&
      (!query ||
        [entry.character, entry.codepoint, entry.utf16, visibleCharacter(entry.character), ...entry.flags]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase())),
  );
  const encoded = useMemo(() => representUnicode(tooLong ? "" : text, representation), [text, representation, tooLong]);
  return (
    <PageShell>
      <ToolPageHead
        kicker="NLP 工具箱"
        title="Unicode 检查"
        lead="检查不可见字符、组合标记和字节编码，预览规范化结果。文本仅在本地处理。"
      />
      <WorkbenchModeTabs value={mode} onChange={setMode} />
      {mode === "dataset" ? (
        <UnicodeDataset
          onInspect={(value) => {
            setText(value);
            setMode("sample");
          }}
        />
      ) : (
        <>
          <section className="bg-card space-y-4 rounded-xl border p-5">
            <label htmlFor="unicode-input" className="text-sm font-medium">
              输入文本
            </label>
            <Textarea
              ref={inputRef}
              id="unicode-input"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setLimit(200);
              }}
              className="min-h-36 font-mono"
            />
            {active && (
              <div className="space-y-2 text-sm" aria-label="原文定位">
                <p>
                  已定位 UTF-16 [{active.start}, {active.end}) ·{" "}
                  {visibleCharacter(text.slice(active.start, active.end))}
                </p>
                <pre className="bg-muted max-h-36 overflow-auto rounded-lg p-3 break-all whitespace-pre-wrap">
                  {text.slice(Math.max(0, active.start - 120), active.start)}
                  <mark>{visibleCharacter(text.slice(active.start, active.end))}</mark>
                  {text.slice(active.end, active.end + 120)}
                </pre>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Button variant="outline" size="sm" onClick={() => setText("你好 👨‍👩‍👧‍👦\ne\u0301 / é / Ａ\u00a0B\u200bC")}>
                填入示例
              </Button>
              <span>
                {text.length.toLocaleString()} UTF-16 单元 · {analysis.entries.length.toLocaleString()} 码点 ·{" "}
                {analysis.graphemes.toLocaleString()} 字素簇 · {analysis.bytes.toLocaleString()} UTF-8 字节
              </span>
            </div>
            {tooLong && (
              <Alert variant="destructive">
                <AlertDescription>最多分析 64,000 个 UTF-16 单元，请缩小文本后重试。</AlertDescription>
              </Alert>
            )}
          </section>
          <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(20rem,1fr)]">
            <section className="bg-card min-w-0 space-y-4 rounded-xl border p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-medium">字符明细</h2>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={flagged}
                    onChange={(event) => {
                      setFlagged(event.target.checked);
                      setLimit(200);
                    }}
                  />
                  仅显示空白、控制、组合与全半角字符
                </label>
              </div>
              <Input
                aria-label="搜索字符或码点"
                placeholder="搜索字符、U+200B、零宽、全角…"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setLimit(200);
                }}
              />
              <p className="text-muted-foreground text-xs">
                显示 {entries.length} / {analysis.entries.length} 个码点 ·{" "}
                {analysis.entries.filter((entry) => entry.flags.length).length} 个带特征标记的字符
              </p>
              <p className="text-muted-foreground text-xs">
                位置从 0 开始，按 UTF-16 计数；字素簇表示一个用户感知字符。孤立代理项编码成 UTF-8 时会替换为 U+FFFD。
              </p>
              <div className="max-h-[28rem] overflow-auto rounded-md border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-card text-muted-foreground sticky top-0">
                    <tr>
                      {["位置 / 字素簇", "字符", "码点", "UTF-16", "UTF-8", "特征"].map((label) => (
                        <th key={label} className="border-b px-3 py-2 font-medium">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {entries.slice(0, limit).map((entry) => (
                      <tr key={entry.offset} className="border-b last:border-0">
                        <td className="px-3 py-2">
                          {entry.offset} / {entry.grapheme}
                        </td>
                        <td className="max-w-48 px-3 py-2 font-mono break-all">
                          <button
                            type="button"
                            className="underline decoration-dotted underline-offset-4"
                            aria-label={`定位 ${entry.codepoint}，位置 ${entry.offset}`}
                            onClick={() => {
                              const end = entry.offset + entry.character.length;
                              setSelection({ text, start: entry.offset, end });
                              inputRef.current?.focus();
                              inputRef.current?.setSelectionRange(entry.offset, end);
                              inputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
                            }}
                          >
                            <bdi>{visibleCharacter(entry.character)}</bdi>
                          </button>
                        </td>
                        <td className="px-3 py-2 font-mono">{entry.codepoint}</td>
                        <td className="px-3 py-2 font-mono">{entry.utf16}</td>
                        <td className="px-3 py-2 font-mono">{entry.utf8}</td>
                        <td className="px-3 py-2">{entry.flags.join("、") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {entries.length === 0 && (
                <p className="text-muted-foreground text-sm">
                  {text ? "没有符合条件的字符。" : "输入文本后查看字符明细。"}
                </p>
              )}
              {entries.length > limit && (
                <Button variant="outline" onClick={() => setLimit((value) => value + 200)}>
                  再显示 200 项（{limit} / {entries.length}）
                </Button>
              )}
            </section>
            <section className="bg-card min-w-0 space-y-4 rounded-xl border p-5">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-medium">规范化预览</h2>
                <select
                  aria-label="规范化形式"
                  value={form}
                  onChange={(event) => setForm(event.target.value as NormalizationForm)}
                  className="bg-background rounded-md border px-3 py-2 text-sm"
                >
                  {["NFC", "NFD", "NFKC", "NFKD"].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
                <span className="text-muted-foreground text-sm">
                  {normalized === text ? "内容无变化" : "预览有变化，尚未修改输入"}
                </span>
              </div>
              <Alert>
                <AlertDescription>
                  NFC / NFD 处理规范等价字符；NFKC / NFKD
                  还会转换全角、连字等兼容形式，可能改变文本表达。规范化不会自动删除零宽或控制字符。
                </AlertDescription>
              </Alert>
              <Textarea aria-label="规范化结果" value={normalized} readOnly className="min-h-28 font-mono" />
              <Button disabled={tooLong || normalized === text} onClick={() => setText(normalized)}>
                应用到当前输入
              </Button>
              {!tooLong && <TextTransfer text={normalized} source="Unicode 检查" />}
              <details className="border-t pt-3">
                <summary className="cursor-pointer text-sm">四种规范化对照</summary>
                {!tooLong &&
                  (["NFC", "NFD", "NFKC", "NFKD"] as const).map((kind) => (
                    <div key={kind} className="mt-3 text-xs">
                      <p className="font-medium">
                        {kind} · {Array.from(text.normalize(kind)).length} 码点 ·{" "}
                        {text.normalize(kind) === text ? "无变化" : "有变化"}
                      </p>
                      <pre className="bg-muted/40 mt-1 max-h-20 overflow-auto rounded p-2 break-all whitespace-pre-wrap">
                        {text.normalize(kind)}
                      </pre>
                    </div>
                  ))}
              </details>
              <div className="space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-medium">编码表示</h2>
                  <select
                    aria-label="编码表示格式"
                    className="bg-background rounded-md border p-2 text-xs"
                    value={representation}
                    onChange={(event) => setRepresentation(event.target.value as UnicodeRepresentation)}
                  >
                    <option value="codepoints">Unicode 码点</option>
                    <option value="js">JavaScript 转义</option>
                    <option value="utf8">UTF-8 字节</option>
                    <option value="utf16">UTF-16 单元</option>
                  </select>
                </div>
                <Textarea aria-label="编码表示结果" value={encoded} readOnly className="min-h-28 font-mono text-xs" />
                {!tooLong && <TextTransfer text={encoded} source="Unicode 编码表示" />}
              </div>
            </section>
          </div>
        </>
      )}
    </PageShell>
  );
}
