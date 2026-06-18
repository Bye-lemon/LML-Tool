/// <reference types="vite/client" />
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { loadPdfJs, type PDFDocumentProxy } from "@/lib/pdfjs";
import { FileText, ZoomIn, ZoomOut } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { isTauriRuntime } from "@/lib/tools";
import { base64ToUint8Array } from "@/lib/base64";
import { cn } from "@/lib/utils";

export { base64ToUint8Array };

interface AnnotationItem {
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
  const { showAlert } = useModals();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [allAnnotations, setAllAnnotations] = useState<AnnotationItem[]>([]);
  const [currentAnnotationIndex, setCurrentAnnotationIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [dropzoneActive, setDropzoneActive] = useState(false);
  const [viewport, setViewport] = useState<ViewportState | null>(null);

  const selectedAnnotation = currentAnnotationIndex >= 0 ? allAnnotations[currentAnnotationIndex] : null;

  const loadPdfFromBytes = useCallback(
    async (bytes: Uint8Array | ArrayBuffer) => {
      setLoading(true);
      try {
        const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        const pdfjsLib = await loadPdfJs();
        const doc = await pdfjsLib.getDocument({ data }).promise;
        const anns: AnnotationItem[] = [];

        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const pageAnns = await page.getAnnotations();
          pageAnns.forEach((a) => {
            anns.push({
              pageNum: i,
              subtype: a.subtype || "",
              contents: (a.contents || a.title || "") as string,
              rect: a.rect,
              id: a.id,
              annotation: a as unknown as Record<string, unknown>,
            });
          });
        }

        setPdfDoc(doc);
        setTotalPages(doc.numPages);
        setAllAnnotations(anns);
        setCurrentPage(1);
        setCurrentAnnotationIndex(-1);
        setViewport(null);
      } catch (e) {
        await showAlert("加载失败", `加载失败：${String(e)}`);
      } finally {
        setLoading(false);
      }
    },
    [showAlert],
  );

