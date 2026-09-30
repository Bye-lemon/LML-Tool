import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, History, Image as ImageIcon, Layers, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { downsampleForPreview } from "@/lib/visual/preview";
import { captureNlpSelection } from "@/lib/nlp-resources";
import {
  getVisualRevision,
  getVisualWorkbench,
  listVisualAssets,
  materializeVisualResource,
  queueVisualTransfer,
  subscribeVisualWorkspace,
  type VisualAsset,
  type VisualResource,
} from "@/lib/visual/workspace";
import {
  compatibleVisualDestinations,
  isVisualShareShortcut,
  visualToolAtPath,
  visualToolLabel,
  type VisualDestination,
} from "@/lib/visual/workbenches";

const KIND_LABELS = { image: "图像", "binary-mask": "二值掩码", "alpha-mask": "透明度蒙版" };
const subscribeWhenClosed = () => () => {};
const closedSnapshot = () => 0;
const NlpResourceSharePanel = lazy(() =>
  import("@/components/nlp/NlpResourceSharePanel").then((module) => ({ default: module.NlpResourceSharePanel })),
);
function Thumbnail({ image, url }: { image?: ImageData | null; url?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!image || !canvas.current) return;
    const context = canvas.current.getContext("2d");
    if (!context) return;
    const thumbnail = downsampleForPreview(image, 160).image;
    canvas.current.width = thumbnail.width;
    canvas.current.height = thumbnail.height;
    context.putImageData(thumbnail, 0, 0);
  }, [image]);
  return image ? (
    <canvas ref={canvas} className="h-16 w-full object-contain" aria-hidden="true" />
  ) : url ? (
    <img src={url} alt="" className="h-16 w-full object-contain" />
  ) : (
    <ImageIcon className="text-muted-foreground mx-auto h-16 w-6" />
  );
}

