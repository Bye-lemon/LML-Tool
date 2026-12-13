import { asCommandError } from "@/lib/command-error";
import { scheduleDebounced } from "@/lib/pacing";
import { useEffect, useRef, useState } from "react";
import { Copy, Download, ExternalLink, RefreshCw, Search } from "@/components/ui/fluent-icons";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt, SlotArt } from "@/components/layout/state-art";
import { StaggerList } from "@/components/layout/motion";
import { ImageMaterialsPanel } from "@/components/materials/ImageMaterialsPanel";
import { LogoMaterialsPanel } from "@/components/materials/LogoMaterialsPanel";
import { SketchPad } from "@/components/materials/SketchPad";
import { MaterialColorPicker } from "@/components/materials/MaterialColorPicker";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SKETCH_PAGE_SIZE, useSketchSearch, variantLabel } from "@/hooks/useSketchSearch";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { useStackedPreviewNavigation } from "@/hooks/useStackedPreviewNavigation";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { handlePreviewGridKeyDown } from "@/lib/preview-grid-navigation";
import type { SketchMatch, SketchStroke } from "@/lib/sketch/types";
import { openUrl } from "@/lib/tauri-commands";
import { cn } from "@/lib/utils";
import { STATE_COPY } from "@/lib/state-copy";
import {
  cancelMaterialTask,
  copyMaterialSvg,
  copyMaterialPng,
  exportMaterials,
  MATERIAL_COLLECTIONS,
  materialKey,
  materialPreview,
  materialProgressKey,
  resolveMaterials,
  searchMaterials,
  type MaterialItem,
  type MaterialProgress,
  type MaterialSearchResult,
} from "@/lib/materials";

