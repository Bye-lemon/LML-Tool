import { useCallback, useEffect, useRef, useState } from "react";
import {
  Copy,
  Download,
  ExternalLink,
  ImageOff,
  LayoutGrid,
  List,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StaggerList } from "@/components/layout/motion";
import { EmptyState } from "@/components/layout/EmptyState";
import { SlotArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { useLatestTask } from "@/hooks/useLatestTask";
import { useStackedPreviewNavigation } from "@/hooks/useStackedPreviewNavigation";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { cancelMaterialTask } from "@/lib/materials";
import { openUrl } from "@/lib/tauri-commands";
import { handlePreviewGridKeyDown } from "@/lib/preview-grid-navigation";
import {
  exportMaterialImages,
  imageAttribution,
  imageLicenseLabel,
  searchMaterialImages,
  getMaterialImageSourceStatus,
  setUnsplashAccessKey,
  removeUnsplashAccessKey,
  type MaterialImage,
  type MaterialImageProgress,
  type MaterialImageSearchResult,
} from "@/lib/material-images";
import type { MaterialImageSearchRequest } from "@/lib/generated/specta-bindings";

const panel = "min-w-0 rounded-lg border bg-card/70 p-4";
const statusLabel: Record<string, string> = {
  checking: "读取最新作品记录",
  downloading: "正在下载图片",
  downloaded: "图片已接收",
  prepared: "已加入归档",
  completed: "已保存",
  failed: "失败",
  cancelled: "已取消",
};
type Filters = Pick<MaterialImageSearchRequest, "orientation" | "orderBy" | "minLongEdge">;
const initialFilters: Filters = { orientation: "all", orderBy: "relevant", minLongEdge: 0 };
const dimensions = (item: MaterialImage) =>
  item.width && item.height ? `${item.width} × ${item.height}` : "尺寸未提供";

function Thumbnail({ item, large = false }: { item: MaterialImage; large?: boolean }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const source = large ? item.previewUrl : item.thumbnailUrl;
  return failedSource === source ? (
    <div
      className="text-muted-foreground flex h-full min-h-20 flex-col items-center justify-center gap-2 text-xs"
      role="img"
      aria-label={`${item.title}预览不可用`}
    >
      <ImageOff className="size-5" aria-hidden />
      预览不可用
    </div>
  ) : (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Image loading errors need a visible fallback, not an interactive image.
    <img
      src={source}
      alt={large ? `${item.title}图片预览` : ""}
      referrerPolicy="no-referrer"
      loading={large ? "eager" : "lazy"}
      className={`h-full w-full ${large ? "object-contain" : "object-cover"}`}
      onError={() => setFailedSource(source)}
    />
  );
}

const unsplashHome = "https://unsplash.com/?utm_source=lml-tool&utm_medium=referral";
function PhotoCredit({ item, visit }: { item: MaterialImage; visit: (url: string | null) => Promise<void> }) {
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-xs">
      <span>Photo by</span>
      <Button
        size="sm"
        variant="link"
        className="h-auto max-w-full min-w-0 p-0 text-left text-xs break-words whitespace-normal"
        disabled={!item.creatorUrl}
        onClick={() => void visit(item.creatorUrl)}
      >
        {item.creator ?? "来源未提供"}
      </Button>
      <span>on</span>
      <Button size="sm" variant="link" className="h-auto p-0 text-xs" onClick={() => void visit(unsplashHome)}>
        Unsplash
      </Button>
    </p>
  );
}

