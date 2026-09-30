import { downloadBytes } from "@/lib/browser-download";

import { pickSavePath } from "@/components/image-gen/downloadImage";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { LookScannedDropzone } from "@/components/look-scanned/LookScannedDropzone";
import { LookScannedParamsForm } from "@/components/look-scanned/LookScannedParamsForm";
import { LookScannedPreview } from "@/components/look-scanned/LookScannedPreview";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { useLatestTask } from "@/hooks/useLatestTask";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  applyPreset,
  assembleScannedPdf,
  buildLookScannedOpenCvScript,
  buildPagesFromDocument,
  bytesToBase64,
  classifyFileName,
  createImagesDocument,
  createPdfDocument,
  defaultScanParams,
  fnv1a64,
  IMAGE_EXTENSIONS,
  imageDataToJpegBytes,
  PDF_EXTENSIONS,
  runScanEffects,
  validateScanParams,
  type ScanDocument,
  type ScanPage,
  type ScanParams,
  type ScanPresetId,
} from "@/lib/look-scanned";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, ImageDown, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

async function readPathAsBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

async function readPdfPathAsBytes(path: string): Promise<Uint8Array> {
  try {
    await invoke("sync_pdf_read_allowlist", { path });
    const b64 = await invoke<string>("read_file_as_base64", { path });
    return base64ToUint8Array(b64);
  } catch {
    return readPathAsBytes(path);
  }
}

function basenameFromPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || "file";
}

const EMPTY_SCAN_PAGES: ScanPage[] = [];