  const loadPdfFromPath = useCallback(
    async (pathOrRef: string | { path?: string } | null | undefined) => {
      const path = resolvePath(pathOrRef);
      if (!path.trim()) {
        await showAlert("路径无效", "未获得有效的文件路径。");
        return;
      }
      await invoke("sync_pdf_read_allowlist", { path });
      const base64 = await invoke<string>("read_file_as_base64", { path });
      await loadPdfFromBytes(base64ToUint8Array(base64));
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
      let file: string | { path?: string } | null = null;
      try {
        file = await openDialog({
          multiple: false,
          directory: false,
          filters: [{ name: "PDF", extensions: ["pdf"] }],
        });
      } catch {
        file = null;
      }
      if (!file) file = await invoke<string | { path?: string }>("pick_pdf_file");
      if (file) await loadPdfFromPath(file);
    } catch (e) {
      await showAlert("选择文件失败", `选择文件失败：${String(e)}`);
    }
  }, [loadPdfFromPath, showAlert]);

  const closePdfFile = useCallback(() => {
    if (pdfDoc?.destroy) pdfDoc.destroy();
    setPdfDoc(null);
    setTotalPages(0);
    setCurrentPage(1);
    setAllAnnotations([]);
    setCurrentAnnotationIndex(-1);
    setViewport(null);
  }, [pdfDoc]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;

    let cancelled = false;

    (async () => {
      const page = await pdfDoc.getPage(currentPage);
      if (cancelled) return;

      const vp = page.getViewport({ scale });
      const canvas = canvasRef.current!;
      canvas.width = vp.width;
      canvas.height = vp.height;
      const ctx = canvas.getContext("2d");
      if (!ctx || cancelled) return;

      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      if (!cancelled) {
        setViewport({ width: vp.width, height: vp.height, scale: vp.scale });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, currentPage, scale]);

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const mod = await import("@tauri-apps/api/window");
        const win = mod.getCurrentWindow?.();
        if (win?.onDragDropEvent) {
          unlisten = await win.onDragDropEvent(async (event) => {
            const payload = (event as { payload?: Record<string, unknown> })?.payload || event;
            const paths =
              (payload as { paths?: string[] })?.paths ||
              (payload as { files?: string[] })?.files ||
              (payload as { payload?: { paths?: string[] } })?.payload?.paths;
            const type =
              (payload as { type?: string })?.type ||
              (payload as { event?: string })?.event ||
              (payload as { payload?: { type?: string } })?.payload?.type;
            if (type === "drop" && Array.isArray(paths) && paths[0]) {
              const p = String(paths[0]);
              if (p.toLowerCase().endsWith(".pdf")) await loadPdfFromPath(p);
            }
          });
        } else if (win?.listen) {
          unlisten = await win.listen("tauri://drop", async (e) => {
            const paths = (e?.payload as { paths?: string[] })?.paths || (e?.payload as string[] | undefined);
            if (Array.isArray(paths) && paths[0]) {
              const p = String(paths[0]);
              if (p.toLowerCase().endsWith(".pdf")) await loadPdfFromPath(p);
            }
          });
        }
      } catch {
        /* ignore */
      }
    })();

    return () => {
      unlisten?.();
    };
  }, [loadPdfFromPath]);

  const highlights = useMemo(() => {
    if (!viewport) return [];
    return allAnnotations
      .filter((a) => a.pageNum === currentPage && a.rect && a.rect.length >= 4)
      .map((ann) => {
        const [x1, y1, x2, y2] = ann.rect!;
        const x = Math.min(x1, x2);
        const w = Math.abs(x2 - x1);
        const y = viewport.height - Math.max(y1, y2);
        const h = Math.abs(y2 - y1);
        return {
          ann,
          style: {
            left: x * viewport.scale,
            top: y * viewport.scale,
            width: w * viewport.scale,
            height: h * viewport.scale,
          },
          isCurrent: allAnnotations[currentAnnotationIndex] === ann,
        };
      });
  }, [allAnnotations, currentAnnotationIndex, currentPage, viewport]);

  const annotationProps = useMemo(
    () => (selectedAnnotation ? getAnnotationProperties(selectedAnnotation.annotation) : null),
    [selectedAnnotation],
  );

  const preventDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = async (e: React.DragEvent) => {
    preventDrag(e);
    setDropzoneActive(false);
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    try {
      const anyFile = f as File & { path?: string };
      if (anyFile.path && isTauriRuntime()) {
        await loadPdfFromPath(anyFile.path);
        return;
      }
      const buf = await f.arrayBuffer();
      await loadPdfFromBytes(new Uint8Array(buf));
    } catch (err) {
      await showAlert("拖拽加载失败", String(err));
    }
  };

  const selectAnnotation = (index: number) => {
    setCurrentAnnotationIndex(index);
    setCurrentPage(allAnnotations[index].pageNum);
  };

  return (
    <PageShell className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead kicker="PDF" title="PDF 注释查看器" lead="拖拽或点击选择 PDF 文件，查看其中的注释与批注详情。" />

      {!pdfDoc && (
        <button
          type="button"
          aria-label="拖拽或点击选择 PDF"
          className={cn(
            "bg-card hover:border-primary/50 hover:bg-muted/30 w-full cursor-pointer rounded-xl border border-dashed text-left transition-all duration-200",
            dropzoneActive && "border-primary bg-primary/5 ring-primary/20 scale-[1.01] ring-2",
            loading && "pointer-events-none opacity-80",
          )}
          onClick={() => !loading && openPdfFile()}
          onDragEnter={(e) => {
            preventDrag(e);
            setDropzoneActive(true);
          }}
          onDragOver={(e) => {
            preventDrag(e);
            setDropzoneActive(true);
          }}
          onDragLeave={(e) => {
            preventDrag(e);
            setDropzoneActive(false);
          }}
          onDragEnd={(e) => {
            preventDrag(e);
            setDropzoneActive(false);
          }}
          onDrop={handleDrop}
        >
          <div className="text-muted-foreground flex flex-col items-center justify-center gap-3 px-6 py-20 text-center">
            {loading ? (
              <Spinner size="md" label="加载 PDF…" />
            ) : (
              <>
                <div className="bg-primary/10 mb-1 flex h-14 w-14 items-center justify-center rounded-2xl">
                  <FileText className="text-primary h-8 w-8" />
                </div>
                <strong className="text-foreground text-base">拖拽或点击选择 PDF</strong>
                <span className="max-w-sm text-sm">支持拖拽文件到此处，或点击本区域打开文件选择</span>
              </>
            )}
          </div>
        </button>
      )}

      {pdfDoc && (
        <Card className="animate-fade-in-up flex min-h-[min(400px,55dvh)] flex-1 flex-col overflow-hidden motion-reduce:animate-none">
          <CardContent className="flex min-h-0 flex-1 flex-col gap-4 p-4">
            <div className="bg-muted/30 flex flex-wrap items-center gap-2 rounded-xl border p-2">
              <Button type="button" variant="outline" size="sm" onClick={closePdfFile}>
                关闭文件
              </Button>
              <Separator orientation="vertical" className="mx-1 hidden h-6 sm:block" />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <Badge variant="secondary" className="font-normal tabular-nums">
                {currentPage} / {totalPages}
              </Badge>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                下一页
              </Button>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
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
                  className="h-8 w-8"
                  onClick={() => setScale((s) => Math.min(3, s + 0.2))}
                >
                  <ZoomIn className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 gap-4">
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="bg-muted/20 relative min-h-0 flex-1 overflow-auto rounded-xl border shadow-inner">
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
                            "absolute box-border border border-yellow-600/60 bg-yellow-300/35",
                            isCurrent && "border-primary border-2 bg-yellow-400/40",
                          )}
                          style={style}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <aside className="flex w-full max-w-xs shrink-0 flex-col gap-3 border-l pl-4">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold">注释列表</CardTitle>
                  <Badge variant="outline" className="tabular-nums">
                    {allAnnotations.length}
                  </Badge>
                </div>
                <ScrollArea className="min-h-[120px] flex-1">
                  <div className="flex flex-col gap-1.5 pr-3">
                    {allAnnotations.length === 0 ? (
                      <p className="text-muted-foreground text-sm">本 PDF 暂无注释</p>
                    ) : (
                      allAnnotations.map((a, i) => (
                        <button
                          key={`${a.pageNum}-${a.id ?? i}-${a.subtype}`}
                          type="button"
                          className={cn(
                            "bg-card hover:border-primary/50 flex flex-col items-start rounded-lg border p-2.5 text-left text-sm transition-all",
                            i === currentAnnotationIndex && "border-primary bg-primary/10 shadow-sm",
                          )}
                          onClick={() => selectAnnotation(i)}
                        >
                          <span className="text-muted-foreground text-xs">第 {a.pageNum} 页</span>
                          <Badge variant="secondary" className="mt-1 font-mono text-[10px] uppercase">
                            {a.subtype}
                          </Badge>
                          <span className="mt-1 max-w-full truncate text-[13px]">
                            {(a.contents || "（无内容）").slice(0, 48)}
                            {(a.contents || "").length > 48 ? "…" : ""}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </ScrollArea>

                <Card className="max-h-[420px] overflow-hidden">
                  <CardHeader className="border-b p-3 pb-2">
                    <CardTitle className="text-sm">注释详情</CardTitle>
                  </CardHeader>
                  <ScrollArea className="max-h-[360px]">
                    <CardContent className="space-y-3 p-3 pt-2 text-sm">
                      {!selectedAnnotation ? (
                        <p className="text-muted-foreground">选中注释可查看详情</p>
                      ) : (
                        <>
                          <div className="space-y-1.5">
                            <h4 className="text-primary text-xs font-semibold tracking-wide uppercase">基本信息</h4>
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
                                <pre className="bg-muted max-h-[120px] overflow-y-auto rounded-lg p-2 font-mono text-xs break-words whitespace-pre-wrap">
                                  {selectedAnnotation.contents}
                                </pre>
                              </>
                            )}
                          </div>
                          {annotationProps && (
                            <div>
                              <h4 className="text-primary mb-1 text-xs font-semibold tracking-wide uppercase">
                                完整属性
                              </h4>
                              <pre className="bg-muted max-h-[200px] overflow-y-auto rounded-lg p-2 font-mono text-xs break-words whitespace-pre-wrap">
                                {JSON.stringify(annotationProps, null, 2)}
                              </pre>
                            </div>
                          )}
                        </>
                      )}
                    </CardContent>
                  </ScrollArea>
                </Card>
              </aside>
            </div>
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}