const panel = "min-w-0 rounded-lg border bg-card/70 p-4";
const LIMIT = 48;
const progressLabel: Record<string, string> = {
  downloading: "正在下载图标库",
  cached: "使用本地缓存",
  ready: "已缓存",
  failed: "读取失败",
  unavailable: "尚未缓存",
  exporting: "正在转换",
  prepared: "已准备",
  completed: "已导出",
};
const sketchProgressLabel: Record<string, string> = {
  exporting: "正在导出图标包",
  building: "正在建立索引",
  caching: "正在写入缓存",
};
const taskCancelled = (reason: unknown) => asCommandError(reason).message.trim() === "任务已取消";
export default function MaterialsPage() {
  const [tab, setTab] = useState("icons");
  const [mode, setMode] = useState<"keyword" | "sketch">("keyword");
  const [strokes, setStrokes] = useState<SketchStroke[]>([]);
  const [sketchPage, setSketchPage] = useState(0);
  const [similarAnchor, setSimilarAnchor] = useState<MaterialItem | null>(null);
  const [variantBusy, setVariantBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [collection, setCollection] = useState("all");
  const [style, setStyle] = useState("all");
  const [offline, setOffline] = useState(false);
  const [offset, setOffset] = useState(0);
  const [intent, setIntent] = useState({ epoch: 0, refresh: false });
  const [result, setResult] = useState<MaterialSearchResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sourceProgress, setSourceProgress] = useState<Record<string, MaterialProgress>>({});
  const [current, setCurrent] = useState<MaterialItem | null>(null);
  const [selected, setSelected] = useState<MaterialItem[]>([]);
  const [color, setColor] = useState("#0067c0");
  const [gridColor, setGridColor] = useState("#0067c0");
  const [size, setSize] = useState(24);
  const [pngLongEdge, setPngLongEdge] = useState(1024);
  const [format, setFormat] = useState("svg");
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus(loading || exporting);
  const [copying, setCopying] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [exportProgress, setExportProgress] = useState<Record<string, MaterialProgress>>({});
  const exportId = useRef<string | null>(null);
  const exportTrigger = useRef<HTMLButtonElement>(null);
  const actionLock = useRef(false);
  const mounted = useRef(true);
  const { resultsRef, detailsRef, revealDetails, returnToResults } = useStackedPreviewNavigation();
  const completed = Object.values(exportProgress).filter(
    (p) => p.status === "prepared" || p.status === "completed",
  ).length;
  const sketch = useSketchSearch({
    active: tab === "icons" && mode === "sketch",
    catalogs: result?.collections ?? [],
    style: style === "outline" || style === "filled" ? style : "all",
    strokes,
    anchor: similarAnchor,
    page: sketchPage,
  });
  const sketchRows = sketch.matches
    .slice(sketchPage * SKETCH_PAGE_SIZE, sketchPage * SKETCH_PAGE_SIZE + SKETCH_PAGE_SIZE)
    .map((match, index) => ({ match, item: sketch.items[index] ?? null }));
  const rows: { key: string; match: SketchMatch | null; item: MaterialItem | null }[] =
    mode === "sketch"
      ? sketchRows.map((row) => ({ key: row.match.key, match: row.match, item: row.item }))
      : (result?.items ?? []).map((item) => ({ key: materialKey(item), match: null, item }));
  const pageItems = rows.flatMap((row) => (row.item ? [row.item] : []));
  const currentMatch: SketchMatch | null =
    mode === "sketch"
      ? (sketch.matches.find(
          (match) =>
            current && match.collection === current.asset.collection && match.variants.includes(current.asset.name),
        ) ?? null)
      : null;
  const busy = mode === "sketch" ? sketch.status === "preparing" : loading;
  const resultTotal = mode === "sketch" ? sketch.matches.length : (result?.total ?? 0);
  useDesktopTask(
    tab === "icons" && (busy || exporting),
    exporting && selected.length ? (completed / selected.length) * 100 : undefined,
    tab === "icons" && (!!error || !!exportError),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (exportId.current) void cancelMaterialTask(exportId.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (tab !== "icons") return;
    const cancelScheduled = scheduleDebounced(() => {
      setLoading(true);
      setError("");
      setSourceProgress({});
      void searchMaterials(
        { query, collection, style, offset, limit: LIMIT, offline, refresh: intent.refresh },
        controller.signal,
        (event) => {
          if (!controller.signal.aborted) setSourceProgress((previous) => ({ ...previous, [event.key]: event }));
        },
      )
        .then((next) => {
          if (controller.signal.aborted) return;
          setResult(next);
          setCurrent(next.items[0] ?? null);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) {
            setError(String(e));
            setResult(null);
            setCurrent(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 300);
    return () => {
      cancelScheduled();
      controller.abort();
    };
  }, [query, collection, style, offset, offline, intent, tab]);
  const invalidate = () => {
    setOffset(0);
    setLoading(true);
    setIntent((previous) => ({ epoch: previous.epoch + 1, refresh: false }));
  };
  const toggle = (item: MaterialItem) => {
    const key = materialKey(item);
    setSelected((previous) =>
      previous.some((entry) => materialKey(entry) === key)
        ? previous.filter((entry) => materialKey(entry) !== key)
        : previous.length < 200
          ? [...previous, item]
          : previous,
    );
    setExportError("");
    setExportNotice("");
  };
  const copy = async (kind: "svg" | "png") => {
    if (!current || actionLock.current) return;
    actionLock.current = true;
    setCopying(true);
    setNotice("");
    try {
      if (kind === "png") {
        await copyMaterialPng(current.asset, pngLongEdge, color);
        if (mounted.current) setNotice(`已复制透明 PNG，长边 ${pngLongEdge} px，图片包含来源和完整许可声明。`);
      } else {
        const svg = await copyMaterialSvg(current.asset, size, color);
        if (!mounted.current) return;
        await navigator.clipboard.writeText(svg);
        if (mounted.current) setNotice("已复制 SVG，内容包含来源和完整许可声明。");
      }
    } catch (e) {
      if (mounted.current) setNotice(`复制失败：${String(e)}`);
    } finally {
      actionLock.current = false;
      if (mounted.current) setCopying(false);
    }
  };
  const runExport = async () => {
    if (actionLock.current || !selected.length) return;
    actionLock.current = true;
    const id = crypto.randomUUID();
    exportId.current = id;
    setExporting(true);
    setExportError("");
    setExportNotice("");
    setExportProgress({});
    try {
      const exported = await exportMaterials(
        id,
        { items: selected.map((item) => item.asset), format, size, color },
        (event) => {
          if (mounted.current) setExportProgress((previous) => ({ ...previous, [event.key]: event }));
        },
      );
      if (mounted.current)
        setExportNotice(exported ? `已导出 ${exported.files} 项：${exported.path}` : "已取消保存，所选素材已保留。");
    } catch (e) {
      if (mounted.current) {
        if (taskCancelled(e)) setExportNotice("已取消导出，所选素材已保留。");
        else setExportError(String(e));
      }
    } finally {
      exportId.current = null;
      actionLock.current = false;
      if (mounted.current) setExporting(false);
    }
  };
  const pickVariant = async (name: string) => {
    if (!current || variantBusy) return;
    const target = current;
    setVariantBusy(true);
    try {
      const [item] = await resolveMaterials([
        { collection: target.asset.collection, revision: target.asset.revision, name },
      ]);
      if (item) setCurrent(item);
    } catch (reason) {
      setNotice(`切换变体失败：${String(reason)}`);
    } finally {
      setVariantBusy(false);
    }
  };
  const allOnPageSelected =
    !!pageItems.length && pageItems.every((item) => selected.some((entry) => materialKey(entry) === materialKey(item)));
  return (
    <PageShell wide>
      <ToolPageHead
        title="素材搜索"
        help="图标首次联网读取图标库，缓存后可离线使用。图片搜索会把关键词与筛选条件发送给 Unsplash。"
        actions={
          tab === "icons" ? (
            <Button
              variant="outline"
              disabled={offline || loading || exporting}
              onClick={() => {
                setLoading(true);
                setOffset(0);
                setIntent((previous) => ({ epoch: previous.epoch + 1, refresh: true }));
              }}
            >
              <RefreshCw className="size-4" />
              更新图标库
            </Button>
          ) : undefined
        }
      />
      <Tabs value={tab} onValueChange={setTab} activationMode="manual">
        <TabsList>
          <TabsTrigger value="icons" disabled={exporting || imageBusy || logoBusy}>
            图标与 SVG
          </TabsTrigger>
          <TabsTrigger value="images" disabled={exporting || imageBusy || logoBusy}>
            图片
          </TabsTrigger>
          <TabsTrigger value="logos" disabled={exporting || imageBusy || logoBusy}>
            Logo
          </TabsTrigger>
        </TabsList>
        <TabsContent value="icons" forceMount hidden={tab !== "icons"}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-start gap-2">
              <ToggleGroup
                type="single"
                size="sm"
                value={mode}
                aria-label="检索方式"
                onValueChange={(value) => {
                  if (!value || value === mode) return;
                  setMode(value as "keyword" | "sketch");
                  setSketchPage(0);
                  setSimilarAnchor(null);
                }}
              >
                <ToggleGroupItem value="keyword">关键词</ToggleGroupItem>
                <ToggleGroupItem value="sketch">手绘</ToggleGroupItem>
              </ToggleGroup>
              {mode === "keyword" ? (
                <form
                  className="flex min-w-0 flex-1 flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    invalidate();
                  }}
                >
                  <label className="relative min-w-48 flex-1">
                    <span className="sr-only">搜索关键词</span>
                    <Search aria-hidden className="text-muted-foreground absolute top-2.5 left-3 size-4" />
                    <Input
                      className="pl-9"
                      value={query}
                      maxLength={128}
                      placeholder="中文或英文关键词"
                      onChange={(e) => {
                        setQuery(e.target.value);
                        invalidate();
                      }}
                    />
                  </label>
                  <Button type="submit">搜索</Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setQuery("");
                      invalidate();
                    }}
                  >
                    清空关键词
                  </Button>
                </form>
              ) : (
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {sketch.status === "preparing" ? (
                    <span className="flex min-w-0 items-center gap-2">
                      <Progress className="w-24" />
                      <span className="text-muted-foreground">
                        {sketch.progress
                          ? `${sketch.progress.collection} · ${sketchProgressLabel[sketch.progress.phase] ?? sketch.progress.phase}`
                          : "正在读取图标库"}
                      </span>
                    </span>
                  ) : sketch.status === "ready" ? (
                    <span className="text-muted-foreground">
                      已索引 {sketch.indexed.toLocaleString()} 个图标
                      {sketch.latency > 0 ? ` · 上次匹配 ${Math.round(sketch.latency)} ms` : ""}
                    </span>
                  ) : sketch.status === "idle" ? (
                    <span className="text-muted-foreground">手绘只用已缓存的图标库</span>
                  ) : sketch.status === "failed" ? (
                    <span className="text-destructive">{sketch.error}</span>
                  ) : null}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-72">
                <span className="text-sm leading-5">图标库</span>
                <NativeSelect
                  className="h-9 w-full"
                  aria-label="图标库"
                  value={collection}
                  onChange={(e) => {
                    setCollection(e.target.value);
                    invalidate();
                  }}
                >
                  <NativeSelectOption value="all">全部图标库</NativeSelectOption>
                  {MATERIAL_COLLECTIONS.map((source) => (
                    <NativeSelectOption key={source.id} value={source.id}>
                      {source.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
              <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-48">
                <span className="text-sm leading-5">风格</span>
                <NativeSelect
                  className="h-9 w-full"
                  aria-label="风格"
                  value={style}
                  onChange={(e) => {
                    setStyle(e.target.value);
                    invalidate();
                  }}
                >
                  <NativeSelectOption value="all">全部风格</NativeSelectOption>
                  <NativeSelectOption value="outline">线性</NativeSelectOption>
                  <NativeSelectOption value="filled">填充</NativeSelectOption>
                </NativeSelect>
              </label>
              <label className="flex min-h-9 items-center gap-2 text-sm">
                <Checkbox
                  checked={offline}
                  onCheckedChange={(checked) => {
                    setOffline(checked === true);
                    invalidate();
                  }}
                />
                仅搜索本地缓存
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label="图标库状态">
              {MATERIAL_COLLECTIONS.filter((source) => collection === "all" || source.id === collection).map(
                (source) => {
                  const info = result?.collections.find((entry) => entry.id === source.id);
                  const progress = sourceProgress[source.id];
                  return (
                    <div key={source.id} className="bg-card/50 min-w-0 rounded-md border px-3 py-2 text-xs">
                      <div className="flex flex-wrap justify-between gap-1">
                        <span>{source.name}</span>
                        <span className="text-muted-foreground">
                          {progress
                            ? (progressLabel[progress.status] ?? progress.status)
                            : loading
                              ? "正在读取…"
                              : info?.version
                                ? "已缓存"
                                : "尚未缓存"}
                        </span>
                      </div>
                      <div className="text-muted-foreground mt-1 min-h-4">
                        {info?.version ? `v${info.version} · ${info.count.toLocaleString()} 项` : ""}
                      </div>
                      {(progress?.error || (!loading && info?.error)) && (
                        <p className="text-destructive mt-1 break-all">{progress?.error || info?.error}</p>
                      )}
                    </div>
                  );
                },
              )}
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="text-sm">
                {notice}
              </p>
            )}
            <div
              className={cn(
                "grid items-start gap-4 @[56rem]/page:grid-cols-[minmax(0,1fr)_18rem]",
                mode === "sketch" && "@[72rem]/page:grid-cols-[16rem_minmax(0,1fr)_18rem]",
              )}
            >
              {mode === "sketch" && (
                <section className="col-span-full min-w-0 self-stretch @[72rem]/page:col-auto" aria-label="手绘画板">
                  <div className={`${panel} flex h-full flex-col gap-2 p-3`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground text-xs">画板</span>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!strokes.length}
                          onClick={() => {
                            setStrokes((previous) => previous.slice(0, -1));
                            setSketchPage(0);
                          }}
                        >
                          撤销上笔
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!strokes.length}
                          onClick={() => {
                            setStrokes([]);
                            setSketchPage(0);
                          }}
                        >
                          清空
                        </Button>
                      </div>
                    </div>
                    <div className="bg-background/40 relative min-h-56 flex-1 overflow-hidden rounded-md border">
                      <SketchPad
                        strokes={strokes}
                        label="手绘画板，画一个大概的轮廓"
                        disabled={sketch.status !== "ready"}
                        onStroke={(stroke) => {
                          setStrokes((previous) => [...previous, stroke]);
                          setSketchPage(0);
                        }}
                      />
                      {!strokes.length && (
                        <p className="text-muted-foreground pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-xs">
                          画一个大概的轮廓，不必工整
                        </p>
                      )}
                    </div>
                    <p className="text-muted-foreground text-xs">
                      {strokes.length
                        ? `${strokes.length} 笔 · 抬笔后自动匹配`
                        : "抬笔后自动匹配，画的过程中不打断笔顺。"}
                    </p>
                  </div>
                </section>
              )}
              <section
                ref={resultsRef}
                data-preview-grid
                tabIndex={-1}
                className={`${panel} focus-windows`}
                aria-label="搜索结果"
                aria-busy={busy}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm" role="status">
                    {mode === "sketch"
                      ? similarAnchor
                        ? `与 ${similarAnchor.asset.name} 相似 · ${resultTotal} 个字形`
                        : strokes.length
                          ? `与手绘相似 · ${resultTotal} 个字形`
                          : sketch.status === "preparing"
                            ? "正在建立索引…"
                            : "画一笔开始"
                      : loading
                        ? "正在搜索…"
                        : result
                          ? `${result.total.toLocaleString()} 个结果`
                          : "尚无结果"}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {mode === "sketch" && similarAnchor && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSimilarAnchor(null);
                          setSketchPage(0);
                        }}
                      >
                        返回
                      </Button>
                    )}
                    {mode === "sketch" && !similarAnchor && !!sketch.matches.length && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const top = sketch.matches[0];
                          if (!top) return;
                          setQuery(top.name);
                          setStrokes([]);
                          setSketchPage(0);
                          setMode("keyword");
                          invalidate();
                        }}
                      >
                        改用关键词
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || exporting || !pageItems.length}
                      onClick={() => {
                        const keys = new Set(pageItems.map(materialKey));
                        setSelected((previous) =>
                          allOnPageSelected
                            ? previous.filter((item) => !keys.has(materialKey(item)))
                            : [
                                ...previous,
                                ...pageItems.filter(
                                  (item) => !previous.some((entry) => materialKey(entry) === materialKey(item)),
                                ),
                              ].slice(0, 200),
                        );
                      }}
                    >
                      {allOnPageSelected ? "取消选择本页" : "选择本页"}
                    </Button>
                  </div>
                </div>
                {mode === "keyword" && !!query.trim() && result && !loading && (
                  <p className="text-muted-foreground mb-3 text-xs">检索词：{result.expandedQueries.join("、")}</p>
                )}
                {mode === "keyword" && !loading && !result?.items.length && (
                  <>
                    {result?.collections.every((source) => !source.version) ? (
                      <p className="text-muted-foreground py-12 text-center text-sm">
                        图标库尚未可用，请检查来源状态后重试。
                      </p>
                    ) : (
                      <EmptyState
                        className="py-6"
                        illustration={<SearchArt className="w-[160px]" />}
                        title={STATE_COPY["no-results"].title}
                        description="换个关键词，或还原图标库与风格筛选。"
                        quote={STATE_COPY["no-results"].quote}
                        quoteBy={STATE_COPY["no-results"].quoteBy}
                        action={
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                              setQuery("");
                              setCollection("all");
                              setStyle("all");
                              invalidate();
                            }}
                          >
                            {STATE_COPY["no-results"].action}
                          </Button>
                        }
                      />
                    )}
                  </>
                )}
                {mode === "sketch" && sketch.status === "idle" && (
                  <p className="text-muted-foreground py-12 text-center text-sm">
                    手绘只用已缓存的图标库。先回到关键词模式搜索一次，缓存就位后再来画。
                  </p>
                )}
                {mode === "sketch" && sketch.status === "failed" && (
                  <div className="space-y-2 py-12 text-center">
                    <p role="alert" className="text-destructive text-sm">
                      {sketch.error}
                    </p>
                    <Button size="sm" variant="outline" onClick={sketch.retry}>
                      重试
                    </Button>
                  </div>
                )}
                {mode === "sketch" && sketch.status === "ready" && !strokes.length && !similarAnchor && (
                  <p className="text-muted-foreground py-12 text-center text-sm">
                    在画板上画一个大概的轮廓；也可以点开任意图标后选「找相似图标」。
                  </p>
                )}
                {mode === "sketch" &&
                  sketch.status === "ready" &&
                  (!!strokes.length || !!similarAnchor) &&
                  !sketch.matches.length && (
                    <p className="text-muted-foreground py-12 text-center text-sm">
                      没找到相近的图标。换一种画法，或者用关键词试一次。
                    </p>
                  )}
                <StaggerList className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
                  {rows.map(({ key, match, item }) => {
                    if (!item) {
                      return <div key={key} className="bg-muted/40 min-h-28 rounded-md border" aria-hidden />;
                    }
                    const checked = selected.some((entry) => materialKey(entry) === key);
                    const active = !!current && materialKey(current) === key;
                    return (
                      <article
                        key={key}
                        className={`interactive-card bg-background/30 relative min-w-0 rounded-md border ${active ? "border-primary" : ""}`}
                      >
                        {match && (
                          <span className="text-muted-foreground absolute top-1 right-1.5 font-mono text-[0.625rem] tabular-nums">
                            {Math.round(match.score * 100)}%
                          </span>
                        )}
                        <button
                          data-preview-trigger
                          onKeyDown={handlePreviewGridKeyDown}
                          type="button"
                          aria-label={`预览 ${item.asset.collection}:${item.asset.name}`}
                          aria-pressed={active}
                          className="focus-windows flex w-full min-w-0 flex-col items-center gap-3 rounded-md px-2 pt-4 pb-2"
                          disabled={busy}
                          onClick={(event) => {
                            setCurrent(item);
                            setNotice("");
                            revealDetails(event.currentTarget);
                          }}
                        >
                          <img alt="" src={materialPreview(item, active ? color : gridColor)} className="size-9" />
                          <span className="w-full text-center text-xs break-all">{item.asset.name}</span>
                          <span className="text-muted-foreground text-xs">
                            {item.asset.collection}
                            {match && match.variants.length > 1 ? ` · ${match.variants.length} 个尺寸` : ""}
                          </span>
                        </button>
                        <label className="flex min-h-9 items-center justify-center gap-2 px-2 pb-2 text-xs">
                          <Checkbox
                            aria-label={`选择 ${item.asset.collection}:${item.asset.name}`}
                            checked={checked}
                            disabled={exporting || busy || (!checked && selected.length >= 200)}
                            onCheckedChange={() => toggle(item)}
                          />
                          加入导出
                        </label>
                      </article>
                    );
                  })}
                </StaggerList>
                {!!resultTotal && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <span className="text-muted-foreground text-xs">
                      {mode === "sketch"
                        ? `${sketchPage * SKETCH_PAGE_SIZE + 1}–${Math.min((sketchPage + 1) * SKETCH_PAGE_SIZE, resultTotal)} / ${resultTotal.toLocaleString()}`
                        : `${offset + 1}–${Math.min(offset + LIMIT, resultTotal)} / ${resultTotal.toLocaleString()}`}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || (mode === "sketch" ? sketchPage === 0 : offset === 0)}
                        ref={previousRef}
                        onClick={(e) => {
                          if (mode === "sketch") {
                            setSketchPage((page) => Math.max(0, page - 1));
                            return;
                          }
                          navigate("previous", e.currentTarget, () => {
                            setLoading(true);
                            setOffset(Math.max(0, offset - LIMIT));
                            setIntent((previous) => ({ epoch: previous.epoch + 1, refresh: false }));
                          });
                        }}
                      >
                        上一页
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          busy ||
                          (mode === "sketch"
                            ? (sketchPage + 1) * SKETCH_PAGE_SIZE >= resultTotal
                            : offset + LIMIT >= resultTotal)
                        }
                        ref={nextRef}
                        onClick={(e) => {
                          if (mode === "sketch") {
                            setSketchPage((page) => page + 1);
                            return;
                          }
                          navigate("next", e.currentTarget, () => {
                            setLoading(true);
                            setOffset(offset + LIMIT);
                            setIntent((previous) => ({ epoch: previous.epoch + 1, refresh: false }));
                          });
                        }}
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                )}
              </section>
              <aside
                ref={detailsRef}
                tabIndex={-1}
                className={`${panel} focus-windows space-y-4`}
                aria-label="素材详情"
              >
                {current ? (
                  <>
                    <Button size="sm" variant="outline" className="@[56rem]/page:hidden" onClick={returnToResults}>
                      返回图标结果
                    </Button>
                    <div>
                      <h2 className="text-sm font-semibold break-all">{current.asset.name}</h2>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {current.asset.collection} · v{current.version}
                      </p>
                    </div>
                    <div className="bg-background/40 flex min-h-36 items-center justify-center rounded-md border">
                      <img
                        src={materialPreview(current, color)}
                        alt={`${current.asset.name}图标预览`}
                        className="size-24"
                      />
                    </div>
                    {currentMatch && currentMatch.variants.length > 1 && (
                      <div className="space-y-1">
                        <p className="text-muted-foreground text-xs">同字形变体</p>
                        <div className="flex flex-wrap gap-1">
                          {currentMatch.variants.map((name) => (
                            <Button
                              key={name}
                              size="sm"
                              variant={name === current.asset.name ? "default" : "outline"}
                              className="h-7 min-w-8 px-2 font-mono text-xs"
                              disabled={variantBusy || exporting || name === current.asset.name}
                              onClick={() => void pickVariant(name)}
                            >
                              {variantLabel(name)}
                            </Button>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="space-y-2 text-sm">
                      <p className="text-muted-foreground text-xs">
                        {current.license} · 允许商用；分发时保留版权和许可声明。
                      </p>
                      <Button
                        variant="link"
                        size="sm"
                        className="h-auto p-0"
                        onClick={() => {
                          void openUrl(current.sourceUrl).catch((e: unknown) => setNotice(String(e)));
                        }}
                      >
                        <ExternalLink className="size-3.5" />
                        查看原始素材
                      </Button>
                    </div>
                  </>
                ) : (
                  <EmptyState
                    className="border-0 bg-transparent px-0 py-2"
                    illustration={<SlotArt className="w-[132px]" />}
                    title={STATE_COPY.unconfigured.title}
                    description="从结果里选一个图标，这里显示详情与变体。"
                    quote={STATE_COPY.unconfigured.quote}
                    quoteBy={STATE_COPY.unconfigured.quoteBy}
                  />
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-sm leading-5">颜色</span>
                    <MaterialColorPicker
                      value={color}
                      disabled={exporting || copying}
                      onPreview={setColor}
                      onCommit={setGridColor}
                    />
                  </div>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className="text-sm leading-5">尺寸</span>
                    <NativeSelect
                      className="h-9 w-full"
                      aria-label="图标尺寸"
                      value={size}
                      disabled={exporting || copying}
                      onChange={(e) => setSize(Number(e.target.value))}
                    >
                      {[16, 24, 32, 48, 64, 128, 256, 512, 1024].map((value) => (
                        <NativeSelectOption key={value} value={value}>
                          {value} px
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                </div>
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm leading-5">导出格式</span>
                  <NativeSelect
                    className="h-9 w-full"
                    aria-label="导出格式"
                    value={format}
                    disabled={exporting}
                    onChange={(e) => setFormat(e.target.value)}
                  >
                    <NativeSelectOption value="svg">SVG · 矢量</NativeSelectOption>
                    <NativeSelectOption value="png">PNG · 透明背景</NativeSelectOption>
                  </NativeSelect>
                </label>
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-1">
                    <span className="text-sm">PNG 复制长边</span>
                    <HelpTooltip label="PNG 复制分辨率说明">
                      按所选像素从 SVG 重新渲染，保持比例和透明背景。此设置独立于 SVG 与归档导出的尺寸。
                    </HelpTooltip>
                  </div>
                  <NativeSelect
                    className="h-9 w-full"
                    aria-label="PNG 复制长边"
                    value={pngLongEdge}
                    disabled={exporting || copying}
                    onChange={(e) => setPngLongEdge(Number(e.target.value))}
                  >
                    {[512, 1024, 2048, 4096].map((value) => (
                      <NativeSelectOption key={value} value={value}>
                        {value} px
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!current || copying || exporting || loading}
                    onClick={() => void copy("svg")}
                  >
                    <Copy className="size-4" />
                    {copying ? "正在复制…" : "复制 SVG"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!current || copying || exporting || loading}
                    onClick={() => void copy("png")}
                  >
                    <Copy className="size-4" />
                    复制 PNG
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!current || exporting}
                    onClick={() => {
                      if (!current) return;
                      setSimilarAnchor(current);
                      setMode("sketch");
                      setSketchPage(0);
                      setNotice("");
                    }}
                  >
                    <Search className="size-4" />
                    找相似图标
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={
                      !current ||
                      exporting ||
                      loading ||
                      (selected.length >= 200 &&
                        !!current &&
                        !selected.some((item) => materialKey(item) === materialKey(current)))
                    }
                    onClick={() => {
                      if (current) toggle(current);
                    }}
                  >
                    {current && selected.some((item) => materialKey(item) === materialKey(current))
                      ? "移出导出"
                      : "加入导出"}
                  </Button>
                </div>
              </aside>
            </div>
            <div
              className={`${panel} fluent-toolbar sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3`}
            >
              <div>
                <span className="text-sm">已选 {selected.length} / 200 项</span>
                <p className="text-muted-foreground mt-1 text-xs">ZIP 内包含图标、完整许可和来源清单。</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={!selected.length || exporting}
                  onClick={() => {
                    setSelected([]);
                    setExportNotice("");
                  }}
                >
                  清空选择
                </Button>
                <Button
                  ref={exportTrigger}
                  disabled={!selected.length || exporting}
                  onClick={() => {
                    setExportOpen(true);
                    setExportError("");
                    setExportNotice("");
                    setExportProgress({});
                  }}
                >
                  <Download className="size-4" />
                  导出所选
                </Button>
              </div>
            </div>
          </div>
          <Dialog open={exportOpen} onOpenChange={setExportOpen} busy={exporting}>
            <DialogContent
              size="wide"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (exportTrigger.current && !exportTrigger.current.disabled) exportTrigger.current.focus();
                else resultsRef.current?.focus();
              }}
            >
              <DialogHeader>
                <DialogTitle>导出素材与许可</DialogTitle>
                <DialogDescription>
                  {selected.length} 项 · {format.toUpperCase()} · {size} px · {color}
                  。已有同名归档不会覆盖，请选择新文件名。
                </DialogDescription>
              </DialogHeader>
              <div
                role="region"
                aria-label="待导出素材"
                tabIndex={selected.length > 0 ? 0 : undefined}
                className="focus-windows max-h-72 overflow-y-auto"
              >
                <ul className="space-y-2">
                  {selected.map((item) => {
                    const progress = exportProgress[materialProgressKey(item)];
                    return (
                      <li key={materialKey(item)} className="flex items-center gap-3 rounded-md border p-2 text-sm">
                        <img src={materialPreview(item, color)} alt="" className="size-6 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="break-all">
                            {item.asset.collection}:{item.asset.name}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            v{item.version} · {item.license}
                          </p>
                        </div>
                        <span className="text-muted-foreground shrink-0 text-xs">
                          {progress ? (progressLabel[progress.status] ?? progress.status) : "等待导出"}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={exporting}
                          aria-label={`移除 ${item.asset.collection}:${item.asset.name}`}
                          onClick={() => toggle(item)}
                        >
                          移除
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
              {exportError && (
                <p role="alert" className="text-destructive text-sm">
                  {exportError}
                </p>
              )}
              {exportNotice && (
                <p role="status" className="text-sm break-all">
                  {exportNotice}
                </p>
              )}
              <DialogFooter>
                {exporting ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (exportId.current)
                        void cancelMaterialTask(exportId.current).catch((e: unknown) => setExportError(String(e)));
                    }}
                  >
                    取消导出
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => setExportOpen(false)}>
                    关闭
                  </Button>
                )}
                <Button disabled={exporting || !selected.length} onClick={() => void runExport()}>
                  {exporting ? "正在导出…" : "选择位置并保存 ZIP"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>
        <TabsContent value="images" forceMount hidden={tab !== "images"}>
          <ImageMaterialsPanel active={tab === "images"} onBusyChange={setImageBusy} />
        </TabsContent>
        <TabsContent value="logos" forceMount hidden={tab !== "logos"}>
          <LogoMaterialsPanel active={tab === "logos"} onBusyChange={setLogoBusy} />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
