import { scheduleDebounced } from "@/lib/pacing";
import { openScanPageSource, type ScanPageSource } from "@/lib/look-scanned/page-source";
import { processScanImage, hashScanBytes } from "@/lib/look-scanned/preview-client";
import { exportScannedPdf } from "@/lib/look-scanned/export-client";
import { readPathBytes, writePathBytes } from "@/lib/native-file-io";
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
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  applyPreset,
  buildLookScannedOpenCvScript,
  classifyFileName,
  createImagesDocument,
  createPdfDocument,
  defaultScanParams,
  IMAGE_EXTENSIONS,
  imageDataToJpegBytes,
  PDF_EXTENSIONS,
  validateScanParams,
  type ScanDocument,
  type ScanPage,
  type ScanParams,
  type ScanPresetId,
} from "@/lib/look-scanned";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { readPdfPathBytes } from "@/lib/pdf-api";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, ImageDown, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

async function readPathAsBytes(path: string): Promise<Uint8Array> {
  return readPathBytes(path);
}

async function readPdfPathAsBytes(path: string): Promise<Uint8Array> {
  try {
    return await readPdfPathBytes(path);
  } catch {
    return readPathAsBytes(path);
  }
}

function basenameFromPath(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || "file";
}

export default function LookScannedPage() {
  const [params, setParams] = useVisualState<ScanParams>("look-scanned", "params", defaultScanParams);
  const [seedInput, setSeedInput] = useVisualState("look-scanned", "seedInput", "");
  const [doc, setDoc] = useVisualState<ScanDocument | null>("look-scanned", "doc", null);
  const [pageIndex, setPageIndex] = useVisualState("look-scanned", "pageIndex", 0);
  const [seedState, setSeedState] = useState<{ doc: ScanDocument; value: string } | null>(null);
  const seedReady = !!seedInput.trim() || !doc || (seedState?.doc === doc && !!seedState.value);
  const seedPending = !!doc && !seedInput.trim() && seedState?.doc !== doc;
  const [raster, setRaster] = useState<{ doc: ScanDocument; dpi: number; source: ScanPageSource | null } | null>(null);
  const source = raster?.doc === doc && raster?.dpi === params.dpi ? raster.source : null;
  const [current, setCurrent] = useState<{ source: ScanPageSource; index: number; page: ScanPage } | null>(null);
  const currentPage = current?.source === source && current?.index === pageIndex ? current.page : null;
  const [previewState, setPreviewState] = useState<{
    source: ScanPageSource;
    index: number;
    params: ScanParams;
    seed: string;
    image: ImageData;
  } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [importing, setLoading] = useState(false);
  const loading = importing || seedPending || (!!doc && (raster?.doc !== doc || raster?.dpi !== params.dpi));
  const [exporting, setExporting] = useState(false);
  const exportJob = useRef<AbortController | null>(null);
  useEffect(() => () => exportJob.current?.abort(), []);
  const [status, setStatus] = useVisualState("look-scanned", "status", "选择 PDF 或图片开始");
  const { begin: beginImport, cancel: cancelImport } = useLatestTask();

  const effectiveSeed = useCallback(() => {
    if (seedInput.trim()) return seedInput.trim();
    if (!doc) return "0";
    return seedState?.doc === doc ? seedState.value : "0";
  }, [doc, seedInput, seedState]);

  useEffect(() => {
    if (!doc) return;
    const controller = new AbortController();
    void hashScanBytes(doc.seedBytes, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSeedState({ doc, value });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setSeedState({ doc, value: "" });
          setStatus(`默认种子计算失败：${String(error)}`);
        }
      });
    return () => controller.abort();
  }, [doc, setStatus]);

  const preview =
    previewState?.source === source &&
    previewState?.index === pageIndex &&
    previewState?.params === params &&
    previewState?.seed === effectiveSeed()
      ? previewState.image
      : null;
  const pageCount = source?.count ?? 0;

  useVisualWorkbench({
    toolId: "look-scanned",
    params: seedReady ? { ...params, seed: effectiveSeed() } : null,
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
            seedBytes: new Uint8Array(
              asset.image.data.buffer,
              asset.image.data.byteOffset,
              asset.image.data.byteLength,
            ),
            baseName: asset.label.replace(/\.[^.]+$/, "") || "image",
          };
          setDoc(nextDoc);
          setPageIndex(0);
        },
      },
    ],
    resources:
      source && currentPage && seedReady
        ? [
            {
              id: "source",
              label: currentPage.label,
              kind: "image",
              preview: currentPage.imageData,
              prepare: async (signal) => (await source.get(pageIndex, signal)).imageData,
            },
            {
              id: "result",
              label: "当前扫描效果",
              kind: "image",
              preview,
              prepare: async (signal) => {
                const page = await source.get(pageIndex, signal);
                return processScanImage(page.imageData, params, `${effectiveSeed()}:page:${pageIndex}`, signal);
              },
            },
          ]
        : [],
  });

  useEffect(() => {
    if (!doc) return;
    const controller = new AbortController();
    let opened: ScanPageSource | undefined;
    void openScanPageSource(doc, params.dpi, controller.signal)
      .then((next) => {
        opened = next;
        if (controller.signal.aborted) {
          void next.dispose().catch(() => {});
          return;
        }
        setRaster({ doc, dpi: params.dpi, source: next });
        setPageIndex((index) => Math.min(index, Math.max(0, next.count - 1)));
        setStatus(`已就绪 · ${next.count} 页 · ${params.dpi} DPI`);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setRaster({ doc, dpi: params.dpi, source: null });
          notifyOperationError("加载页面失败", error);
          setStatus(String(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      void opened?.dispose().catch(() => {});
    };
  }, [doc, params.dpi, setPageIndex, setStatus]);

  useEffect(() => {
    if (!source || !seedReady) return;
    const controller = new AbortController();
    const seed = effectiveSeed();
    const cancelScheduled = scheduleDebounced(() => {
      void (async () => {
        const page = await source.get(pageIndex, controller.signal, true);
        controller.signal.throwIfAborted();
        setCurrent({ source, index: pageIndex, page });
        const image = await processScanImage(page.imageData, params, `${seed}:page:${pageIndex}`, controller.signal);
        controller.signal.throwIfAborted();
        setPreviewState({ source, index: pageIndex, params, seed, image });
        setStatus(
          `缩略预览 · ${page.label} · 保存使用所选 DPI · seed ${seed.slice(0, 12)}${seed.length > 12 ? "…" : ""}`,
        );
      })().catch((error) => {
        if (!controller.signal.aborted) setStatus(`预览失败：${String(error)}`);
      });
    }, 120);
    return () => {
      cancelScheduled();
      controller.abort();
    };
  }, [source, seedReady, pageIndex, params, effectiveSeed, setStatus]);

  const clearDocument = useCallback(() => {
    cancelImport();
    setDoc(null);
    setRaster(null);
    setCurrent(null);
    setPreviewState(null);
    setPageIndex(0);
    setLoading(false);
    setStatus("选择 PDF 或图片开始");
  }, [cancelImport, setDoc, setPageIndex, setStatus]);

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
    if (!doc || !source || source.count === 0 || !seedReady) {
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
    const controller = new AbortController();
    exportJob.current = controller;
    try {
      const pdfBytes = await exportScannedPdf(source, params, effectiveSeed(), controller.signal, (completed, total) =>
        setStatus(`处理第 ${completed} / ${total} 页…`),
      );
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
        controller.signal.throwIfAborted();
        await api.syncFileSaveAllowlist(savePath);
        controller.signal.throwIfAborted();
        await writePathBytes(savePath, pdfBytes);
        notifyOperationSuccess("已保存", filename);
        setStatus(`已保存 · ${filename}`);
      } else {
        const dispatched = await downloadBytes(pdfBytes, "application/pdf", filename);
        setStatus(dispatched ? `已提交浏览器下载 · ${filename}` : "下载未提交");
      }
    } catch (e) {
      if (controller.signal.aborted) setStatus("已取消扫描 PDF 导出");
      else {
        notifyOperationError("导出失败", e);
        setStatus(`导出失败：${String(e)}`);
      }
    } finally {
      if (exportJob.current === controller) exportJob.current = null;
      setExporting(false);
    }
  }, [doc, source, seedReady, params, setStatus, effectiveSeed]);

  const exportCurrentImage = useCallback(async () => {
    if (!doc || !source || !preview) {
      notifyOperationError("导出失败", "没有可保存的预览");
      return;
    }
    setExporting(true);
    const controller = new AbortController();
    exportJob.current = controller;
    try {
      const page = await source.get(pageIndex, controller.signal);
      const image = await processScanImage(
        page.imageData,
        params,
        `${effectiveSeed()}:page:${pageIndex}`,
        controller.signal,
      );
      const jpeg = await imageDataToJpegBytes(image, params.jpegQuality);
      controller.signal.throwIfAborted();
      const filename = `${doc.baseName}-p${String(pageIndex + 1).padStart(3, "0")}.jpg`;
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(filename, ["jpg", "jpeg"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.jpg`;
        if (finalPath !== savePath) await api.syncFileSaveAllowlist(finalPath);
        controller.signal.throwIfAborted();
        await writePathBytes(finalPath, jpeg);
        notifyOperationSuccess("已保存", filename);
        setStatus(`已保存 · ${filename}`);
      } else {
        const dispatched = await downloadBytes(jpeg, "image/jpeg", filename);
        setStatus(dispatched ? `已提交浏览器下载 · ${filename}` : "下载未提交");
      }
    } catch (e) {
      if (controller.signal.aborted) setStatus("已取消图像导出");
      else notifyOperationError("保存图片失败", e);
    } finally {
      if (exportJob.current === controller) exportJob.current = null;
      setExporting(false);
    }
  }, [doc, source, preview, params, effectiveSeed, pageIndex, setStatus]);

  const busy = loading || exporting;
  useDesktopTask(busy);
  const fileLabel = doc
    ? doc.kind === "pdf"
      ? `${doc.baseName}.pdf · ${pageCount} 页`
      : `${doc.baseName} · ${pageCount} 张`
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
              disabled={!doc || !source || source.count === 0 || !seedReady || busy}
              onClick={() => void exportPdf()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              生成扫描 PDF
            </Button>
            {exporting && (
              <Button type="button" variant="outline" size="sm" onClick={() => exportJob.current?.abort()}>
                取消导出
              </Button>
            )}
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
              pageCount={pageCount}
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
