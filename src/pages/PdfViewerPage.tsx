/// <reference types="vite/client" />
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.mjs?url";
import { FileText, Loader2 } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isTauriRuntime } from "@/lib/tools";
import { cn } from "@/lib/utils";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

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
      if (v !== null && typeof v === "object" && (Array.isArray(v) || (v.constructor && v.constructor.name === "Object"))) {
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
    [showAlert]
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
    [loadPdfFromBytes, showAlert]
  );

  const openPdfFile = useCallback(async () => {
    try {
      if (!isTauriRuntime()) {
        await showAlert(
          "无法打开系统文件对话框",
          "当前不在桌面端运行环境（Tauri）。请使用拖拽加载，或用 `npm run tauri dev` 启动桌面端。"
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
    [selectedAnnotation]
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
    <div className="mx-auto flex min-h-0 max-w-6xl flex-1 flex-col p-6">
      <ToolPageHead
        kicker="PDF"
        title="PDF 注释查看器"
        lead="拖拽或点击选择 PDF 文件，查看其中的注释与批注详情。"
      />

      {!pdfDoc && (
        <Card
          role="button"
          tabIndex={0}
          aria-label="拖拽或点击选择 PDF"
          className={cn(
            "cursor-pointer border-dashed transition-colors hover:border-primary/50",
            dropzoneActive && "border-primary bg-primary/5 ring-2 ring-primary/20"
          )}
          onClick={() => !loading && openPdfFile()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !loading) {
              e.preventDefault();
              openPdfFile();
            }
          }}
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
          <CardContent className="flex flex-col items-center justify-center gap-2 py-16 text-center text-muted-foreground">
            {loading ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin" />
                加载中…
              </span>
            ) : (
              <>
                <FileText className="mb-2 h-10 w-10 text-primary/70" />
                <strong className="text-base text-foreground">拖拽或点击选择 PDF</strong>
                <span className="text-sm">支持拖拽文件到此处，或点击本区域打开文件选择</span>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {pdfDoc && (
        <Card className="flex min-h-[min(400px,55dvh)] flex-1 flex-col">
          <CardContent className="flex min-h-0 flex-1 flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2 shadow-sm">
              <Button type="button" variant="outline" size="sm" onClick={closePdfFile}>
                关闭文件
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <span className="tabular-nums text-sm text-muted-foreground">
                {currentPage} / {totalPages}
              </span>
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
                  size="sm"
                  onClick={() => setScale((s) => Math.max(0.5, s - 0.2))}
                >
                  −
                </Button>
                <span className="min-w-[3rem] text-center text-sm tabular-nums">{Math.round(scale * 100)}%</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setScale((s) => Math.min(3, s + 0.2))}
                >
                  +
                </Button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 gap-4">
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="relative min-h-0 flex-1 overflow-auto rounded-md border bg-card">
                  <canvas ref={canvasRef} className="block" />
                  {viewport && (
                    <div
                      className="pointer-events-none absolute left-0 top-0"
                      style={{ width: viewport.width, height: viewport.height }}
                    >
                      {highlights.map(({ ann, style, isCurrent }) => (
                        <div
                          key={`${ann.pageNum}-${ann.id ?? ann.subtype}-${style.left}-${style.top}`}
                          className={cn(
                            "absolute box-border border border-yellow-600/60 bg-yellow-300/35",
                            isCurrent && "border-2 border-primary bg-yellow-400/40"
                          )}
                          style={style}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <aside className="flex w-full max-w-xs shrink-0 flex-col gap-3 border-l pl-4">
                <CardTitle className="font-mono text-xs uppercase tracking-wider text-primary">注释列表</CardTitle>
                <div className="flex min-h-[120px] flex-1 flex-col gap-1 overflow-y-auto">
                  {allAnnotations.length === 0 ? (
                    <p className="text-sm text-muted-foreground">本 PDF 暂无注释</p>
                  ) : (
                    allAnnotations.map((a, i) => (
                      <button
                        key={`${a.pageNum}-${a.id ?? i}-${a.subtype}`}
                        type="button"
                        className={cn(
                          "flex flex-col items-start rounded-md border bg-muted/40 p-2 text-left text-sm transition-colors hover:border-primary/50",
                          i === currentAnnotationIndex && "border-primary bg-primary/10"
                        )}
                        onClick={() => selectAnnotation(i)}
                      >
                        <span className="text-xs text-muted-foreground">第 {a.pageNum} 页</span>
                        <span className="text-[11px] font-semibold uppercase text-primary">{a.subtype}</span>
                        <span className="mt-0.5 max-w-full truncate text-[13px]">
                          {(a.contents || "").slice(0, 40)}
                          {(a.contents || "").length > 40 ? "…" : ""}
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <Card className="min-h-[80px] max-h-[420px] overflow-y-auto">
                  <CardHeader className="p-3 pb-2">
                    <CardTitle className="text-sm">注释详情</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 p-3 pt-0 text-sm">
                    {!selectedAnnotation ? (
                      <p className="text-muted-foreground">选中注释可查看详情</p>
                    ) : (
                      <div className="space-y-2">
                        <div>
                          <h4 className="mb-1 border-b pb-1 text-xs font-semibold text-primary">注释基本信息</h4>
                          <p>
                            <strong>页码</strong> {selectedAnnotation.pageNum}
                          </p>
                          <p>
                            <strong>类型</strong> {selectedAnnotation.subtype}
                          </p>
                          {selectedAnnotation.rect && (
                            <p>
                              <strong>区域</strong> [{selectedAnnotation.rect.map((n) => Math.round(n)).join(", ")}]
                            </p>
                          )}
                          {selectedAnnotation.contents && (
                            <>
                              <p>
                                <strong>内容</strong>
                              </p>
                              <pre className="max-h-[120px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted p-2 font-mono text-xs">
                                {selectedAnnotation.contents}
                              </pre>
                            </>
                          )}
                        </div>
                        {annotationProps && (
                          <div>
                            <h4 className="mb-1 border-b pb-1 text-xs font-semibold text-primary">完整属性</h4>
                            <pre className="max-h-[200px] overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted p-2 font-mono text-xs">
                              {JSON.stringify(annotationProps, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </aside>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
