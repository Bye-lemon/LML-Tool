/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The loaded PDF canvas region needs keyboard scrolling. */
import { FileDropzone } from "@/components/ui/file-dropzone";
/// <reference types="vite/client" />
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { readPdfPathBytes, pickPdfFile, consumeStartupPdf, revealPdfInExplorer } from "@/lib/pdf-api";
import {
  loadPdfJs,
  MAX_PDF_INDEXED_ANNOTATIONS,
  MAX_PDF_INDEXED_PAGES,
  MAX_PDF_ANNOTATION_TEXT_CHARS,
  validatePdfInputSize,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from "@/lib/pdfjs";
import { FileText, ZoomIn, ZoomOut } from "@/components/ui/fluent-icons";
import { Spinner } from "@/components/ui/spinner";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { ObjectMenu } from "@/components/ui/object-menu";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { isTauriRuntime } from "@/lib/tools";

import { cn } from "@/lib/utils";
import { STATE_COPY } from "@/lib/state-copy";
import { PdfAnnotationList } from "@/components/pdf/PdfAnnotationList";
import { useWindowDocument } from "@/lib/window-document";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

export interface AnnotationItem {
  pageNum: number;
  subtype: string;
  contents: string;
  rect?: number[];
  id?: string;
  annotation: Record<string, unknown>;
}

interface ViewportState {
  width: number;
  height: number;
  scale: number;
  convertToViewportRectangle: (rect: number[]) => number[];
}

function getAnnotationProperties(annotation: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (!annotation || typeof annotation !== "object") return o;
  const skip = new Set(["pageProxy", "parent", "ref"]);
  for (const key of Object.keys(annotation)) {
    if (skip.has(key)) continue;
    const v = annotation[key];
    if (typeof v === "function") continue;
    try {
      if (
        v !== null &&
        typeof v === "object" &&
        (Array.isArray(v) || (v.constructor && v.constructor.name === "Object"))
      ) {
        o[key] = JSON.parse(JSON.stringify(v));
      } else if (v !== null && typeof v === "object") {
        o[key] = String(v);
      } else {
        o[key] = v;
      }
    } catch {
      o[key] = String(v);
    }
  }
  return o;
}

function resolvePath(pathOrRef: string | { path?: string } | null | undefined): string {
  if (typeof pathOrRef === "string") return pathOrRef;
  if (pathOrRef && typeof pathOrRef === "object" && pathOrRef.path != null) return String(pathOrRef.path);
  return String(pathOrRef ?? "");
}

export default function PdfViewerPage() {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const { showAlert } = useModals();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loadRevision = useRef(0);
  const loadingTask = useRef<PDFDocumentLoadingTask | null>(null);
  const pendingTask = useRef<PDFDocumentLoadingTask | null>(null);
  const retiredTasks = useRef<PDFDocumentLoadingTask[]>([]);
  const destroyedTasks = useRef(new WeakMap<object, Promise<void>>());

  const destroyLoadingTask = useCallback((task: PDFDocumentLoadingTask | null) => {
    if (!task) return Promise.resolve();
    const existingCleanup = destroyedTasks.current.get(task);
    if (existingCleanup) return existingCleanup;
    const cleanup = task.destroy().catch(() => {});
    destroyedTasks.current.set(task, cleanup);
    return cleanup;
  }, []);

  useEffect(
    () => () => {
      loadRevision.current++;
      void destroyLoadingTask(pendingTask.current);
      void destroyLoadingTask(loadingTask.current);
      for (const task of retiredTasks.current) void destroyLoadingTask(task);
      pendingTask.current = null;
      loadingTask.current = null;
      retiredTasks.current = [];
    },
    [destroyLoadingTask],
  );

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [allAnnotations, setAllAnnotations] = useState<AnnotationItem[]>([]);
  const [currentAnnotationIndex, setCurrentAnnotationIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [indexedPages, setIndexedPages] = useState(0);
  const [indexError, setIndexError] = useState("");
  const [dropzoneActive, setDropzoneActive] = useState(false);
  const [viewport, setViewport] = useState<ViewportState | null>(null);
  const [sourcePath, setSourcePath] = useState<string | null>(null);
  const [documentName, setDocumentName] = useState("");
  useWindowDocument(documentName);

  const [pageInput, setPageInput] = useState("");
  const [pageInputError, setPageInputError] = useState("");
  const [pageInputPage, setPageInputPage] = useState(1);

  if (pageInputPage !== currentPage) {
    setPageInputPage(currentPage);
    setPageInput("");
    setPageInputError("");
  }

  // A new document is adopted before the old worker is retired, so the replacement is only
  // destroyed after React has committed the new document and cancelled its render task.
  useEffect(() => {
    const retired = retiredTasks.current;
    if (!retired.length) return;
    retiredTasks.current = [];
    for (const task of retired) void destroyLoadingTask(task);
  }, [pdfDoc, destroyLoadingTask]);

  const selectedAnnotation = currentAnnotationIndex >= 0 ? allAnnotations[currentAnnotationIndex] : null;

  const loadPdfFromBytes = useCallback(
    async (bytes: Uint8Array | ArrayBuffer, revision = ++loadRevision.current) => {
      if (revision !== loadRevision.current) return false;
      try {
        validatePdfInputSize(bytes.byteLength);
      } catch (error) {
        if (revision === loadRevision.current) await showAlert("PDF 文件过大", String(error));
        return false;
      }
      setLoading(true);
      let candidateTask: PDFDocumentLoadingTask | undefined;
      let adopted = false;
      try {
        const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const pdfjsLib = await loadPdfJs();
        if (revision !== loadRevision.current) return false;
        const task = pdfjsLib.getDocument({ data });
        candidateTask = task;
        pendingTask.current = task;
        const doc = await task.promise;
        if (revision !== loadRevision.current) return false;
        adopted = true;
        const previousTask = loadingTask.current;
        loadingTask.current = task;
        pendingTask.current = null;
        if (previousTask) retiredTasks.current.push(previousTask);
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
        setAllAnnotations([]);
        setIndexedPages(0);
        setIndexError("");
        setCurrentPage(1);
        setCurrentAnnotationIndex(-1);
        setViewport(null);
        setPageInput("");
        setPageInputError("");
        return true;
      } catch (e) {
        if (revision === loadRevision.current) await showAlert("加载失败", `加载失败：${String(e)}`);
        return false;
      } finally {
        if (!adopted && candidateTask) {
          await destroyLoadingTask(candidateTask);
          if (pendingTask.current === candidateTask) pendingTask.current = null;
        }
        if (revision === loadRevision.current) setLoading(false);
      }
    },
    [destroyLoadingTask, showAlert],
  );

  const loadPdfFromPath = useCallback(
    async (pathOrRef: string | { path?: string } | null | undefined) => {
      const path = resolvePath(pathOrRef);
      if (!path.trim()) {
        await showAlert("路径无效", "未获得有效的文件路径。");
        return;
      }
      const revision = ++loadRevision.current;
      setLoading(true);
      try {
        const bytes = await readPdfPathBytes(path);
        if (revision !== loadRevision.current) return;
        if (await loadPdfFromBytes(bytes, revision)) {
          if (revision !== loadRevision.current) return;
          setSourcePath(path);
          setDocumentName(path.split(/[\\/]/).pop() ?? "PDF");
        }
      } catch (error) {
        if (revision === loadRevision.current) throw error;
      } finally {
        if (revision === loadRevision.current) setLoading(false);
      }
    },
    [loadPdfFromBytes, showAlert],
  );

  const openPdfFile = useCallback(async () => {
    try {
      if (!isTauriRuntime()) {
        await showAlert(
          "无法打开系统文件对话框",
          "当前不在桌面端运行环境（Tauri）。请使用拖拽加载，或用 `npm run tauri dev` 启动桌面端。",
        );
        return;
      }
      // The custom native picker establishes the backend's PDF path grant.
      const file = await pickPdfFile();
      if (file) await loadPdfFromPath(file);
    } catch (e) {
      await showAlert("选择文件失败", `选择文件失败：${String(e)}`);
    }
  }, [loadPdfFromPath, showAlert]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const consume = async () => {
      try {
        const path = await consumeStartupPdf();
        if (path && !disposed) await loadPdfFromPath(path);
      } catch (error) {
        if (!disposed) await showAlert("打开 PDF 失败", String(error));
      }
    };
    window.addEventListener("lml-open-pdf-pending", consume);
    // Let Strict Mode's setup/cleanup settle before taking the native one-shot payload.
    const initial = setTimeout(() => void consume(), 0);
    return () => {
      disposed = true;
      clearTimeout(initial);
      window.removeEventListener("lml-open-pdf-pending", consume);
    };
  }, [loadPdfFromPath, showAlert]);

  const closePdfFile = useCallback(() => {
    setDocumentName("");
    loadRevision.current++;
    void destroyLoadingTask(pendingTask.current);
    void destroyLoadingTask(loadingTask.current);
    for (const task of retiredTasks.current) void destroyLoadingTask(task);
    pendingTask.current = null;
    loadingTask.current = null;
    retiredTasks.current = [];
    setLoading(false);
    setSourcePath(null);
    setPdfDoc(null);
    setTotalPages(0);
    setCurrentPage(1);
    setAllAnnotations([]);
    setIndexedPages(0);
    setIndexError("");
    setCurrentAnnotationIndex(-1);
    setViewport(null);
    setPageInput("");
    setPageInputError("");
  }, [destroyLoadingTask]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;

    let cancelled = false;
    let rendering: RenderTask | undefined;

    (async () => {
      try {
        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) return;

        const vp = page.getViewport({ scale });
        const canvas = canvasRef.current!;
        canvas.width = vp.width;
        canvas.height = vp.height;
        const ctx = canvas.getContext("2d");
        if (!ctx || cancelled) return;

        rendering = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await rendering.promise;
        if (!cancelled) {
          setViewport({
            width: vp.width,
            height: vp.height,
            scale: vp.scale,
            convertToViewportRectangle: ([x1, y1, x2, y2]) => {
              const corners = [
                vp.convertToViewportPoint(x1, y1),
                vp.convertToViewportPoint(x1, y2),
                vp.convertToViewportPoint(x2, y1),
                vp.convertToViewportPoint(x2, y2),
              ];
              const xs = corners.map(([x]) => x);
              const ys = corners.map(([, y]) => y);
              return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            },
          });
        }
      } catch (error) {
        if (!cancelled) await showAlert("渲染失败", String(error));
      }
    })();

    return () => {
      cancelled = true;
      rendering?.cancel();
    };
  }, [pdfDoc, currentPage, scale, showAlert]);

  useEffect(() => {
    if (!pdfDoc) return;
    let cancelled = false;
    let completed = 0;
    const index = async () => {
      try {
        if (pdfDoc.numPages > MAX_PDF_INDEXED_PAGES) {
          setIndexError(`PDF 超过 ${MAX_PDF_INDEXED_PAGES} 页，已停止注释索引；仍可逐页查看文档。`);
          return;
        }
        let indexedAnnotationCount = 0;
        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(pageNum);
          if (cancelled) return;
          const annotations = await page.getAnnotations();
          if (cancelled) return;
          if (indexedAnnotationCount + annotations.length > MAX_PDF_INDEXED_ANNOTATIONS) {
            setIndexError(`注释数量超过 ${MAX_PDF_INDEXED_ANNOTATIONS} 条，已停止索引；已保留此前索引结果。`);
            return;
          }
          const hasOversizedContents = annotations.some((annotation) => {
            const contents = (annotation.contentsObj?.str ||
              annotation.contents ||
              annotation.titleObj?.str ||
              annotation.title ||
              "") as string;
            return contents.length > MAX_PDF_ANNOTATION_TEXT_CHARS;
          });
          if (hasOversizedContents) {
            setIndexError(`单条注释文本超过 ${MAX_PDF_ANNOTATION_TEXT_CHARS} 字符，已停止索引；已保留此前索引结果。`);
            return;
          }
          const batch: AnnotationItem[] = annotations.map((annotation) => ({
            pageNum,
            subtype: annotation.subtype || "",
            contents: (annotation.contentsObj?.str ||
              annotation.contents ||
              annotation.titleObj?.str ||
              annotation.title ||
              "") as string,
            rect: annotation.rect,
            id: annotation.id,
            annotation: annotation as unknown as Record<string, unknown>,
          }));
          if (batch.length) setAllAnnotations((previous) => [...previous, ...batch]);
          indexedAnnotationCount += batch.length;
          completed = pageNum;
          setIndexedPages(pageNum);
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      } catch (error) {
        if (!cancelled)
          setIndexError("注释索引失败（已扫描 " + completed + "/" + pdfDoc.numPages + " 页）：" + String(error));
      }
    };
    void index();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  const highlights = useMemo(() => {
    if (!viewport) return [];
    return allAnnotations
      .filter((a) => a.pageNum === currentPage && a.rect && a.rect.length >= 4)
      .map((ann) => {
        const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(ann.rect!);
        const x = Math.min(x1, x2);
        const w = Math.abs(x2 - x1);
        const y = Math.min(y1, y2);
        const h = Math.abs(y2 - y1);
        return {
          ann,
          style: {
            left: x,
            top: y,
            width: w,
            height: h,
          },
          isCurrent: allAnnotations[currentAnnotationIndex] === ann,
        };
      });
  }, [allAnnotations, currentAnnotationIndex, currentPage, viewport]);

  const annotationProps = useMemo(
    () => (selectedAnnotation ? getAnnotationProperties(selectedAnnotation.annotation) : null),
    [selectedAnnotation],
  );

  const handleFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    try {
      validatePdfInputSize(f.size);
      const revision = ++loadRevision.current;
      const buf = await f.arrayBuffer();
      if (await loadPdfFromBytes(new Uint8Array(buf), revision)) {
        if (revision === loadRevision.current) {
          setDocumentName(f.name);
          setSourcePath(null);
        }
      }
    } catch (err) {
      await showAlert("拖拽加载失败", String(err));
    }
  };

  const selectAnnotation = (index: number) => {
    setCurrentAnnotationIndex(index);
    setCurrentPage(allAnnotations[index].pageNum);
  };

  const jumpToPage = () => {
    const value = pageInput.trim();
    const page = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    if (!Number.isSafeInteger(page) || page < 1 || page > totalPages) {
      setPageInputError(`请输入 1–${totalPages} 之间的页码。`);
      return;
    }
    setPageInputError("");
    setPageInput("");
    setCurrentPage(page);
  };

  const handleViewerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        "input, textarea, select, [contenteditable='true'], [contenteditable=''], .cm-editor, .monaco-editor",
      )
    )
      return;
    if (event.key === "PageDown") {
      if (currentPage >= totalPages) return;
      event.preventDefault();
      setCurrentPage((page) => Math.min(totalPages, page + 1));
    } else if (event.key === "PageUp") {
      if (currentPage <= 1) return;
      event.preventDefault();
      setCurrentPage((page) => Math.max(1, page - 1));
    }
  };

  return (
    <PageShell className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead title="PDF 注释查看器" />

      {!pdfDoc && (
        <FileDropzone
          label={loading ? "加载 PDF…" : "选择 PDF"}
          accept=".pdf,application/pdf"
          disabled={loading}
          active={dropzoneActive}
          onDragState={setDropzoneActive}
          icon={loading ? <Spinner size="md" label="加载 PDF…" /> : <FileText className="size-7" />}
          onNativePick={isTauriRuntime() ? () => void openPdfFile() : undefined}
          onFiles={(files) => void handleFiles(files)}
        />
      )}

      {pdfDoc && (
        <Card className="animate-fade-in-up flex min-h-[min(400px,55dvh)] flex-1 flex-col overflow-hidden motion-reduce:animate-none">
          <CardContent className="flex min-h-0 flex-1 flex-col gap-4 p-4">
            <div className="bg-muted/30 flex flex-wrap items-center gap-2 rounded-xl border p-2">
              <ObjectMenu
                label={`${documentName || "PDF"} 文件操作`}
                actions={[
                  { label: "打开 PDF", disabled: loading, onSelect: () => void openPdfFile() },
                  {
                    label: "在文件夹中显示",
                    disabled: !sourcePath,
                    onSelect: () => {
                      if (sourcePath)
                        void revealPdfInExplorer(sourcePath).catch((error) => showAlert("无法定位文件", String(error)));
                    },
                  },
                  { label: "关闭文件", onSelect: closePdfFile },
                ]}
              >
                {documentName || "PDF"}
              </ObjectMenu>
              {loading && (
                <span role="status" className="text-muted-foreground text-xs">
                  正在加载 PDF…
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                data-workbench-command="open"
                aria-keyshortcuts="Control+O"
                tooltip="打开 PDF（Ctrl+O）"
                onClick={() => void openPdfFile()}
              >
                打开 PDF
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={closePdfFile}>
                关闭文件
              </Button>
              {sourcePath && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void revealPdfInExplorer(sourcePath).catch((error) => showAlert("无法定位文件", String(error)));
                  }}
                >
                  在文件夹中显示
                </Button>
              )}
              <Separator orientation="vertical" className="mx-1 hidden h-6 sm:block" />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={currentPage <= 1}
                ref={previousRef}
                onClick={(e) => navigate("previous", e.currentTarget, () => setCurrentPage((p) => Math.max(1, p - 1)))}
              >
                上一页
              </Button>
              <form
                className="flex items-center gap-1"
                aria-label="页码跳转"
                onSubmit={(event) => {
                  event.preventDefault();
                  jumpToPage();
                }}
              >
                <Input
                  value={pageInput}
                  onChange={(event) => {
                    setPageInput(event.target.value);
                    if (pageInputError) setPageInputError("");
                  }}
                  inputMode="numeric"
                  aria-label="页码"
                  aria-invalid={pageInputError ? true : undefined}
                  aria-describedby={pageInputError ? "pdf-page-input-error" : undefined}
                  placeholder={`1–${totalPages}`}
                  className="h-8 w-20 text-xs tabular-nums"
                />
                <Button type="submit" variant="ghost" size="sm">
                  跳转
                </Button>
              </form>
              <Badge variant="secondary" className="font-normal tabular-nums">
                {currentPage} / {totalPages}
              </Badge>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={currentPage >= totalPages}
                ref={nextRef}
                onClick={(e) =>
                  navigate("next", e.currentTarget, () => setCurrentPage((p) => Math.min(totalPages, p + 1)))
                }
              >
                下一页
              </Button>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="缩小 PDF"
                  className="h-8 w-8"
                  onClick={() => setScale((s) => Math.max(0.5, s - 0.2))}
                >
                  <ZoomOut className="h-4 w-4" />
                </Button>
                <span className="min-w-[3rem] text-center text-sm tabular-nums">{Math.round(scale * 100)}%</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="放大 PDF"
                  className="h-8 w-8"
                  onClick={() => setScale((s) => Math.min(3, s + 0.2))}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {pageInputError && (
              <p id="pdf-page-input-error" role="alert" className="text-destructive text-xs">
                {pageInputError}
              </p>
            )}

            <WorkbenchSplit
              storageKey="pdf-viewer"
              label="调整 PDF 与注释宽度"
              defaultRatio={72}
              minFirst={360}
              minSecond={320}
              className="flex-1"
            >
              <div className="flex min-h-[min(360px,50dvh)] min-w-0 flex-1 flex-col">
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 滚动区域自身持有 PageUp/PageDown 翻页，焦点在此区域内时生效。 */}
                <div
                  role="region"
                  aria-label="PDF 页面滚动区域"
                  tabIndex={pdfDoc ? 0 : undefined}
                  onKeyDown={handleViewerKeyDown}
                  className="focus-windows bg-muted/20 relative min-h-0 flex-1 overflow-auto rounded-xl border"
                >
                  <canvas ref={canvasRef} className="block" />
                  {viewport && (
                    <div
                      className="pointer-events-none absolute top-0 left-0"
                      style={{ width: viewport.width, height: viewport.height }}
                    >
                      {highlights.map(({ ann, style, isCurrent }) => (
                        <div
                          key={`${ann.pageNum}-${ann.id ?? ann.subtype}-${style.left}-${style.top}`}
                          className={cn(
                            "absolute box-border border border-[var(--highlight-border)] bg-[var(--highlight-fill)]",
                            isCurrent && "border-primary border-2 bg-[var(--highlight-current)]",
                          )}
                          style={style}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <aside
                className="flex min-h-0 w-full flex-1 flex-col gap-3"
                data-focus-region="PDF 注释"
                aria-label="PDF 注释"
                tabIndex={-1}
              >
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold">注释列表</CardTitle>
                  <span className="text-muted-foreground text-xs tabular-nums">{allAnnotations.length}</span>
                </div>
                {indexError ? (
                  <p role="alert" className="text-destructive text-xs">
                    {indexError}
                  </p>
                ) : indexedPages < totalPages ? (
                  <p role="status" className="text-muted-foreground text-xs">
                    正在索引注释：{indexedPages} / {totalPages} 页
                  </p>
                ) : null}
                {allAnnotations.length === 0 ? (
                  <EmptyState
                    className="py-6"
                    illustration={<DrawerArt className="w-[112px]" />}
                    title={STATE_COPY.empty.title}
                    description="PDF 中的批注、高亮与文字标记会列在这里。"
                    quote={STATE_COPY.empty.quote}
                    quoteBy={STATE_COPY.empty.quoteBy}
                  />
                ) : (
                  <PdfAnnotationList
                    annotations={allAnnotations}
                    selectedIndex={currentAnnotationIndex}
                    onSelect={selectAnnotation}
                  />
                )}

                <Card className="min-h-0 flex-1 overflow-hidden">
                  <CardHeader className="border-b p-3 pb-2">
                    <CardTitle className="text-sm">注释详情</CardTitle>
                  </CardHeader>
                  <ScrollArea className="max-h-[clamp(12rem,38dvh,38rem)]">
                    <CardContent className="space-y-3 p-3 pt-2 text-sm">
                      {!selectedAnnotation ? (
                        <p className="text-muted-foreground">选中注释可查看详情</p>
                      ) : (
                        <>
                          <div className="space-y-1.5">
                            <h4 className="text-muted-foreground text-xs font-semibold">基本信息</h4>
                            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                              <dt className="text-muted-foreground">页码</dt>
                              <dd>{selectedAnnotation.pageNum}</dd>
                              <dt className="text-muted-foreground">类型</dt>
                              <dd>
                                <Badge variant="outline">{selectedAnnotation.subtype}</Badge>
                              </dd>
                              {selectedAnnotation.rect && (
                                <>
                                  <dt className="text-muted-foreground">区域</dt>
                                  <dd className="font-mono">
                                    [{selectedAnnotation.rect.map((n) => Math.round(n)).join(", ")}]
                                  </dd>
                                </>
                              )}
                            </dl>
                            {selectedAnnotation.contents && (
                              <>
                                <p className="text-muted-foreground pt-1 text-xs">内容</p>
                                <div
                                  role="region"
                                  aria-label="PDF 注释内容滚动区域"
                                  tabIndex={0}
                                  className="focus-windows bg-muted max-h-[120px] overflow-y-auto rounded-lg p-2"
                                >
                                  <pre className="font-mono text-xs break-words whitespace-pre-wrap">
                                    {selectedAnnotation.contents}
                                  </pre>
                                </div>
                              </>
                            )}
                          </div>
                          {annotationProps && (
                            <div>
                              <h4 className="text-muted-foreground mb-1 text-xs font-semibold">完整属性</h4>
                              <div
                                role="region"
                                aria-label="PDF 注释属性滚动区域"
                                tabIndex={0}
                                className="focus-windows bg-muted max-h-[200px] overflow-y-auto rounded-lg p-2"
                              >
                                <pre className="font-mono text-xs break-words whitespace-pre-wrap">
                                  {JSON.stringify(annotationProps, null, 2)}
                                </pre>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </CardContent>
                  </ScrollArea>
                </Card>
              </aside>
            </WorkbenchSplit>
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}