export function VisualResourceDialog({ enabledToolIds }: { enabledToolIds?: Set<string> }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toolId = visualToolAtPath(pathname);
  const isNlp = pathname === "/nlp" || pathname.startsWith("/nlp/");
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"current" | "history">("current");
  const [selectedId, setSelectedId] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const cancelPreparation = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setBusy(false);
  }, []);
  const previousFocus = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  useSyncExternalStore(
    open ? subscribeVisualWorkspace : subscribeWhenClosed,
    open ? getVisualRevision : closedSnapshot,
    closedSnapshot,
  );
  const workbench = open && toolId ? getVisualWorkbench(toolId) : undefined;
  const current =
    workbench?.resources.filter((resource) => resource.image || resource.preview || resource.prepare) ?? [];
  const history = open && tab === "history" ? listVisualAssets() : [];
  const items: (VisualResource | VisualAsset)[] = tab === "current" ? current : history;
  const selected =
    items.find((item) => item.id === selectedId) ?? items.find((item) => item.id === "result") ?? items[0];
  const targets = selected
    ? compatibleVisualDestinations(selected.kind, enabledToolIds).filter((target) =>
        `${target.label} ${target.slotLabel} ${target.toolId}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
      )
    : [];
  useEffect(() => {
    const openNlpShare = () => {
      if (!isNlp) return;
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setTab("current");
      setSelectedId("");
      setSearch("");
      setError(null);
      setOpen(true);
    };
    document.addEventListener("lml-open-nlp-share", openNlpShare);
    return () => document.removeEventListener("lml-open-nlp-share", openNlpShare);
  }, [isNlp]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((!toolId && !isNlp) || !isVisualShareShortcut(event)) return;
      if (!open && document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        if (isNlp) captureNlpSelection();
        previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setTab("current");
        setSelectedId("");
        setSearch("");
        setError(null);
      } else cancelPreparation();
      setOpen((value) => !value);
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [toolId, isNlp, open, cancelPreparation]);
  const [previousPath, setPreviousPath] = useState(pathname);
  if (previousPath !== pathname) {
    setPreviousPath(pathname);
    setOpen(false);
    setBusy(false);
  }
  useEffect(() => {
    abort.current?.abort();
    abort.current = null;
  }, [pathname]);
  useEffect(() => () => abort.current?.abort(), []);
  const share = async (target: VisualDestination) => {
    if (!selected || !toolId || busy) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    try {
      const asset =
        tab === "history"
          ? (selected as VisualAsset)
          : await materializeVisualResource(toolId, selected.id, controller.signal);
      controller.signal.throwIfAborted();
      queueVisualTransfer(asset, target.toolId, target.slot);
      setOpen(false);
      navigate(target.path);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancelPreparation();
        setOpen(next);
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          if (!isNlp && searchInput.current) {
            event.preventDefault();
            searchInput.current.focus();
          }
        }}
        size="large"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (previousFocus.current?.isConnected) previousFocus.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5" />
            {isNlp ? "共享文本资源" : "共享视觉资源"}
          </DialogTitle>
          <DialogDescription>
            {isNlp ? "NLP 工作台" : toolId ? visualToolLabel(toolId) : "视觉工作台"} · 选择资源与目标输入，继续分析。
            <kbd className="ml-2 font-mono text-xs">Ctrl + Shift + Space</kbd>
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="@container/resources">
          {isNlp ? (
            <div className="min-w-0">
              <Suspense fallback={<p className="text-muted-foreground py-8 text-sm">正在读取当前页面资源…</p>}>
                <NlpResourceSharePanel onShared={() => setOpen(false)} />
              </Suspense>
            </div>
          ) : (
            <>
              <div className="grid min-h-0 grid-cols-1 @min-[42rem]/resources:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                <div className="min-w-0 @min-[42rem]/resources:max-h-[52dvh] @min-[42rem]/resources:overflow-y-auto @min-[42rem]/resources:border-r @min-[42rem]/resources:pr-4">
                  <div className="mb-3 flex gap-1" aria-label="资源来源">
                    <Button
                      size="sm"
                      variant={tab === "current" ? "secondary" : "ghost"}
                      onClick={() => {
                        setTab("current");
                        setSelectedId("");
                      }}
                    >
                      当前页面
                    </Button>
                    <Button
                      size="sm"
                      variant={tab === "history" ? "secondary" : "ghost"}
                      onClick={() => {
                        setTab("history");
                        setSelectedId("");
                      }}
                    >
                      <History className="mr-1 h-3.5 w-3.5" />
                      最近共享
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2" role="group" aria-label="可共享资源">
                    {items.map((item) => (
                      <Button
                        variant="ghost"
                        size="bare"
                        type="button"
                        key={item.id}
                        disabled={busy}
                        aria-pressed={selected?.id === item.id}
                        onClick={() => {
                          setSelectedId(item.id);
                          setError(null);
                        }}
                        className={cn(
                          "focus-windows min-w-0 rounded-lg border p-2 text-left transition-colors",
                          selected?.id === item.id ? "border-foreground bg-muted" : "hover:bg-muted/50",
                        )}
                      >
                        <Thumbnail
                          image={"preview" in item ? (item.preview ?? item.image) : item.image}
                          url={"thumbnailUrl" in item ? item.thumbnailUrl : undefined}
                        />
                        <span className="mt-2 block truncate text-xs font-medium" title={item.label}>
                          {item.label}
                        </span>
                        <span className="text-muted-foreground block text-[11px]">
                          {KIND_LABELS[item.kind]}
                          {item.image ? ` · ${item.image.width}×${item.image.height}` : " · 原尺寸结果"}
                        </span>
                        {"createdAt" in item && (
                          <span className="text-muted-foreground block truncate text-[11px]">
                            {visualToolLabel(item.sourceTool)} ·{" "}
                            {new Date(item.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </span>
                        )}
                      </Button>
                    ))}
                  </div>
                  {!items.length && (
                    <p className="text-muted-foreground px-2 py-10 text-center text-sm">
                      {tab === "current"
                        ? "当前页面没有图像。先导入图片或切换到最近共享。"
                        : "共享过的图像会保留在这里。"}
                    </p>
                  )}
                </div>
                <Command shouldFilter={false} className="rounded-none bg-transparent">
                  <CommandInput
                    ref={searchInput}
                    value={search}
                    onValueChange={setSearch}
                    placeholder="搜索目标工作台…"
                    aria-label="搜索目标工作台"
                    disabled={busy}
                  />
                  <CommandList className="max-h-none px-2 pb-3 @min-[42rem]/resources:max-h-[44dvh]">
                    <CommandEmpty>{selected ? "没有兼容的工作台" : "选择左侧资源后显示兼容工作台"}</CommandEmpty>
                    {targets.map((target) => (
                      <CommandItem
                        key={`${target.toolId}:${target.slot}`}
                        value={`${target.toolId}:${target.slot}`}
                        disabled={busy}
                        onSelect={() => void share(target)}
                        className="my-1 justify-between px-3 py-2.5"
                      >
                        <span>
                          <span className="block text-sm">{target.label}</span>
                          <span className="text-muted-foreground text-xs">{target.slotLabel}</span>
                        </span>
                        <ArrowRight className="text-muted-foreground h-4 w-4" />
                      </CommandItem>
                    ))}
                  </CommandList>
                </Command>
              </div>
            </>
          )}
        </DialogBody>
        {!isNlp && (
          <DialogFooter
            className="text-muted-foreground items-center justify-between text-xs sm:justify-between"
            aria-live="polite"
          >
            {error ? (
              <span role="alert" className="text-destructive">
                {error}
              </span>
            ) : busy ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在准备原尺寸资源…
              </span>
            ) : (
              <span>↑ ↓ 选择工作台 · Enter 共享 · Esc 返回画布</span>
            )}
            {busy && (
              <Button size="sm" variant="ghost" onClick={cancelPreparation}>
                取消
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