export default function LookScannedPage() {
  const [params, setParams] = useVisualState<ScanParams>("look-scanned", "params", defaultScanParams);
  const [seedInput, setSeedInput] = useVisualState("look-scanned", "seedInput", "");
  const [doc, setDoc] = useVisualState<ScanDocument | null>("look-scanned", "doc", null);
  const [storedPages, setPages] = useVisualState<ScanPage[]>("look-scanned", "pages", []);
  const [pageSource, setPageSource] = useVisualState<{ doc: ScanDocument; dpi: number } | null>(
    "look-scanned",
    "pageSource",
    null,
  );
  const pages = pageSource?.doc === doc && pageSource?.dpi === params.dpi ? storedPages : EMPTY_SCAN_PAGES;
  const [pageIndex, setPageIndex] = useVisualState("look-scanned", "pageIndex", 0);
  const [preview, setPreview] = useState<ImageData | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useVisualState("look-scanned", "status", "选择 PDF 或图片开始");
  const previewGen = useRef(0);
  const dpiRerasterGen = useRef(0);
  const { begin: beginImport, cancel: cancelImport } = useLatestTask();

  const effectiveSeed = useCallback(() => {
    if (seedInput.trim()) return seedInput.trim();
    if (!doc) return "0";
    return fnv1a64(doc.seedBytes);
  }, [doc, seedInput]);

  useVisualWorkbench({
    toolId: "look-scanned",
    params: { ...params, seed: effectiveSeed() },
    inputs: [
      {
        id: "source",
        label: "图像页",
        accept: ["image", "binary-mask", "alpha-mask"],
        receive: (asset) => {
          cancelImport();
          const nextDoc: ScanDocument = {
            kind: "images",
            imagePages: [asset.image],
            seedBytes: new Uint8Array(asset.image.data.buffer.slice(0)),
            baseName: asset.label.replace(/\.[^.]+$/, "") || "image",
          };
          setDoc(nextDoc);
          setPageSource({ doc: nextDoc, dpi: params.dpi });
          setPageIndex(0);
          setPreview(null);
          setPages([
            {
              imageData: asset.image,
              widthPt: (asset.image.width * 72) / params.dpi,
              heightPt: (asset.image.height * 72) / params.dpi,
              label: asset.label,
            },
          ]);
        },
      },
    ],
    resources: [
      {
        id: "source",
        label: pages[pageIndex]?.label || "当前原始页",
        kind: "image",
        image: pages[pageIndex]?.imageData,
      },
      ...(pages[pageIndex]
        ? [
            {
              id: "result",
              label: "当前扫描效果",
              kind: "image" as const,
              preview,
              prepare: async () => {
                const error = validateScanParams(params);
                if (error) throw new Error(error);
                return runScanEffects(pages[pageIndex].imageData, params, `${effectiveSeed()}:page:${pageIndex}`);
              },
            },
          ]
        : []),
    ],
  });

  const refreshPreview = useCallback(
    (sourcePages: ScanPage[], index: number, p: ScanParams, seed: string) => {
      const page = sourcePages[index];
      if (!page) {
        setPreview(null);
        return;
      }
      const err = validateScanParams(p);
      if (err) {
        setStatus(err);
        return;
      }
      const gen = ++previewGen.current;
      // Defer heavy work so slider stays responsive.
      return requestAnimationFrame(() => {
        if (gen !== previewGen.current) return;
        try {
          const out = runScanEffects(page.imageData, p, `${seed}:page:${index}`);
          if (gen !== previewGen.current) return;
          setPreview(out);
          setStatus(`预览 · ${page.label} · seed ${seed.slice(0, 12)}${seed.length > 12 ? "…" : ""}`);
        } catch (e) {
          if (gen !== previewGen.current) return;
          setStatus(`预览失败：${String(e)}`);
        }
      });
    },
    [setStatus],
  );

  // Debounced preview when params / page / seed change (no re-decode).
  const hasPages = pages.length > 0;
  const [previousHasPages, setPreviousHasPages] = useState(hasPages);
  if (previousHasPages !== hasPages) {
    setPreviousHasPages(hasPages);
    if (!hasPages) setPreview(null);
  }
  useEffect(() => {
    if (pages.length === 0) return;
    const seed = effectiveSeed();
    let frame: number | undefined;
    const t = window.setTimeout(() => {
      frame = refreshPreview(pages, pageIndex, params, seed);
    }, 120);
    return () => {
      window.clearTimeout(t);
      if (frame !== undefined) cancelAnimationFrame(frame);
      previewGen.current += 1;
    };
  }, [pages, pageIndex, params, effectiveSeed, refreshPreview]);

  // Re-rasterize PDF when DPI changes; for images only update pt sizes.
  useEffect(() => {
    if (!doc) return;
    const gen = ++dpiRerasterGen.current;
    const controller = new AbortController();
    void (async () => {
      try {
        setLoading(true);
        const nextPages = await buildPagesFromDocument(doc, params.dpi, controller.signal);
        if (controller.signal.aborted || gen !== dpiRerasterGen.current) return;
        setPages(nextPages);
        setPageSource({ doc, dpi: params.dpi });
        setPageIndex((i) => Math.min(i, Math.max(0, nextPages.length - 1)));
        setStatus(
          doc.kind === "pdf"
            ? `已就绪 · PDF ${nextPages.length} 页 · ${params.dpi} DPI`
            : `已就绪 · ${nextPages.length} 张图片 · ${params.dpi} DPI`,
        );
      } catch (e) {
        if (!controller.signal.aborted) notifyOperationError("重新渲染失败", e);
      } finally {
        if (!controller.signal.aborted && gen === dpiRerasterGen.current) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [doc, params.dpi, setPageIndex, setPages, setPageSource, setStatus]);

  const clearDocument = useCallback(() => {
    cancelImport();
    previewGen.current += 1;
    setDoc(null);
    setPages([]);
    setPageSource(null);
    setPageIndex(0);
    setPreview(null);
    setLoading(false);
    setStatus("选择 PDF 或图片开始");
  }, [cancelImport, setDoc, setPageIndex, setPages, setPageSource, setStatus]);

  const loadFromBrowserFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const kinds = files.map((f) => classifyFileName(f.name));
      if (kinds.some((k) => k === "unknown")) {
        notifyOperationError("不支持的文件", "仅支持 PDF 与 png / jpg / webp");
        return;
      }
      const hasPdf = kinds.some((k) => k === "pdf");
      const hasImage = kinds.some((k) => k === "image");
      if (hasPdf && hasImage) {
        notifyOperationError("类型冲突", "请不要同时选择 PDF 与图片");
        return;
      }
      if (hasPdf && files.length > 1) {
        notifyOperationError("PDF 限制", "一次只能处理一个 PDF");
        return;
      }

      const signal = beginImport();
      setLoading(true);
      try {
        if (hasPdf) {
          const file = files[0]!;
          const buf = new Uint8Array(await file.arrayBuffer());
          signal.throwIfAborted();
          setPageIndex(0);
          setDoc(createPdfDocument(buf, file.name));
          setStatus(`已加载 PDF · ${file.name}`);
        } else {
          const items = await Promise.all(
            files.map(async (f) => ({
              bytes: new Uint8Array(await f.arrayBuffer()),
              name: f.name,
            })),
          );
          const { doc: document } = await createImagesDocument(items, params.dpi, signal);
          signal.throwIfAborted();
          setPageIndex(0);
          setDoc(document);
          setStatus(`已加载 ${items.length} 张图片`);
        }
      } catch (e) {
        if (signal.aborted) return;
        notifyOperationError("加载失败", e);
        setLoading(false);
      }
      // loading cleared by dpi rasterize effect when doc updates
    },
    [beginImport, params.dpi, setDoc, setPageIndex, setStatus],
  );

  const pickWithDialog = useCallback(async () => {
    if (!isTauriRuntime()) return;
    const signal = beginImport();
    try {
      const picked = await openDialog({
        multiple: true,
        directory: false,
        filters: [
          { name: "PDF / 图片", extensions: [...PDF_EXTENSIONS, ...IMAGE_EXTENSIONS] },
          { name: "PDF", extensions: [...PDF_EXTENSIONS] },
          { name: "图片", extensions: [...IMAGE_EXTENSIONS] },
        ],
      });
      signal.throwIfAborted();
      if (!picked) return;
      const paths = (Array.isArray(picked) ? picked : [picked]).map((p) => resolvePath(p)).filter(Boolean);
      if (paths.length === 0) return;

      const kinds = paths.map((p) => classifyFileName(p));
      if (kinds.some((k) => k === "unknown")) {
        notifyOperationError("不支持的文件", "仅支持 PDF 与 png / jpg / webp");
        return;
      }
      const hasPdf = kinds.some((k) => k === "pdf");
      const hasImage = kinds.some((k) => k === "image");
      if (hasPdf && hasImage) {
        notifyOperationError("类型冲突", "请不要同时选择 PDF 与图片");
        return;
      }
      if (hasPdf && paths.length > 1) {
        notifyOperationError("PDF 限制", "一次只能处理一个 PDF");
        return;
      }

      setLoading(true);
      try {
        if (hasPdf) {
          const path = paths[0]!;
          const buf = await readPdfPathAsBytes(path);
          signal.throwIfAborted();
          setPageIndex(0);
          setDoc(createPdfDocument(buf, basenameFromPath(path)));
          setStatus(`已加载 PDF · ${basenameFromPath(path)}`);
        } else {
          const items = await Promise.all(
            paths.map(async (path) => ({
              bytes: await readPathAsBytes(path),
              name: basenameFromPath(path),
            })),
          );
          const { doc: document } = await createImagesDocument(items, params.dpi, signal);
          signal.throwIfAborted();
          setPageIndex(0);
          setDoc(document);
          setStatus(`已加载 ${items.length} 张图片`);
        }
      } catch (inner) {
        if (signal.aborted) return;
        notifyOperationError("打开文件失败", inner);
        setLoading(false);
      }
    } catch (e) {
      if (signal.aborted) return;
      notifyOperationError("打开文件失败", e);
      setLoading(false);
    }
  }, [beginImport, params.dpi, setDoc, setPageIndex, setStatus]);

  const onApplyPreset = useCallback(
    (id: ScanPresetId) => {
      setParams(applyPreset(id));
    },
    [setParams],
  );

  const exportPdf = useCallback(async () => {
    if (!doc || pages.length === 0) {
      notifyOperationError("导出失败", "请先加载文件");
      return;
    }
    const err = validateScanParams(params);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    setExporting(true);
    setStatus("正在生成扫描 PDF…");
    try {
      const seed = effectiveSeed();
      const processed: ScanPage[] = [];
      for (let i = 0; i < pages.length; i++) {
        setStatus(`处理第 ${i + 1} / ${pages.length} 页…`);
        // Yield between pages so progress and cancellation can be presented.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        const page = pages[i]!;
        processed.push({
          ...page,
          imageData: runScanEffects(page.imageData, params, `${seed}:page:${i}`),
        });
      }
      setStatus("组装 PDF…");
      const pdfBytes = await assembleScannedPdf(processed, params.jpegQuality);
      const filename = `${doc.baseName}.scanned.pdf`;

      if (isTauriRuntime()) {
        let savePath: string | null = null;
        try {
          savePath = await saveDialog({
            defaultPath: filename,
            filters: [{ name: "PDF", extensions: ["pdf"] }],
          });
        } catch {
          savePath = await api.pickSaveFileForDecode(filename);
        }
        if (!savePath) {
          setStatus("已取消保存");
          return;
        }
        await api.syncFileSaveAllowlist(savePath);
        await api.writeBase64ToFile(bytesToBase64(pdfBytes), savePath);
        notifyOperationSuccess("已保存", filename);
        setStatus(`已保存 · ${filename}`);
      } else {
        const dispatched = await downloadBytes(pdfBytes, "application/pdf", filename);
        setStatus(dispatched ? `已提交浏览器下载 · ${filename}` : "下载未提交");
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
      setStatus(`导出失败：${String(e)}`);
    } finally {
      setExporting(false);
    }
  }, [doc, pages, params, setStatus, effectiveSeed]);

  const exportCurrentImage = useCallback(async () => {
    if (!doc || !preview) {
      notifyOperationError("导出失败", "没有可保存的预览");
      return;
    }
    setExporting(true);
    try {
      const jpeg = await imageDataToJpegBytes(preview, params.jpegQuality);
      const filename = `${doc.baseName}-p${String(pageIndex + 1).padStart(3, "0")}.jpg`;
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(filename, ["jpg", "jpeg"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.jpg`;
        if (finalPath !== savePath) await api.syncFileSaveAllowlist(finalPath);
        await api.writeBase64ToFile(bytesToBase64(jpeg), finalPath);
        notifyOperationSuccess("已保存", filename);
        setStatus(`已保存 · ${filename}`);
      } else {
        const dispatched = await downloadBytes(jpeg, "image/jpeg", filename);
        setStatus(dispatched ? `已提交浏览器下载 · ${filename}` : "下载未提交");
      }
    } catch (e) {
      notifyOperationError("保存图片失败", e);
    } finally {
      setExporting(false);
    }
  }, [doc, preview, params.jpegQuality, pageIndex, setStatus]);

  const busy = loading || exporting;
  useDesktopTask(busy);
  const fileLabel = doc
    ? doc.kind === "pdf"
      ? `${doc.baseName}.pdf · ${pages.length} 页`
      : `${doc.baseName} · ${pages.length} 张`
    : null;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="扫描件效果"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!doc || busy} onClick={clearDocument}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void exportOpenCvScript("look-scanned-opencv.py", buildLookScannedOpenCvScript(params))}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!preview || busy}
              onClick={() => void exportCurrentImage()}
            >
              <ImageDown className="mr-1.5 h-3.5 w-3.5" />
              保存当前页
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!doc || pages.length === 0 || busy}
              onClick={() => void exportPdf()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              生成扫描 PDF
            </Button>
          </div>
        }
      />

      <VisualWorkbench storageKey="LookScanned">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <LookScannedDropzone
              active={dropActive}
              hasDocument={!!doc}
              kind={doc?.kind ?? null}
              fileLabel={fileLabel}
              disabled={busy}
              useNativePicker={isTauriRuntime()}
              onNativePick={() => void pickWithDialog()}
              onDragState={setDropActive}
              onFiles={(files) => void loadFromBrowserFiles(files)}
            />
            <LookScannedParamsForm
              params={params}
              seedInput={seedInput}
              disabled={busy}
              onParamsChange={setParams}
              onSeedChange={setSeedInput}
              onApplyPreset={onApplyPreset}
            />
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <LookScannedPreview
              imageData={preview}
              pageIndex={pageIndex}
              pageCount={pages.length}
              loading={loading}
              status={status}
              onPageChange={setPageIndex}
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </PageShell>
  );
}
