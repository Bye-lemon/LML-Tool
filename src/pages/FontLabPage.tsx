import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { scheduleDebounced } from "@/lib/pacing";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded font preview and metrics table need keyboard scroll targets. */
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Slider } from "@/components/ui/slider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { DataGridHeader, DataGridRow, DataGridHead, DataGridCell } from "@/components/ui/data-grid";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileCode2, FlaskConical, RotateCcw } from "@/components/ui/fluent-icons";
import cjkDemoUrl from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff2?url";
import latinDemoUrl from "@fontsource/geist-sans/files/geist-sans-latin-400-normal.woff2?url";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FontCard } from "@/components/font-lab/FontCard";
import { FontPreview } from "@/components/font-lab/FontPreview";
import { SystemFontPicker } from "@/components/font-lab/SystemFontPicker";
import { listSystemFonts, type SystemFontInfo } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { FontLabClient } from "@/lib/font-lab/client";
import { SLOT_COLORS } from "@/lib/font-lab/export";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import {
  ALIGNMENTS,
  DEFAULT_PARAMS,
  type FontInfo,
  type FontSlot,
  type LabParams,
  type LabResult,
} from "@/lib/font-lab/types";
import { buildFontReport, buildPillowScript, layoutSvg } from "@/lib/font-lab/export";
import { pickFontFile, readFontPath, saveFontArtifact, svgToPng } from "@/lib/font-lab/io";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";

function NumberControl({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [previousValue, setPreviousValue] = useState(value);
  if (previousValue !== value) {
    setPreviousValue(value);
    setDraft(String(value));
  }
  return (
    <label className="block space-y-2">
      <span className="flex items-center justify-between gap-3 text-xs">
        <span>{label}</span>
        <span className="flex items-center gap-1">
          <Input
            aria-label={label}
            type="number"
            className="h-8 w-20 font-mono text-xs"
            min={min}
            max={max}
            step={step}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              const num = e.target.valueAsNumber;
              if (Number.isFinite(num) && num >= min && num <= max) onChange(num);
            }}
            onBlur={() => {
              const parsed = draft.trim() ? Number(draft) : NaN;
              const next = Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : value;
              setDraft(String(next));
              onChange(next);
            }}
          />
          <span className="text-muted-foreground w-5">{unit}</span>
        </span>
      </span>
      <Slider
        aria-label={`${label}滑块`}
        className="w-full accent-current"
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(e) => onChange(Number(e[0]))}
      />
    </label>
  );
}