export function ImageMaterialsPanel({
  active,
  onBusyChange,
}: {
  active: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [result, setResult] = useState<MaterialImageSearchResult | null>(null);
  const [completedRequest, setCompletedRequest] = useState<{ query: string; filters: Filters } | null>(null);
  const [current, setCurrent] = useState<MaterialImage | null>(null);
  const [selected, setSelected] = useState<MaterialImage[]>([]);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [loading, setLoading] = useState(false);
  const [previousActive, setPreviousActive] = useState(active);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [draftKey, setDraftKey] = useState("");
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const [sourceNotice, setSourceNotice] = useState("");
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus(loading || exporting);
  const [exportError, setExportError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [progress, setProgress] = useState<Record<string, MaterialImageProgress>>({});
  const exportId = useRef<string | null>(null);
  const sourceTrigger = useRef<HTMLButtonElement>(null);
  const exportTrigger = useRef<HTMLButtonElement>(null);
  const actionLock = useRef(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const { begin, cancel } = useLatestTask();
  const { resultsRef, detailsRef, revealDetails, returnToResults } = useStackedPreviewNavigation();
  const stopSearch = useCallback(
    (notify: boolean) => {
      cancel();
      generation.current++;
      setLoading(false);
      setLastQuery(completedRequest?.query ?? "");
      if (completedRequest) setFilters(completedRequest.filters);
      if (notify) setNotice("已取消搜索，已有结果和选择已保留。");
    },
    [cancel, completedRequest],
  );
  const ready = Object.values(progress).filter(
    (event) => event.status === "prepared" || event.status === "completed",
  ).length;
  useDesktopTask(
    active && (loading || exporting),
    exporting && selected.length ? (ready / selected.length) * 100 : undefined,
    active && (!!error || !!exportError),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (exportId.current) void cancelMaterialTask(exportId.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!active) {
      cancel();
      generation.current++;
    }
  }, [active, cancel]);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    void getMaterialImageSourceStatus()
      .then((saved) => {
        if (!disposed) setConfigured(saved);
      })
      .catch((reason) => {
        if (!disposed) setSourceError(String(reason));
      });
    return () => {
      disposed = true;
    };
  }, [active]);

  if (previousActive !== active) {
    setPreviousActive(active);
    if (!active) {
      setLoading(false);
      setLastQuery(completedRequest?.query ?? "");
      if (completedRequest) setFilters(completedRequest.filters);
      if (loading) setNotice("已取消搜索，已有结果和选择已保留。");
    }
  }

  async function updateKey(remove = false) {
    if (sourceBusy) return;
    setSourceBusy(true);
    setSourceError("");
    setSourceNotice("");
    try {
      if (remove) await removeUnsplashAccessKey();
      else await setUnsplashAccessKey(draftKey.trim());
      if (!mounted.current) return;
      setConfigured(!remove);
      setDraftKey("");
      setRemoveConfirm(false);
      setSourceNotice(remove ? "已移除 Access Key。" : "Access Key 已保存，可以搜索图片。");
      setResult(null);
      setCompletedRequest(null);
      setLastQuery("");
      setCurrent(null);
    } catch (reason) {
      if (mounted.current) setSourceError(String(reason));
    } finally {
      if (mounted.current) setSourceBusy(false);
    }
  }

  async function runSearch(nextFilters: Filters, page: number, value: string) {
    if (configured !== true) {
      setSourceOpen(true);
      return;
    }
    if (!value.trim()) {
      setError("请输入图片关键词。");
      return;
    }
    const signal = begin();
    const sequence = ++generation.current;
    setLoading(true);
    setError("");
    setNotice("");
    setLastQuery(value.trim());
    try {
      const next = await searchMaterialImages({ ...nextFilters, query: value.trim(), page }, signal);
      if (signal.aborted || !mounted.current || sequence !== generation.current) return;
      setResult(next);
      setCompletedRequest({ query: value.trim(), filters: nextFilters });
      setCurrent(next.items[0] ?? null);
    } catch (reason) {
      if (!signal.aborted && mounted.current && sequence === generation.current) {
        setError(String(reason));
        setResult(null);
        setCompletedRequest(null);
        setCurrent(null);
      }
    } finally {
      if (mounted.current && sequence === generation.current) setLoading(false);
    }
  }
  function changeFilter(next: Filters) {
    setFilters(next);
    if (lastQuery) void runSearch(next, 1, lastQuery);
  }
  function toggle(item: MaterialImage) {
    if (exporting || !item.downloadAllowed) return;
    setSelected((previous) =>
      previous.some((entry) => entry.id === item.id)
        ? previous.filter((entry) => entry.id !== item.id)
        : previous.length < 20
          ? [...previous, item]
          : previous,
    );
    setProgress({});
    setExportError("");
    setExportNotice("");
  }
  async function visit(url: string | null) {
    if (!url) return;
    try {
      await openUrl(url);
    } catch (reason) {
      if (mounted.current) setNotice(`打开链接失败：${String(reason)}`);
    }
  }
  async function copyAttribution() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(imageAttribution(current));
      if (mounted.current) setNotice("已复制作品、作者、来源、许可链接与修改说明。");
    } catch (reason) {
      if (mounted.current) setNotice(`复制署名失败：${String(reason)}`);
    }
  }
  async function runExport() {
    if (actionLock.current || !selected.length) return;
    actionLock.current = true;
    const id = crypto.randomUUID();
    exportId.current = id;
    setExporting(true);
    onBusyChange(true);
    setProgress({});
    setExportError("");
    setExportNotice("");
    try {
      const exported = await exportMaterialImages(id, selected, (event) => {
        if (!mounted.current || exportId.current !== id) return;
        setProgress((previous) => ({
          ...previous,
          [event.key]: {
            ...event,
            bytes: Math.max(event.bytes, previous[event.key]?.bytes ?? 0),
            totalBytes: event.totalBytes ?? previous[event.key]?.totalBytes ?? null,
          },
        }));
      });
      if (mounted.current)
        setExportNotice(
          exported ? `已保存 ${exported.files} 张图片与来源记录：${exported.path}` : "已取消保存，所选图片已保留。",
        );
    } catch (reason) {
      if (mounted.current) {
        if (String(reason).includes("任务已取消")) setExportNotice("已取消下载，所选图片已保留。");
        else setExportError(String(reason));
      }
    } finally {
      actionLock.current = false;
      exportId.current = null;
      if (mounted.current) {
        setExporting(false);
        onBusyChange(false);
      }
    }
  }
  const visible = result?.items ?? [];
  const selectable = visible.filter((item) => item.downloadAllowed);
  const allSelected = !!selectable.length && selectable.every((item) => selected.some((entry) => entry.id === item.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
          <ShieldCheck className="size-4" aria-hidden />
          <Button
            variant="link"
            size="sm"
            className="h-auto px-1 py-0 text-xs"
            onClick={() => void visit(unsplashHome)}
          >
            Unsplash
          </Button>
          <span>Unsplash License</span>
        </div>
        <Button
          ref={sourceTrigger}
          variant="outline"
          size="sm"
          disabled={exporting || loading}
          onClick={() => setSourceOpen(true)}
        >
          <SlidersHorizontal className="size-4" />
          图片来源
        </Button>
      </div>
      {configured === false && <p className="text-sm">搜索前请在「图片来源」中配置 Unsplash Access Key。</p>}
      {sourceError && !sourceOpen && (
        <p role="alert" className="text-destructive text-sm">
          {sourceError}
        </p>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void runSearch(filters, 1, query);
        }}
      >
        <label className="relative min-w-48 flex-1">
          <span className="sr-only">图片关键词</span>
          <Search aria-hidden className="text-muted-foreground absolute top-2.5 left-3 size-4" />
          <Input
            value={query}
            maxLength={128}
            className="pl-9"
            placeholder="中文或英文关键词"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Button type="submit" disabled={exporting || configured !== true}>
          搜索图片
        </Button>
        {loading && (
          <Button variant="outline" type="button" onClick={() => stopSearch(true)}>
            取消搜索
          </Button>
        )}
      </form>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-40">
          <span className="text-sm leading-5">方向</span>
          <NativeSelect
            className="h-9 w-full"
            aria-label="图片方向"
            value={filters.orientation}
            disabled={exporting}
            onChange={(event) => changeFilter({ ...filters, orientation: event.target.value })}
          >
            <NativeSelectOption value="all">不限</NativeSelectOption>
            <NativeSelectOption value="wide">横图</NativeSelectOption>
            <NativeSelectOption value="tall">竖图</NativeSelectOption>
            <NativeSelectOption value="square">方图</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-48">
          <span className="text-sm leading-5">最低长边</span>
          <NativeSelect
            className="h-9 w-full"
            aria-label="图片最低长边"
            value={filters.minLongEdge}
            disabled={exporting}
            onChange={(event) => changeFilter({ ...filters, minLongEdge: Number(event.target.value) })}
          >
            <NativeSelectOption value={0}>不限</NativeSelectOption>
            <NativeSelectOption value={1920}>1920 px</NativeSelectOption>
            <NativeSelectOption value={3840}>3840 px</NativeSelectOption>
          </NativeSelect>
        </label>
        <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-48">
          <span className="text-sm leading-5">排序</span>
          <NativeSelect
            className="h-9 w-full"
            aria-label="图片排序"
            value={filters.orderBy}
            disabled={exporting}
            onChange={(event) => changeFilter({ ...filters, orderBy: event.target.value })}
          >
            <NativeSelectOption value="relevant">相关度</NativeSelectOption>
            <NativeSelectOption value="latest">最新</NativeSelectOption>
          </NativeSelect>
        </label>
        <div className="ml-auto flex items-center gap-1" aria-label="结果布局">
          <Button
            size="icon"
            variant="outline"
            aria-label="画面优先"
            aria-pressed={view === "grid"}
            onClick={() => setView("grid")}
          >
            <LayoutGrid className="size-4" />
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label="批量挑选"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <List className="size-4" />
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm break-all">
          {notice}
        </p>
      )}
      <div className="grid items-start gap-4 @[56rem]/page:grid-cols-[minmax(0,1fr)_18rem]">
        <section
          ref={resultsRef}
          data-preview-grid
          tabIndex={-1}
          className={`${panel} focus-windows`}
          aria-label="图片搜索结果"
          aria-busy={loading}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span role="status" className="text-sm">
              {loading ? "正在搜索图片…" : result ? `本页 ${visible.length} 张 · 第 ${result.page} 页` : "尚无结果"}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={loading || exporting || !selectable.length}
              onClick={() => {
                const ids = new Set(selectable.map((item) => item.id));
                setSelected((previous) =>
                  allSelected
                    ? previous.filter((item) => !ids.has(item.id))
                    : [
                        ...previous,
                        ...selectable.filter((item) => !previous.some((entry) => entry.id === item.id)),
                      ].slice(0, 20),
                );
                setProgress({});
                setExportError("");
                setExportNotice("");
              }}
            >
              {allSelected ? "取消选择本页" : "选择本页图片"}
            </Button>
          </div>
          {result && (
            <p className="text-muted-foreground mb-3 text-xs">
              检索词：{result.searchQuery} · 来源估计 {result.resultCount.toLocaleString()} 项
              {result.resultCount > 2000 ? " · 最多查看前 100 页" : ""}
              {result.cached ? " · 使用 10 分钟内的搜索缓存" : ""}
              {result.filteredCount ? ` · 本页排除 ${result.filteredCount} 项（尺寸、许可或记录不适用）` : ""}
              {result.remainingRequests !== null
                ? ` · 查询时 API 剩余 ${result.remainingRequests}${result.requestLimit !== null ? ` / ${result.requestLimit}` : ""} 次`
                : ""}
            </p>
          )}
          {!loading && result && !visible.length && (
            <p className="text-muted-foreground py-10 text-center text-sm">
              本页没有符合条件的图片，可调整筛选或查看下一页。
            </p>
          )}
          <StaggerList
            className={view === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3" : "space-y-2"}
          >
            {visible.map((item) => {
              const checked = selected.some((entry) => entry.id === item.id);
              return (
                <article
                  key={item.id}
                  className={`interactive-card bg-background/30 min-w-0 rounded-md border ${current?.id === item.id ? "border-primary" : ""} ${view === "list" ? "flex flex-wrap items-center gap-3 p-2" : "overflow-hidden"}`}
                >
                  <button
                    data-preview-trigger
                    onKeyDown={handlePreviewGridKeyDown}
                    type="button"
                    aria-label={`预览图片 ${item.title}`}
                    aria-pressed={current?.id === item.id}
                    disabled={loading}
                    className={`focus-windows bg-muted/40 overflow-hidden ${view === "grid" ? "block aspect-[4/3] w-full" : "h-16 w-24 shrink-0 rounded"}`}
                    onClick={(event) => {
                      setCurrent(item);
                      setNotice("");
                      revealDetails(event.currentTarget);
                    }}
                  >
                    <Thumbnail item={item} />
                  </button>
                  <div className={view === "grid" ? "space-y-1 p-2" : "min-w-32 flex-1 space-y-1"}>
                    <p className="text-sm break-words">{item.title}</p>
                    <PhotoCredit item={item} visit={visit} />
                    <p className="text-muted-foreground text-xs">
                      {dimensions(item)} · {item.source || item.provider || "来源未提供"}
                    </p>
                    <p className={`text-xs ${item.downloadAllowed ? "text-muted-foreground" : "text-destructive"}`}>
                      {imageLicenseLabel(item)}
                      {!item.downloadAllowed ? " · 不可下载" : ""}
                    </p>
                  </div>
                  <label
                    className={`flex min-h-9 items-center gap-2 text-xs ${view === "grid" ? "px-2 pb-2" : "shrink-0"}`}
                  >
                    <Checkbox
                      aria-label={`选择图片 ${item.title}`}
                      checked={checked}
                      disabled={loading || exporting || !item.downloadAllowed || (!checked && selected.length >= 20)}
                      onCheckedChange={() => toggle(item)}
                    />
                    加入下载
                  </label>
                </article>
              );
            })}
          </StaggerList>
          {result && result.pageCount > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <span className="text-muted-foreground text-xs">可访问前 {result.pageCount} 页（每页最多 20 项）</span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loading || exporting || result.page <= 1}
                  ref={previousRef}
                  onClick={(e) =>
                    navigate(
                      "previous",
                      e.currentTarget,
                      () =>
                        void runSearch(
                          completedRequest?.filters ?? filters,
                          result.page - 1,
                          completedRequest?.query ?? lastQuery,
                        ),
                    )
                  }
                >
                  上一页图片
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loading || exporting || result.page >= result.pageCount}
                  ref={nextRef}
                  onClick={(e) =>
                    navigate(
                      "next",
                      e.currentTarget,
                      () =>
                        void runSearch(
                          completedRequest?.filters ?? filters,
                          result.page + 1,
                          completedRequest?.query ?? lastQuery,
                        ),
                    )
                  }
                >
                  下一页图片
                </Button>
              </div>
            </div>
          )}
        </section>
        <aside ref={detailsRef} tabIndex={-1} className={`${panel} focus-windows space-y-3`} aria-label="图片详情">
          {current ? (
            <>
              <Button size="sm" variant="outline" className="@[56rem]/page:hidden" onClick={returnToResults}>
                返回图片结果
              </Button>
              <div className="bg-muted/40 aspect-[4/3] overflow-hidden rounded-md">
                <Thumbnail item={current} large />
              </div>
              <h2 className="text-sm font-semibold break-words">{current.title}</h2>
              <PhotoCredit item={current} visit={visit} />
              <dl className="space-y-2 text-sm">
                <div className="flex flex-wrap gap-x-3">
                  <dt className="text-muted-foreground">索引尺寸</dt>
                  <dd>{dimensions(current)}</dd>
                </div>
                <div className="flex flex-wrap gap-x-3">
                  <dt className="text-muted-foreground">作者</dt>
                  <dd className="break-words">{current.creator ?? "来源未提供"}</dd>
                </div>
                <div className="flex flex-wrap gap-x-3">
                  <dt className="text-muted-foreground">来源</dt>
                  <dd className="break-all">{current.source || current.provider || "来源未提供"}</dd>
                </div>
              </dl>
              <div className="bg-muted/40 space-y-2 rounded-md p-3 text-sm">
                <p>{imageLicenseLabel(current)}</p>
                <p className="text-muted-foreground text-xs">
                  {current.downloadAllowed
                    ? "允许免费商用；未经修改的图片转售等用途受限制，请查看许可条款。"
                    : current.restriction}
                </p>
                <p className="text-muted-foreground text-xs">人物 / 商标授权：来源未提供</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current.sourceUrl}
                  onClick={() => void visit(current.sourceUrl)}
                >
                  <ExternalLink className="size-4" />
                  原始作品
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current.licenseUrl}
                  onClick={() => void visit(current.licenseUrl)}
                >
                  许可条款
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!current.downloadAllowed}
                  onClick={() => void copyAttribution()}
                >
                  <Copy className="size-4" />
                  复制署名
                </Button>
                <Button
                  size="sm"
                  disabled={
                    exporting ||
                    loading ||
                    !current.downloadAllowed ||
                    (selected.length >= 20 && !selected.some((item) => item.id === current.id))
                  }
                  onClick={() => toggle(current)}
                >
                  {selected.some((item) => item.id === current.id) ? "移出下载" : "加入下载"}
                </Button>
              </div>
              <details className="border-t pt-3 text-xs">
                <summary className="text-muted-foreground">来源与许可记录</summary>
                <div className="mt-2 space-y-2 break-words">
                  <p>Unsplash ID：{current.id}</p>
                  <p>读取时间：{current.retrievedAt}</p>
                  <p className="whitespace-pre-wrap">{imageAttribution(current)}</p>
                </div>
              </details>
            </>
          ) : (
            <EmptyState
              className="py-6"
              illustration={<SlotArt className="w-[132px]" />}
              title={STATE_COPY.unconfigured.title}
              description="从搜索结果里选一张图片查看来源与许可。"
              quote={STATE_COPY.unconfigured.quote}
              quoteBy={STATE_COPY.unconfigured.quoteBy}
            />
          )}
        </aside>
      </div>
      <div className={`${panel} fluent-toolbar sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex min-w-0 items-center gap-3">
          <div>
            <p className="text-sm">已选 {selected.length} / 20 张图片</p>
            <p className="text-muted-foreground mt-1 text-xs">完整尺寸图片 + 来源与许可记录 + 署名说明</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={exporting || !selected.length}
            onClick={() => {
              setSelected([]);
              setProgress({});
              setExportNotice("");
              setExportError("");
            }}
          >
            清空图片选择
          </Button>
          <Button
            ref={exportTrigger}
            disabled={exporting || !selected.length}
            onClick={() => {
              setExportOpen(true);
              setExportError("");
              setExportNotice("");
            }}
          >
            <Download className="size-4" />
            下载所选图片
          </Button>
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
            <DialogTitle>下载图片与来源记录</DialogTitle>
            <DialogDescription>
              保存 {selected.length} 张图片和来源记录为 ZIP。已有同名文件不会覆盖；单图最多 40 MiB，图片总量最多 200
              MiB。
            </DialogDescription>
          </DialogHeader>
          <DialogBody
            role="region"
            aria-label="待下载图片"
            tabIndex={selected.length ? 0 : undefined}
            className="focus-windows max-h-80"
          >
            <p className="text-muted-foreground text-xs">
              保存前重新读取作品记录并向 Unsplash 上报下载。人物、商标授权需按用途核对。
            </p>
            <ul aria-label="下载图片清单" className="space-y-2">
              {selected.map((item) => {
                const event = progress[item.id];
                const percent = event?.totalBytes ? Math.min(100, (event.bytes / event.totalBytes) * 100) : undefined;
                return (
                  <li key={item.id} className="rounded-md border p-3">
                    <div className="flex items-start gap-3">
                      <div className="bg-muted/40 size-12 shrink-0 overflow-hidden rounded">
                        <Thumbnail item={item} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm break-words">{item.title}</p>
                        <PhotoCredit item={item} visit={visit} />
                        <p className="text-muted-foreground text-xs">{imageLicenseLabel(item)}</p>
                        <Button
                          size="sm"
                          variant="link"
                          className="h-auto p-0 text-xs"
                          onClick={() => void visit(item.sourceUrl)}
                        >
                          原始作品链接
                        </Button>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={exporting}
                        aria-label={`移除图片 ${item.title}`}
                        onClick={() => toggle(item)}
                      >
                        移除
                      </Button>
                    </div>
                    <div className="mt-2 min-h-8 space-y-1">
                      <div className="text-muted-foreground flex flex-wrap justify-between gap-1 text-xs">
                        <span>{event ? (statusLabel[event.status] ?? event.status) : "等待下载"}</span>
                        {!!event?.bytes && (
                          <span>
                            {(event.bytes / 1024 / 1024).toFixed(1)} MiB
                            {event.totalBytes ? ` / ${(event.totalBytes / 1024 / 1024).toFixed(1)} MiB` : ""}
                          </span>
                        )}
                      </div>
                      {percent !== undefined && (
                        <div
                          className="bg-muted h-1 overflow-hidden rounded"
                          role="progressbar"
                          aria-label={`${item.title}下载进度`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(percent)}
                        >
                          <div className="bg-primary h-full" style={{ width: `${percent}%` }} />
                        </div>
                      )}
                      {event?.error && <p className="text-destructive text-xs break-all">{event.error}</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <details className="text-xs">
              <summary>保存内容</summary>
              <ul className="text-muted-foreground mt-2 list-inside list-disc space-y-1">
                <li>images/：完整尺寸（full）图片，保留 JPG、PNG 或 WebP 格式</li>
                <li>source-and-license.json：来源、作者、许可版本、链接、读取时间、实际尺寸及 SHA-256</li>
                <li>ATTRIBUTION.txt：摄影师与 Unsplash 署名、本应用未修改图片的说明</li>
              </ul>
            </details>
            {exportError && (
              <p role="alert" className="text-destructive text-sm break-all">
                {exportError}
              </p>
            )}
            {exportNotice && (
              <p role="status" className="text-sm break-all">
                {exportNotice}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            {exporting ? (
              <Button
                variant="outline"
                onClick={() => {
                  if (exportId.current)
                    void cancelMaterialTask(exportId.current).catch((reason) => setExportError(String(reason)));
                }}
              >
                取消图片下载
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setExportOpen(false)}>
                关闭
              </Button>
            )}
            <Button disabled={exporting || !selected.length} onClick={() => void runExport()}>
              {exporting ? "正在保存…" : "选择位置并保存图片 ZIP"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={sourceOpen}
        busy={sourceBusy}
        onOpenChange={(open) => {
          setSourceOpen(open);
          if (!open) {
            setDraftKey("");
            setRemoveConfirm(false);
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            sourceTrigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>图片来源</DialogTitle>
            <DialogDescription>
              关键词和筛选条件发送给 Unsplash。Access Key 保存在 Windows 凭据管理器中。
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3 text-sm">
            {configured ? (
              <p>已保存 Access Key；搜索时检查访问权限。</p>
            ) : (
              <EmptyState
                className="py-6"
                illustration={<SlotArt className="w-[112px]" />}
                title={STATE_COPY.unconfigured.title}
                description="填入下面的 Access Key 才能搜索图片。"
                quote={STATE_COPY.unconfigured.quote}
                quoteBy={STATE_COPY.unconfigured.quoteBy}
              />
            )}
            <label className="block space-y-2">
              <span>Unsplash Access Key</span>
              <Input
                type="password"
                autoComplete="off"
                value={draftKey}
                disabled={sourceBusy}
                maxLength={256}
                placeholder={configured ? "输入新密钥可替换已保存密钥" : "填写开发者应用的 Access Key"}
                onChange={(event) => setDraftKey(event.target.value)}
              />
            </label>
            <Button disabled={sourceBusy || !draftKey.trim()} onClick={() => void updateKey()}>
              保存 Access Key
            </Button>
            {configured && (
              <Button
                variant="outline"
                disabled={sourceBusy}
                onClick={() => {
                  if (removeConfirm) void updateKey(true);
                  else setRemoveConfirm(true);
                }}
              >
                {removeConfirm ? "确认移除 Access Key" : "移除 Access Key"}
              </Button>
            )}
            {removeConfirm && <p className="text-sm">移除后图片搜索和下载将不可用，已选图片会保留。</p>}
            {sourceError && (
              <p role="alert" className="text-destructive text-sm">
                {sourceError}
              </p>
            )}
            {sourceNotice && (
              <p role="status" className="text-sm">
                {sourceNotice}
              </p>
            )}
            <details className="text-xs">
              <summary>访问额度与来源要求</summary>
              <p className="mt-2">
                开发者演示应用通常每小时 50 次 API 请求；生产额度需申请。相同查询缓存 10
                分钟，下载另需读取作品并上报下载事件。预览直接从 Unsplash CDN 加载，作品附摄影师和 Unsplash 链接。
              </p>
            </details>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => void visit("https://unsplash.com/oauth/applications")}>
              获取 Access Key
              <ExternalLink className="size-4" />
            </Button>
            <Button onClick={() => setSourceOpen(false)}>关闭来源说明</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="text-muted-foreground flex items-center gap-1 text-xs">
        <span>许可筛选范围</span>
        <HelpTooltip label="图片许可筛选范围说明">
          图片适用 Unsplash
          License，允许免费商用，并限制未经修改的图片转售等用途。人物或商标授权需另行核对。尺寸条件仅作用于当前来源页，尺寸未知的图片会被排除。
        </HelpTooltip>
      </div>
    </div>
  );
}
