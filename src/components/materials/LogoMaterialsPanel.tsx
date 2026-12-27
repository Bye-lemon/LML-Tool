import { scheduleDebounced } from "@/lib/pacing";
import { useEffect, useRef, useState } from "react";
import { Copy, Download, ExternalLink, RefreshCw, Search } from "@/components/ui/fluent-icons";
import { StaggerList } from "@/components/layout/motion";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt, SlotArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { useStackedPreviewNavigation } from "@/hooks/useStackedPreviewNavigation";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { openUrl } from "@/lib/tauri-commands";
import { handlePreviewGridKeyDown } from "@/lib/preview-grid-navigation";
import { cancelMaterialTask, type MaterialProgress } from "@/lib/materials";
import {
  copyMaterialLogoPng,
  downloadMaterialLogo,
  logoKey,
  logoPreview,
  LOGO_SOURCES,
  prepareMaterialLogo,
  searchMaterialLogos,
  type MaterialLogo,
  type MaterialLogoPrepared,
  type MaterialLogoSearchResult,
} from "@/lib/material-logos";

const LIMIT = 48;
const panel = "min-w-0 rounded-lg border bg-card/70 p-4";
const themes: Record<string, string> = { any: "通用", light: "浅色版本", dark: "深色版本" };
const backgroundClass: Record<string, string> = {
  light: "bg-white",
  dark: "bg-[#202020]",
  checker:
    "bg-white bg-[conic-gradient(#e5e7eb_25%,transparent_0_50%,#e5e7eb_0_75%,transparent_0)] bg-[size:16px_16px]",
};
export function LogoMaterialsPanel({
  active,
  onBusyChange,
}: {
  active: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [theme, setTheme] = useState("all");
  const [offset, setOffset] = useState(0);
  const [intent, setIntent] = useState({ epoch: 0, refresh: false });
  const [result, setResult] = useState<MaterialLogoSearchResult | null>(null);
  const [progress, setProgress] = useState<Record<string, MaterialProgress>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState<MaterialLogo | null>(null);
  const [prepared, setPrepared] = useState<MaterialLogoPrepared | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState("");
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [previewInput, setPreviewInput] = useState("");
  const [background, setBackground] = useState("checker");
  const [size, setSize] = useState(256);
  const [busy, setBusy] = useState(false);
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus(loading || busy);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const actionLock = useRef(false);
  const mounted = useRef(true);
  const downloadId = useRef<string | null>(null);
  const { resultsRef, detailsRef, revealDetails, returnToResults } = useStackedPreviewNavigation();
  const nextPreviewInput = `${active}:${current ? logoKey(current.asset) : ""}:${previewEpoch}`;
  if (previewInput !== nextPreviewInput) {
    setPreviewInput(nextPreviewInput);
    setPreparing(active && !!current);
    setPrepareError("");
    setPrepared(null);
  }
  const ready =
    current && prepared && logoKey(current.asset) === logoKey(prepared.asset) && !preparing && !loading
      ? prepared
      : null;
  useDesktopTask(
    active && (loading || preparing || busy),
    undefined,
    active && (!!error || !!prepareError || !!actionError),
  );
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (downloadId.current) void cancelMaterialTask(downloadId.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const cancelScheduled = scheduleDebounced(() => {
      setLoading(true);
      setError("");
      setProgress({});
      void searchMaterialLogos(
        { query, source, theme, offset, limit: LIMIT, refresh: intent.refresh },
        controller.signal,
        (event) => {
          if (!controller.signal.aborted) setProgress((previous) => ({ ...previous, [event.key]: event }));
        },
      )
        .then((next) => {
          if (controller.signal.aborted) return;
          setResult(next);
          setCurrent(
            (previous) =>
              next.items.find((i) => previous && logoKey(i.asset) === logoKey(previous.asset)) ?? next.items[0] ?? null,
          );
        })
        .catch((e: unknown) => {
          if (controller.signal.aborted) return;
          setError(String(e));
          setResult(null);
          setCurrent(null);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 250);
    return () => {
      cancelScheduled();
      controller.abort();
    };
  }, [active, query, source, theme, offset, intent]);
  useEffect(() => {
    if (!active || !current) return;
    const controller = new AbortController();
    void prepareMaterialLogo(current.asset, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setPrepared(next);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setPrepareError(String(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreparing(false);
      });
    return () => controller.abort();
  }, [active, current, previewEpoch]);
  function invalidate(refresh = false) {
    setLoading(true);
    setOffset(0);
    setNotice("");
    setActionError("");
    setIntent((previous) => ({ epoch: previous.epoch + 1, refresh }));
  }
  async function action(kind: "copy-svg" | "copy-png" | "svg" | "png") {
    if (!ready || actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setNotice("");
    setActionError("");
    try {
      if (kind === "copy-svg") {
        await navigator.clipboard.writeText(ready.svg);
        if (mounted.current) setNotice("已复制原色 SVG，内容包含来源和库许可声明。");
      } else if (kind === "copy-png") {
        await copyMaterialLogoPng(ready.asset, size);
        if (mounted.current) setNotice("已复制透明 PNG，图片包含来源和库许可声明。");
      } else {
        const id = crypto.randomUUID();
        downloadId.current = id;
        const exported = await downloadMaterialLogo(id, ready.asset, kind, size);
        if (mounted.current) setNotice(exported ? `已保存：${exported.path}` : "已取消保存，当前 Logo 已保留。");
      }
    } catch (e) {
      if (mounted.current) setActionError(String(e));
    } finally {
      downloadId.current = null;
      actionLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function open(value: string) {
    try {
      await openUrl(value);
    } catch (e) {
      if (mounted.current) setActionError(String(e));
    }
  }
  const currentSource = result?.sources.find((s) => s.id === current?.asset.source);
  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          invalidate();
        }}
      >
        <label className="relative min-w-48 flex-1">
          <span className="sr-only">Logo 关键词</span>
          <Search aria-hidden className="text-muted-foreground absolute top-2.5 left-3 size-4" />
          <Input
            className="pl-9"
            value={query}
            maxLength={128}
            placeholder="品牌名称，如 GitHub、OpenAI"
            disabled={busy}
            onChange={(e) => {
              setQuery(e.target.value);
              invalidate();
            }}
          />
        </label>
        <Button type="submit" disabled={busy}>
          搜索 Logo
        </Button>
        <Button type="button" variant="outline" disabled={busy || loading} onClick={() => invalidate(true)}>
          <RefreshCw className="size-4" />
          更新来源
        </Button>
      </form>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-72">
          <span className="text-sm leading-5">Logo 来源</span>
          <NativeSelect
            className="h-9 w-full"
            aria-label="Logo 来源"
            value={source}
            disabled={busy}
            onChange={(e) => {
              setSource(e.target.value);
              invalidate();
            }}
          >
            <NativeSelectOption value="all">全部来源</NativeSelectOption>
            {LOGO_SOURCES.map((s) => (
              <NativeSelectOption key={s.id} value={s.id}>
                {s.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <label className="flex w-full min-w-0 flex-col gap-1 @[32rem]/page:w-48">
          <span className="text-sm leading-5">文件版本</span>
          <NativeSelect
            className="h-9 w-full"
            aria-label="文件版本"
            value={theme}
            disabled={busy}
            onChange={(e) => {
              setTheme(e.target.value);
              invalidate();
            }}
          >
            <NativeSelectOption value="all">全部版本</NativeSelectOption>
            <NativeSelectOption value="light">浅色与通用</NativeSelectOption>
            <NativeSelectOption value="dark">深色与通用</NativeSelectOption>
          </NativeSelect>
        </label>
      </div>
      <p className="bg-card/50 rounded-md border px-3 py-2 text-xs">
        商标和版权属于各品牌：库的代码许可不授予品牌使用权，使用前核对品牌规范，不得暗示官方认可。
      </p>
      <div className="grid gap-2 sm:grid-cols-3" aria-label="Logo 来源状态">
        {LOGO_SOURCES.filter((s) => source === "all" || source === s.id).map((s) => {
          const info = result?.sources.find((i) => i.id === s.id);
          const state = progress[s.id];
          return (
            <div key={s.id} className="bg-card/50 min-w-0 rounded-md border px-3 py-2 text-xs">
              <div className="flex flex-wrap justify-between gap-1">
                <span>{s.name}</span>
                <span className="text-muted-foreground">
                  {state?.status === "downloading"
                    ? "正在读取…"
                    : info?.count
                      ? `${info.count.toLocaleString()} 个版本`
                      : loading
                        ? "等待读取…"
                        : "尚未可用"}
                </span>
              </div>
              <p className="text-muted-foreground mt-1 min-h-4">{info ? `库代码许可 ${info.license}` : ""}</p>
              {!!info?.excludedCount && <p className="mt-1">已跳过 {info.excludedCount} 个重复或无效地址。</p>}
              {(state?.error || info?.error) && (
                <p className="text-destructive mt-1 break-all">{state?.error || info?.error}</p>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <div className="grid items-start gap-4 @[56rem]/page:grid-cols-[minmax(0,1fr)_20rem]">
        <section
          data-preview-grid
          ref={resultsRef}
          tabIndex={-1}
          className={`${panel} focus-windows`}
          aria-label="Logo 搜索结果"
          aria-busy={loading}
        >
          <p className="mb-3 text-sm" role="status">
            {loading ? "正在搜索 Logo…" : result ? `${result.total.toLocaleString()} 个结果` : "尚无结果"}
          </p>
          {!loading &&
            !result?.items.length &&
            (result?.sources.every((s) => !s.count) ? (
              <p className="text-muted-foreground py-12 text-center text-sm">来源尚未可用，请检查来源状态后重试。</p>
            ) : (
              <EmptyState
                className="py-6"
                illustration={<SearchArt className="w-[160px]" />}
                title={STATE_COPY["no-results"].title}
                description="换个品牌名称，或还原来源与版本筛选。"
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
                      setSource("all");
                      setTheme("all");
                      invalidate();
                    }}
                  >
                    {STATE_COPY["no-results"].action}
                  </Button>
                }
              />
            ))}
          <StaggerList className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2">
            {result?.items.map((i) => {
              const key = logoKey(i.asset);
              const selected = !!current && logoKey(current.asset) === key;
              return (
                <button
                  data-preview-trigger
                  onKeyDown={handlePreviewGridKeyDown}
                  type="button"
                  key={key}
                  className={`interactive-card focus-windows flex min-w-0 flex-col rounded-md border text-left ${selected ? "border-primary" : ""}`}
                  disabled={loading || busy}
                  aria-label={`预览 ${i.name} · ${i.asset.source} · ${i.variant} · ${themes[i.theme]}`}
                  aria-pressed={selected}
                  onClick={(event) => {
                    setCurrent(i);
                    setNotice("");
                    setActionError("");
                    revealDetails(event.currentTarget);
                  }}
                >
                  <div
                    className={`flex h-24 w-full items-center justify-center rounded-t-md p-4 ${backgroundClass[i.theme === "dark" ? "dark" : "light"]}`}
                  >
                    {broken[key] ? (
                      <span className="text-muted-foreground text-xs">点击加载预览</span>
                    ) : (
                      <img
                        role="presentation"
                        src={i.previewUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="max-h-16 max-w-full object-contain"
                        onError={() => setBroken((previous) => ({ ...previous, [key]: true }))}
                      />
                    )}
                  </div>
                  <div className="w-full min-w-0 space-y-1 px-2 py-2">
                    <p className="text-sm font-medium break-all">{i.name}</p>
                    <p className="text-muted-foreground text-xs break-all">
                      {i.variant} · {themes[i.theme]}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {LOGO_SOURCES.find((s) => s.id === i.asset.source)?.name}
                    </p>
                  </div>
                </button>
              );
            })}
          </StaggerList>
          {!!result?.total && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <span className="text-muted-foreground text-xs">
                {offset + 1}–{Math.min(offset + LIMIT, result.total)} / {result.total.toLocaleString()}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loading || busy || offset === 0}
                  ref={previousRef}
                  onClick={(e) =>
                    navigate("previous", e.currentTarget, () => {
                      setLoading(true);
                      setOffset(Math.max(0, offset - LIMIT));
                      setIntent((p) => ({ epoch: p.epoch + 1, refresh: false }));
                    })
                  }
                >
                  上一页
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={loading || busy || offset + LIMIT >= result.total}
                  ref={nextRef}
                  onClick={(e) =>
                    navigate("next", e.currentTarget, () => {
                      setLoading(true);
                      setOffset(offset + LIMIT);
                      setIntent((p) => ({ epoch: p.epoch + 1, refresh: false }));
                    })
                  }
                >
                  下一页
                </Button>
              </div>
            </div>
          )}
        </section>
        <aside ref={detailsRef} tabIndex={-1} className={`${panel} focus-windows space-y-4`} aria-label="Logo 详情">
          {current ? (
            <>
              <Button className="@[56rem]/page:hidden" variant="outline" size="sm" onClick={returnToResults}>
                返回 Logo 结果
              </Button>
              <div>
                <h2 className="text-sm font-semibold break-all">{current.name}</h2>
                <p className="text-muted-foreground mt-1 text-xs break-all">
                  {currentSource?.name} · {current.variant} · {themes[current.theme]}
                </p>
              </div>
              <div
                className={`flex min-h-48 items-center justify-center rounded-md border p-6 ${backgroundClass[background]}`}
                aria-busy={preparing}
              >
                {ready ? (
                  <img
                    alt={`${current.name} Logo 预览`}
                    src={logoPreview(ready.svg)}
                    className="max-h-36 max-w-full object-contain"
                  />
                ) : (
                  <span className="bg-background/90 text-foreground rounded px-2 py-1 text-xs">
                    {preparing ? "正在加载原始 Logo…" : prepareError ? "预览加载失败" : "等待预览"}
                  </span>
                )}
              </div>
              {prepareError && (
                <div className="space-y-2">
                  <p role="alert" className="text-destructive text-sm break-all">
                    {prepareError}
                  </p>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => setPreviewEpoch((p) => p + 1)}>
                    重试预览
                  </Button>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm leading-5">预览背景</span>
                  <NativeSelect
                    className="h-9 w-full"
                    aria-label="预览背景"
                    value={background}
                    onChange={(e) => setBackground(e.target.value)}
                  >
                    <NativeSelectOption value="checker">透明棋盘</NativeSelectOption>
                    <NativeSelectOption value="light">浅色</NativeSelectOption>
                    <NativeSelectOption value="dark">深色</NativeSelectOption>
                  </NativeSelect>
                </label>
                <label className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm leading-5">PNG 长边</span>
                  <NativeSelect
                    className="h-9 w-full"
                    aria-label="PNG 长边"
                    value={size}
                    disabled={busy}
                    onChange={(e) => setSize(Number(e.target.value))}
                  >
                    {[128, 256, 512, 1024, 2048].map((s) => (
                      <NativeSelectOption key={s} value={s}>
                        {s} px
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
              </div>
              <p className="text-muted-foreground text-xs">
                预览背景不写入文件。PNG 保持比例和透明背景，SVG 保留矢量。
              </p>
              {ready && (
                <p className="text-muted-foreground text-xs">
                  原始画布 {Math.round(ready.width ?? 0)} × {Math.round(ready.height ?? 0)}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button disabled={!ready || busy} onClick={() => void action("svg")}>
                  <Download className="size-4" />
                  下载 SVG
                </Button>
                <Button disabled={!ready || busy} onClick={() => void action("png")}>
                  <Download className="size-4" />
                  下载 PNG
                </Button>
                <Button variant="outline" disabled={!ready || busy} onClick={() => void action("copy-svg")}>
                  <Copy className="size-4" />
                  复制 SVG
                </Button>
                <Button variant="outline" disabled={!ready || busy} onClick={() => void action("copy-png")}>
                  <Copy className="size-4" />
                  复制 PNG
                </Button>
              </div>
              {busy && (
                <p role="status" className="text-sm">
                  正在处理当前 Logo…
                </p>
              )}
              {notice && (
                <p role="status" className="text-sm break-all">
                  {notice}
                </p>
              )}
              {actionError && (
                <p role="alert" className="text-destructive text-sm break-all">
                  {actionError}
                </p>
              )}
              <div className="space-y-2 border-t pt-3">
                <p className="text-sm">库代码许可：{currentSource?.license}</p>
                <div className="flex flex-wrap gap-x-3 gap-y-2">
                  {[
                    ["原始 SVG", current.previewUrl],
                    ["库许可", currentSource?.licenseUrl],
                    ["品牌官网", current.brandUrl],
                    ["品牌规范", current.guidelinesUrl],
                  ].map(([label, value]) =>
                    value ? (
                      <Button
                        key={label}
                        variant="link"
                        size="sm"
                        className="h-auto p-0"
                        onClick={() => void open(value)}
                      >
                        <ExternalLink className="size-3.5" />
                        {label}
                      </Button>
                    ) : null,
                  )}
                </div>
                <p className="text-muted-foreground text-xs">
                  来源和完整库许可会嵌入下载与复制内容。已有同名文件不会覆盖。
                </p>
              </div>
            </>
          ) : (
            <EmptyState
              className="py-6"
              illustration={<SlotArt className="w-[132px]" />}
              title={STATE_COPY.unconfigured.title}
              description="在左侧品牌库里选一个 Logo 后显示详情。"
              quote={STATE_COPY.unconfigured.quote}
              quoteBy={STATE_COPY.unconfigured.quoteBy}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
