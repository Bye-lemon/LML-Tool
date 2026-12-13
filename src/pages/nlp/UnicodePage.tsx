import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DataGridHeader,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { NlpShareButton } from "@/components/nlp/NlpShareButton";
import { useMemo, useRef, useState } from "react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { HelpTooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import { Card } from "@/components/ui/card";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { STATE_COPY } from "@/lib/state-copy";
import {
  inspectUnicode,
  indexUnicodeEntries,
  filterUnicodeEntries,
  visibleCharacter,
  representUnicode,
  type NormalizationForm,
  type UnicodeRepresentation,
} from "@/lib/nlp-unicode";

export default function UnicodePage() {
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
  const searchIndex = useMemo(() => indexUnicodeEntries(analysis.entries), [analysis.entries]);
  const entries = useMemo(() => filterUnicodeEntries(searchIndex, query, flagged), [searchIndex, query, flagged]);
  const flaggedCount = useMemo(() => analysis.entries.filter((entry) => entry.flags.length).length, [analysis.entries]);
  const encoded = useMemo(() => representUnicode(tooLong ? "" : text, representation), [text, representation, tooLong]);
  return (
    <PageShell>
      <ToolPageHead title="Unicode 检查" actions={<NlpShareButton />} />
      <div className="responsive-panels items-start">
        <div className="min-w-0 space-y-4">
          <Card as="section" className="space-y-4 p-4">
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
              className="h-[clamp(9rem,25dvh,30rem)] min-h-36 resize-none font-mono"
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
              <span>
                {text.length.toLocaleString()} UTF-16 单元
                {!tooLong && (
                  <>
                    {" "}
                    · {analysis.entries.length.toLocaleString()} 码点 · {analysis.graphemes.toLocaleString()} 字素簇 ·{" "}
                    {analysis.bytes.toLocaleString()} UTF-8 字节
                  </>
                )}
              </span>
            </div>
            {tooLong && (
              <Alert variant="destructive">
                <AlertDescription>最多分析 64,000 个 UTF-16 单元，请缩小文本后重试。</AlertDescription>
              </Alert>
            )}
          </Card>
          {!tooLong && (
            <Card as="section" className="min-w-0 space-y-4 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  <h2 className="text-sm font-semibold">字符明细</h2>
                  <HelpTooltip label="字符位置与编码说明">
                    位置从 0 开始，按 UTF-16 计数；字素簇表示一个用户感知字符。孤立代理项编码成 UTF-8 时会替换为
                    U+FFFD。
                  </HelpTooltip>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={flagged}
                      onCheckedChange={(event) => {
                        setFlagged(event === true);
                        setLimit(200);
                      }}
                    />
                    仅显示空白、控制、组合与全半角字符
                  </label>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    显示 {entries.length} / {analysis.entries.length} 个码点 · {flaggedCount} 个带特征标记的字符
                  </span>
                </div>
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
              <DataGridScrollRegion
                label="Unicode 字符明细，可键盘滚动"
                className="max-h-[48dvh] rounded-md border"
                focusable={entries.length > 0}
              >
                <DataGridRecords
                  unwrapped
                  aria-label="Unicode 字符明细"
                  className="w-full text-left text-sm"
                  records={entries.slice(0, limit).map((entry, __gridIndex) => {
                    return {
                      id: String(entry.offset),
                      cells: [
                        <DataGridHead scope="row" className="h-auto px-3 py-2 font-normal">
                          {entry.offset} / {entry.grapheme}
                        </DataGridHead>,
                        <DataGridCell className="max-w-48 px-3 py-2 font-mono break-all">
                          <Button
                            variant="ghost"
                            size="bare"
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
                          </Button>
                        </DataGridCell>,
                        <DataGridCell className="px-3 py-2 font-mono">{entry.codepoint}</DataGridCell>,
                        <DataGridCell className="px-3 py-2 font-mono">{entry.utf16}</DataGridCell>,
                        <DataGridCell className="px-3 py-2 font-mono">{entry.utf8}</DataGridCell>,
                        <DataGridCell className="px-3 py-2">{entry.flags.join("、") || "—"}</DataGridCell>,
                      ],
                      renderRow: (__gridCells: DataGridRowContent) => (
                        <DataGridRow className="border-b last:border-0">{__gridCells}</DataGridRow>
                      ),
                    };
                  })}
                  header={
                    <>
                      <DataGridHeader className="fluent-toolbar text-muted-foreground sticky top-0">
                        <DataGridRow>
                          {["位置 / 字素簇", "字符", "码点", "UTF-16", "UTF-8", "特征"].map((label) => (
                            <DataGridHead key={label} scope="col" className="border-b px-3 py-2 font-medium">
                              {label}
                            </DataGridHead>
                          ))}
                        </DataGridRow>
                      </DataGridHeader>
                    </>
                  }
                />
              </DataGridScrollRegion>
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
            </Card>
          )}
        </div>
        {!tooLong && (
          <Card as="section" className="min-w-0 space-y-4 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                <h2 className="text-sm font-semibold">规范化预览</h2>
                <HelpTooltip label="规范化形式说明">
                  NFC / NFD 处理规范等价字符；NFKC / NFKD 还会转换全角、连字等兼容形式。
                </HelpTooltip>
              </div>
              <NativeSelect
                aria-label="规范化形式"
                value={form}
                onChange={(event) => setForm(event.target.value as NormalizationForm)}
                className="bg-background rounded-md border px-3 py-2 text-sm"
              >
                {["NFC", "NFD", "NFKC", "NFKD"].map((value) => (
                  <NativeSelectOption key={value}>{value}</NativeSelectOption>
                ))}
              </NativeSelect>
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={tooLong} className="ml-auto">
                    对比
                  </Button>
                </DialogTrigger>
                <DialogContent size="workspace">
                  <DialogHeader>
                    <DialogTitle>四种规范化对照</DialogTitle>
                    <DialogDescription>基于当前输入生成 NFC、NFD、NFKC、NFKD，对照不会修改原文。</DialogDescription>
                  </DialogHeader>
                  <DialogBody className="responsive-cards space-y-0">
                    {!tooLong && !text ? (
                      <EmptyState
                        className="py-6"
                        illustration={<DrawerArt className="w-[120px]" />}
                        title={STATE_COPY.empty.title}
                        description="输入文本后，这里会列出四种规范化形式。"
                        quote={STATE_COPY.empty.quote}
                        quoteBy={STATE_COPY.empty.quoteBy}
                      />
                    ) : (
                      !tooLong &&
                      (["NFC", "NFD", "NFKC", "NFKD"] as const).map((kind) => {
                        const value = text.normalize(kind);
                        return (
                          <section
                            key={kind}
                            className="min-w-0 space-y-2 rounded-lg border p-3"
                            aria-label={`${kind} 规范化对照`}
                          >
                            <h3 className="text-sm font-medium">{kind}</h3>
                            <p className="text-muted-foreground text-xs">
                              {Array.from(value).length} 码点 · {value === text ? "无变化" : "有变化"}
                            </p>
                            <pre className="bg-muted/40 max-h-48 min-h-24 overflow-auto rounded p-3 font-mono text-sm break-all whitespace-pre-wrap">
                              {value}
                            </pre>
                          </section>
                        );
                      })
                    )}
                  </DialogBody>
                </DialogContent>
              </Dialog>
              <span className="text-muted-foreground basis-full text-xs">
                {normalized === text ? "内容无变化" : "预览有变化，尚未修改输入"}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">应用规范化会改写当前输入，且不会删除零宽或控制字符。</p>
            <Textarea aria-label="规范化结果" value={normalized} readOnly className="min-h-28 font-mono" />
            <Button disabled={tooLong || normalized === text} onClick={() => setText(normalized)}>
              应用到当前输入
            </Button>
            {!tooLong && <TextTransfer text={normalized} source="Unicode 检查" />}
            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">编码表示</h2>
                <NativeSelect
                  aria-label="编码表示格式"
                  className="bg-background rounded-md border p-2 text-xs"
                  value={representation}
                  onChange={(event) => setRepresentation(event.target.value as UnicodeRepresentation)}
                >
                  <NativeSelectOption value="codepoints">Unicode 码点</NativeSelectOption>
                  <NativeSelectOption value="js">JavaScript 转义</NativeSelectOption>
                  <NativeSelectOption value="utf8">UTF-8 字节</NativeSelectOption>
                  <NativeSelectOption value="utf16">UTF-16 单元</NativeSelectOption>
                </NativeSelect>
              </div>
              <Textarea aria-label="编码表示结果" value={encoded} readOnly className="min-h-28 font-mono text-xs" />
              {!tooLong && <TextTransfer text={encoded} source="Unicode 编码表示" />}
            </div>
          </Card>
        )}
      </div>
    </PageShell>
  );
}
