import { useCallback, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FileCode, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError } from "@/lib/feedback";
import {
  buildImageHistOpenCvScript,
  computeImageHistograms,
  drawHistogram,
  type ImageHistograms,
} from "@/lib/image-hist";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { basenameFromPath, VISUAL_IMAGE_EXTENSIONS } from "@/lib/visual/image-io";
import { useAsyncPreview } from "@/lib/visual/use-async-preview";
import { useVisualSource } from "@/lib/visual/use-visual-source";

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

function HistCanvas({ hist, color, title }: { hist: ImageHistograms["r"]; color: string; title: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    const w = Math.max(280, parent?.clientWidth ?? 280);
    canvas.width = w;
    canvas.height = 160;
    drawHistogram(canvas, hist, color, title);
  }, [hist, color, title]);
  return <canvas ref={ref} className="w-full rounded-md" />;
}

function HistPanel({
  title,
  hist,
  color,
  canvasTitle,
}: {
  title: string;
  hist: ImageHistograms["r"];
  color: string;
  canvasTitle: string;
}) {
  return (
    <Card className="min-h-0">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <HistCanvas hist={hist} color={color} title={canvasTitle} />
      </CardContent>
    </Card>
  );
}

export default function ImageHistPage() {
  const [dropActive, setDropActive] = useState(false);

  const {
    source,
    previewSource,
    fileLabel,
    loading: sourceLoading,
    status,
    setStatus,
    clear,
    loadBytes,
    loadFiles,
  } = useVisualSource();

  const { result: hists, loading: histLoading } = useAsyncPreview(
    () => {
      if (!previewSource) return null;
      return computeImageHistograms(previewSource);
    },
    [previewSource],
  );

  useEffect(() => {
    if (!source || !hists) return;
    setStatus(
      hists.grayscaleOnly
        ? `已加载灰度图 · ${fileLabel ?? ""}`
        : `已加载 · ${fileLabel ?? ""} · ${source.width}×${source.height}`,
    );
  }, [source, hists, fileLabel, setStatus]);

  const pickNative = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
      });
      if (!picked) return;
      const path = resolvePath(picked);
      await loadBytes(await readPathBytes(path), basenameFromPath(path));
    } catch (e) {
      notifyOperationError("打开失败", e);
    }
  }, [loadBytes]);

  const canvasLoading = sourceLoading;
  const histBusy = sourceLoading || histLoading;
  const loadingText = sourceLoading ? "解码中…" : "计算预览…";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="直方图分析"
        lead="按分量查看 R/G/B 与灰度直方图；每个子窗口标明所属通道。来自 OpenCV Debug 工具箱。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={clear}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void exportOpenCvScript("image-hist.py", buildImageHistOpenCvScript())}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(16rem,20rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <VisualImageDropzone
              active={dropActive}
              hasImage={!!source}
              label={fileLabel}
              useNativePicker={isTauriRuntime()}
              onNativePick={() => void pickNative()}
              onDragState={setDropActive}
              onFiles={(f) => void loadFiles(f)}
            />
            <p className="text-muted-foreground text-xs">{status}</p>
            <VisualCanvasPreview
              imageData={previewSource}
              className="min-h-[12rem]"
              emptyText="原图预览"
              loading={canvasLoading}
              loadingText="解码中…"
            />
          </CardContent>
        </Card>

        <div className="min-h-0">
          {histBusy && !hists ? (
            <Card>
              <CardContent className="flex items-center justify-center gap-2 pt-6 pb-6">
                <p className="text-muted-foreground text-sm">{loadingText}</p>
              </CardContent>
            </Card>
          ) : !hists ? (
            <Card>
              <CardContent className="pt-6">
                <p className="text-muted-foreground text-sm">加载图片后显示各分量直方图</p>
              </CardContent>
            </Card>
          ) : hists.grayscaleOnly ? (
            <HistPanel title="Gray 灰度分量" hist={hists.gray} color="#a1a1aa" canvasTitle="Gray" />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <HistPanel title="B 蓝色分量" hist={hists.b} color="#3b82f6" canvasTitle="B" />
              <HistPanel title="G 绿色分量" hist={hists.g} color="#22c55e" canvasTitle="G" />
              <HistPanel title="R 红色分量" hist={hists.r} color="#ef4444" canvasTitle="R" />
              <HistPanel title="Gray 灰度分量" hist={hists.gray} color="#a1a1aa" canvasTitle="Gray" />
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}