export default function FontLabPage() {
  const client = useRef<FontLabClient | null>(null);
  const active = useRef(true);
  const mutationBusy = useRef(false);
  const [fonts, setFonts] = useState<Partial<Record<FontSlot, FontInfo>>>({});
  const [fontRevision, setFontRevision] = useState(0);
  const [params, setParams] = useState<LabParams>({ ...DEFAULT_PARAMS });
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [calculation, setCalculation] = useState<{ key: string; result?: LabResult; error?: string } | null>(null);
  const [guides, setGuides] = useState(true);
  const [boxes, setBoxes] = useState(true);
  const [compare, setCompare] = useState(true);
  const [demo, setDemo] = useState(false);
  const [systemFonts, setSystemFonts] = useState<SystemFontInfo[]>([]);
  const [systemLoading, setSystemLoading] = useState(() => isTauriRuntime());
  const [systemError, setSystemError] = useState("");
  const [selectedSystem, setSelectedSystem] = useState({ cjk: "", latin: "" });
  const desktop = isTauriRuntime();
  const refreshSystemFonts = useCallback(() => {
    if (!isTauriRuntime()) return;
    return listSystemFonts()
      .then((available) => {
        if (active.current) {
          setSystemFonts(available);
          setSystemError("");
        }
      })
      .catch((e: unknown) => {
        if (active.current) setSystemError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active.current) setSystemLoading(false);
      });
  }, []);
  useEffect(() => {
    void refreshSystemFonts();
  }, [refreshSystemFonts]);
  const key = useMemo(() => JSON.stringify([params, fonts, fontRevision]), [params, fonts, fontRevision]);
  const ready = Boolean(fonts.cjk && fonts.latin);
  const result = calculation?.key === key ? calculation.result : undefined;
  const update = <K extends keyof LabParams>(field: K, value: LabParams[K]) =>
    setParams((p) => ({ ...p, [field]: value }));

  const getClient = () => {
    if (!client.current)
      client.current = new FontLabClient((message) => {
        client.current = null;
        if (active.current) {
          setFonts({});
          setSelectedSystem({ cjk: "", latin: "" });
          setCalculation(null);
          setError(message);
        }
      });
    return client.current;
  };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      client.current?.dispose();
      client.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready || busy) return;
    let cancelled = false;
    const cancelScheduled = scheduleDebounced(() => {
      const engine = client.current;
      if (!engine) return;
      void engine
        .request<LabResult>({ type: "layout", params })
        .then((value) => {
          if (!cancelled) setCalculation({ key, result: value });
        })
        .catch((e: unknown) => {
          if (!cancelled) setCalculation({ key, error: e instanceof Error ? e.message : String(e) });
        });
    }, 120);
    return () => {
      cancelled = true;
      cancelScheduled();
    };
  }, [key, params, ready, busy]);

  async function changeFont(action: () => Promise<void>) {
    if (mutationBusy.current) return;
    mutationBusy.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (active.current) setError(`无法载入字体：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      mutationBusy.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function load(slot: FontSlot, file: { buffer: ArrayBuffer; name: string }, faceIndex?: number) {
    if (!active.current) return;
    const info = await getClient().request<FontInfo>({ type: "load", slot, ...file, faceIndex });
    if (active.current) {
      setFonts((current) => ({ ...current, [slot]: info }));
      setFontRevision((revision) => revision + 1);
    }
  }
  function importFile(slot: FontSlot, file: File) {
    void changeFont(async () => {
      if (!file.size || file.size > 64 * 1024 * 1024) throw new Error("请选择非空且不超过 64 MiB 的字体文件");
      await load(slot, { buffer: await file.arrayBuffer(), name: file.name });
      setSelectedSystem((current) => ({ ...current, [slot]: "" }));
      setDemo(false);
    });
  }
  function loadDemo() {
    void changeFont(async () => {
      for (const [slot, url, name] of [
        ["cjk", cjkDemoUrl, "NotoSansSC-Simplified-400.woff2"],
        ["latin", latinDemoUrl, "GeistSans-Latin-400.woff2"],
      ] as const) {
        const response = await fetch(url);
        if (!response.ok) throw new Error("示例字体读取失败");
        await load(slot, { buffer: await response.arrayBuffer(), name });
      }
      if (active.current) {
        setDemo(true);
        setSelectedSystem({ cjk: "", latin: "" });
      }
    });
  }
  async function exportArtifact(kind: "svg" | "png" | "json" | "py") {
    if (!result || !fonts.cjk || !fonts.latin || busy) return;
    setExporting(true);
    try {
      const pair = { cjk: fonts.cjk, latin: fonts.latin };
      const svg = layoutSvg(result.adjusted, guides, boxes);
      const content =
        kind === "py"
          ? buildPillowScript(params, pair, result)
          : kind === "json"
            ? JSON.stringify(buildFontReport(params, pair, result), null, 2)
            : kind === "png"
              ? await svgToPng(svg, result.adjusted.width, result.adjusted.height)
              : svg;
      const mime = { svg: "image/svg+xml", png: "image/png", json: "application/json", py: "text/x-python" }[kind];
      if ((await saveFontArtifact(`font-layout.${kind}`, content, mime)) && isTauriRuntime())
        notifyOperationSuccess("已导出", `font-layout.${kind}`);
    } catch (e) {
      notifyOperationError("导出失败", e);
    } finally {
      if (active.current) setExporting(false);
    }
  }

  return (
    <PageShell wide>
      <ToolPageHead
        title="字体排版实验室"
        actions={
          <>
            {desktop && (
              <Button
                variant="outline"
                disabled={systemLoading || busy}
                onClick={() => {
                  setSystemLoading(true);
                  void refreshSystemFonts();
                }}
              >
                {systemLoading ? "读取系统字体…" : `刷新系统字体 · ${systemFonts.length}`}
              </Button>
            )}
            <Button variant="outline" onClick={loadDemo} disabled={busy}>
              <FlaskConical className="size-4" />
              {busy ? "正在读取字体…" : "载入示例字体"}
            </Button>
          </>
        }
      />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {(busy || exporting) && (
        <p role="status" className="text-muted-foreground text-sm" aria-live="polite">
          {busy ? "正在读取字体并更新排版…" : "正在生成导出文件…"}
        </p>
      )}
      <Tabs defaultValue="inputs">
        <TabsList aria-label="字体实验步骤">
          <TabsTrigger value="inputs">字体与文本</TabsTrigger>
          <TabsTrigger value="layout">排版与导出</TabsTrigger>
        </TabsList>
        <TabsContent value="inputs" className="space-y-4">
          {systemError && (
            <Alert variant="destructive">
              <AlertDescription>系统字体列表读取失败：{systemError}。可重试刷新，或选择字体文件。</AlertDescription>
            </Alert>
          )}
          <StaggerList className="responsive-panels" itemClassName="min-w-0">
            {(["cjk", "latin"] as const).map((slot) => (
              <FontCard
                key={slot}
                slot={slot}
                info={fonts[slot]}
                size={params.fontSize * (slot === "latin" ? params.latinScale : 1)}
                busy={busy}
                systemPicker={
                  <SystemFontPicker
                    slot={slot}
                    fonts={systemFonts}
                    selected={selectedSystem[slot]}
                    desktop={desktop}
                    disabled={busy || systemLoading}
                    onSelect={(font) =>
                      void changeFont(async () => {
                        if (font.fileSize > 64 * 1024 * 1024) throw new Error("该系统字体超过 64 MiB，无法载入");
                        await load(slot, await readFontPath(font.path), font.faceIndex);
                        if (active.current) {
                          setSelectedSystem((current) => ({ ...current, [slot]: font.id ?? font.path }));
                          setDemo(false);
                        }
                      })
                    }
                  />
                }
                onFile={(file) => importFile(slot, file)}
                onNativePick={() =>
                  void changeFont(async () => {
                    const file = await pickFontFile();
                    if (file) {
                      await load(slot, file);
                      setSelectedSystem((current) => ({ ...current, [slot]: "" }));
                      setDemo(false);
                    }
                  })
                }
                onFace={(index) =>
                  void changeFont(async () => {
                    const info = await getClient().request<FontInfo>({ type: "select", slot, index });
                    if (active.current) {
                      setFonts((f) => ({ ...f, [slot]: info }));
                      setSelectedSystem((current) => ({ ...current, [slot]: "" }));
                      setFontRevision((revision) => revision + 1);
                    }
                  })
                }
              />
            ))}
          </StaggerList>
          {demo && (
            <p className="text-muted-foreground text-xs">
              示例字体为简体子集，度量仅对应这两个内置文件，不代表完整字族。
            </p>
          )}

          <section className="space-y-3" aria-label="混排文本">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="font-lab-text" className="text-sm font-medium">
                混排试样
              </label>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => update("text", DEFAULT_PARAMS.text)}>
                  中英与数字
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    update(
                      "text",
                      "价格 Price ¥128.00，折扣 20%\n字体 Font：AV fi fl x-height\n标注 Label（测试）Agjp 0123",
                    )
                  }
                >
                  标注与标点
                </Button>
              </div>
            </div>
            <Textarea
              id="font-lab-text"
              rows={3}
              value={params.text}
              maxLength={2000}
              onChange={(e) => update("text", e.target.value)}
              className="resize-none font-mono"
            />
            <p className="text-muted-foreground text-xs">
              最多 1000 个 Unicode 码点、12 行；按显式换行排版，长行可横向滚动。Tab 按 4 个空格展开。
            </p>
          </section>
        </TabsContent>
        <TabsContent value="layout">
          <WorkbenchSplit
            storageKey="font-layout"
            label="调整排版预览与参数宽度"
            defaultRatio={70}
            minFirst={480}
            minSecond={300}
          >
            <section className="min-w-0 space-y-4" aria-label="排版对照">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">排版对照</h2>
                <div className="flex flex-wrap gap-4 text-xs">
                  {[
                    ["度量线", guides, setGuides],
                    ["字形边界", boxes, setBoxes],
                    ["基线对照", compare, setCompare],
                  ].map(([label, checked, setter]) => (
                    <label className="flex items-center gap-1.5" key={label as string}>
                      <Checkbox
                        checked={checked as boolean}
                        onCheckedChange={(e) => (setter as (value: boolean) => void)(e === true)}
                      />
                      {label as string}
                    </label>
                  ))}
                </div>
              </div>
              <p className="text-muted-foreground text-xs">
                <span className="text-foreground">黑色 CJK</span> ·{" "}
                <span className="text-foreground">
                  <span
                    aria-hidden="true"
                    className="mr-1 inline-block size-2 rounded-full align-middle"
                    style={{ backgroundColor: SLOT_COLORS.latin }}
                  />
                  蓝色西文
                </span>{" "}
                · 橙色虚线 CJK 基线 · 细虚线升／降部 · 正偏移向下
              </p>
              {!ready ? (
                <p className="text-muted-foreground rounded-md border border-dashed p-6 text-sm">
                  请在「字体与文本」中选择 CJK 和西文字体。
                </p>
              ) : !result ? (
                <div role="status" className="text-muted-foreground rounded-md border p-8 text-sm">
                  {calculation?.key === key && calculation.error ? (
                    <span className="text-destructive">{calculation.error}</span>
                  ) : (
                    "正在测量字形与计算对齐…"
                  )}
                </div>
              ) : (
                <>
                  {compare && (
                    <FontPreview
                      row={result.baseline}
                      guides={guides}
                      boxes={boxes}
                      label="对照 · 共用基线（保留当前字号与间距）"
                    />
                  )}
                  <FontPreview
                    row={result.adjusted}
                    guides={guides}
                    boxes={boxes}
                    label={`当前 · ${ALIGNMENTS.find((a) => a.id === params.alignment)?.label}`}
                  />
                  {result.warnings.length > 0 && (
                    <ul
                      aria-label="排版提示"
                      className="bg-muted/30 text-muted-foreground space-y-1.5 rounded-md border p-4 text-xs leading-relaxed"
                    >
                      {result.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {(["svg", "png", "json", "py"] as const).map((kind) => (
                  <Button
                    key={kind}
                    size="sm"
                    variant={kind === "py" ? "default" : "outline"}
                    disabled={!result || busy || exporting}
                    onClick={() => void exportArtifact(kind)}
                  >
                    {kind === "py" ? <FileCode2 className="size-3.5" /> : <Download className="size-3.5" />}
                    {kind === "py" ? "Pillow / OpenCV 脚本" : kind === "json" ? "参数与度量 JSON" : kind.toUpperCase()}
                  </Button>
                ))}
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                SVG / PNG 包含当前辅助线开关；Python 脚本按实际字号重新测量，栅格可能略有差异。导出不含字体文件。
              </p>
              {result && (
                <details className="rounded-md border p-4">
                  <summary className="cursor-pointer text-sm font-medium">
                    分段度量 · {result.adjusted.runs.length} 段
                  </summary>
                  <div
                    role="region"
                    aria-label="字体分段度量表，可键盘滚动"
                    tabIndex={0}
                    className="focus-windows mt-3 max-h-72 overflow-auto"
                  >
                    <DataGridRecords
                      unwrapped
                      aria-label="字体排版分段度量"
                      className="w-full text-left text-xs"
                      records={result.adjusted.runs.map((r, i) => {
                        return {
                          id: String(i),
                          cells: [
                            <DataGridCell className="max-w-40 truncate py-2" title={r.text}>
                              {r.text || "空白"}
                              <span className="text-muted-foreground ml-2">{r.glyphs.length}</span>
                            </DataGridCell>,
                            <DataGridCell>
                              {r.slot}
                              {r.fallback ? " · 回退" : ""}
                              {r.missing.length ? " · 缺字" : ""}
                            </DataGridCell>,
                            <DataGridCell className="font-mono">{(r.advance * r.scale).toFixed(2)}</DataGridCell>,
                            <DataGridCell className="font-mono">{r.baseline.toFixed(2)}</DataGridCell>,
                            <DataGridCell className="font-mono">
                              {r.bounds ? ((r.bounds.maxY - r.bounds.minY) * r.scale).toFixed(2) : "0.00"}
                            </DataGridCell>,
                          ],
                          renderRow: (__gridCells: DataGridRowContent) => (
                            <DataGridRow className="border-t">{__gridCells}</DataGridRow>
                          ),
                        };
                      })}
                      header={
                        <>
                          <DataGridHeader className="text-muted-foreground">
                            <DataGridRow>
                              {["文本／字形数", "字体", "推进宽 px", "基线 y", "字面高度 px"].map((title) => (
                                <DataGridHead scope="col" className="pb-2 font-normal" key={title}>
                                  {title}
                                </DataGridHead>
                              ))}
                            </DataGridRow>
                          </DataGridHeader>
                        </>
                      }
                    />
                  </div>
                </details>
              )}
            </section>

            <aside className="space-y-4 rounded-md border p-4" aria-label="对齐参数">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">对齐参数</h2>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setParams((p) => ({ ...DEFAULT_PARAMS, text: p.text }))}
                >
                  <RotateCcw className="size-3.5" />
                  重置
                </Button>
              </div>
              <label className="block space-y-2 text-xs">
                <span>对齐策略</span>
                <NativeSelect
                  aria-label="对齐策略"
                  className="bg-background w-full rounded-md border p-2"
                  value={params.alignment}
                  onChange={(e) => update("alignment", e.target.value as LabParams["alignment"])}
                >
                  {ALIGNMENTS.map((a) => (
                    <NativeSelectOption key={a.id} value={a.id}>
                      {a.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <span className="text-muted-foreground block leading-relaxed">
                  {ALIGNMENTS.find((a) => a.id === params.alignment)?.description}
                </span>
              </label>
              <label className="block space-y-2 text-xs">
                <span>升降部度量来源</span>
                <NativeSelect
                  aria-label="升降部度量来源"
                  className="bg-background w-full rounded-md border p-2"
                  value={params.metricSource}
                  onChange={(e) => update("metricSource", e.target.value as LabParams["metricSource"])}
                >
                  <NativeSelectOption value="hhea">hhea</NativeSelectOption>
                  <NativeSelectOption value="typo">OS/2 Typo</NativeSelectOption>
                  <NativeSelectOption value="win">OS/2 Win（裁剪范围）</NativeSelectOption>
                </NativeSelect>
              </label>
              <NumberControl
                label="CJK 字号"
                unit="px"
                value={params.fontSize}
                min={8}
                max={160}
                step={1}
                onChange={(v) => update("fontSize", v)}
              />
              <NumberControl
                label="西文比例"
                unit="×"
                value={params.latinScale}
                min={0.5}
                max={2}
                step={0.01}
                onChange={(v) => update("latinScale", v)}
              />
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={!result?.suggestedScale || result.suggestedScale < 0.5 || result.suggestedScale > 2}
                onClick={() => {
                  if (result?.suggestedScale) update("latinScale", Math.round(result.suggestedScale * 100) / 100);
                }}
              >
                匹配参考字面高度{result?.suggestedScale ? ` · ${result.suggestedScale.toFixed(2)}×` : ""}
              </Button>
              <NumberControl
                label="西文垂直偏移"
                unit="px"
                value={params.latinOffset}
                min={-100}
                max={100}
                step={0.5}
                onChange={(v) => update("latinOffset", v)}
              />
              <NumberControl
                label="行距 / CJK 字号"
                unit="×"
                value={params.lineHeight}
                min={0.5}
                max={3}
                step={0.05}
                onChange={(v) => update("lineHeight", v)}
              />
              <NumberControl
                label="字体切换间距"
                unit="px"
                value={params.scriptGap}
                min={0}
                max={40}
                step={0.5}
                onChange={(v) => update("scriptGap", v)}
              />
              <div className="responsive-metrics">
                <label htmlFor="cjk-reference" className="space-y-2 text-xs">
                  CJK 参考字
                  <Input
                    id="cjk-reference"
                    aria-label="CJK 参考字"
                    value={params.cjkReference}
                    maxLength={48}
                    onChange={(e) => update("cjkReference", e.target.value)}
                  />
                </label>
                <label htmlFor="latin-reference" className="space-y-2 text-xs">
                  西文参考字
                  <Input
                    id="latin-reference"
                    aria-label="西文参考字"
                    value={params.latinReference}
                    maxLength={48}
                    onChange={(e) => update("latinReference", e.target.value)}
                  />
                </label>
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                例如「永国」配「Hx」；同字号不代表同字面高度。
              </p>
              <label className="block space-y-2 text-xs">
                <span>半角标点字体</span>
                <NativeSelect
                  aria-label="半角标点字体"
                  className="bg-background w-full rounded-md border p-2"
                  value={params.punctuation}
                  onChange={(e) => update("punctuation", e.target.value as FontSlot)}
                >
                  <NativeSelectOption value="cjk">CJK 字体</NativeSelectOption>
                  <NativeSelectOption value="latin">西文字体</NativeSelectOption>
                </NativeSelect>
                <span className="text-muted-foreground block">全角字符及 CJK 标点固定使用 CJK 字体。</span>
              </label>
              <div className="space-y-3 border-t pt-4">
                {[
                  ["kerning", "字偶距 Kerning"],
                  ["ligatures", "标准连字 fi / fl"],
                  ["fallback", "缺字时尝试另一字体"],
                ].map(([field, label]) => (
                  <label key={field} className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={params[field as "kerning" | "ligatures" | "fallback"]}
                      onCheckedChange={(e) => update(field as "kerning" | "ligatures" | "fallback", e === true)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </aside>
          </WorkbenchSplit>
          <details className="rounded-md border p-4 text-sm">
            <summary className="cursor-pointer font-medium">为什么 PIL / OpenCV 混排容易错位？</summary>
            <div className="text-muted-foreground mt-3 space-y-3 text-xs leading-relaxed">
              <p>
                Pillow 横排默认 anchor="la" 按升部定位。不同字体的升部数值不同，相同 y 不代表基线相同；可先改用
                anchor="ls"，再按参考字面计算偏移。横向推进使用 textlength()，轮廓范围使用 textbbox()，两者不能互换。
              </p>
              <p>
                OpenCV 常规 putText 使用 Hershey 字体，不能直接加载任意 CJK 字体。可用 Pillow 绘字再转为 BGR
                图像，或使用编译了 FreeType / HarfBuzz 的 OpenCV
                contrib。这里的自动分段以中西文横排为范围，复杂双向文本、竖排和完整彩色 Emoji 需专门排版引擎。
              </p>
              <p>
                度量框对齐是几何规则；字重、字宽和视觉重心仍需观察。本实验室不修改或合并字体文件，也不自动安装字体。
              </p>
              <p className="flex flex-wrap gap-4">
                <a
                  className="underline"
                  href="https://pillow.readthedocs.io/en/stable/handbook/text-anchors.html"
                  target="_blank"
                  rel="noreferrer"
                >
                  Pillow anchors
                </a>
                <a
                  className="underline"
                  href="https://freetype.org/freetype2/docs/glyphs/glyphs-3.html"
                  target="_blank"
                  rel="noreferrer"
                >
                  FreeType 度量
                </a>
                <a
                  className="underline"
                  href="https://learn.microsoft.com/en-us/typography/opentype/spec/os2"
                  target="_blank"
                  rel="noreferrer"
                >
                  OpenType OS/2
                </a>
                <a className="underline" href="https://github.com/foliojs/fontkit" target="_blank" rel="noreferrer">
                  fontkit
                </a>
              </p>
            </div>
          </details>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
