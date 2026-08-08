import { useCallback, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError } from "@/lib/feedback";
import { computeImageHistograms, drawHistogram, type ImageHistograms } from "@/lib/image-hist";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { basenameFromPath, classifyImageName, decodeImageBytes, VISUAL_IMAGE_EXTENSIONS } from "@/lib/visual/image-io";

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

export default function ImageHistPage() {
  const [source, setSource] = useState<ImageData | null>(null);
  const [hists, setHists] = useState<ImageHistograms | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useState("选择图片开始");

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    const stats = computeImageHistograms(decoded.imageData);
    setSource(decoded.imageData);
    setHists(stats);
    setFileLabel(name);
    setStatus(
      stats.grayscaleOnly
        ? `已加载灰度图 · ${name}`
        : `已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`,
    );
  }, []);

  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const file = Array.from(fileList)[0];
      if (!file) return;
      if (!classifyImageName(file.name)) {
        notifyOperationError("不支持的文件", "请选择图片");
        return;
      }
      try {
        await loadBytes(new Uint8Array(await file.arrayBuffer()), file.name);
      } catch (e) {
        notifyOperationError("加载失败", e);
      }
    },
    [loadBytes],
  );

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

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="直方图分析"
        lead="查看图像 R/G/B 与灰度通道分布。灰度图将仅突出灰度直方图。来自 OpenCV Debug 工具箱。"
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!source}
            onClick={() => {
              setSource(null);
              setHists(null);
              setFileLabel(null);
              setStatus("选择图片开始");
            }}
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            清除
          </Button>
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
            <VisualCanvasPreview imageData={source} className="min-h-[12rem]" emptyText="原图预览" />
          </CardContent>
        </Card>

        <Card className="min-h-0">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">直方图</CardTitle>
          </CardHeader>
          <CardContent>
            {!hists ? (
              <p className="text-muted-foreground text-sm">加载图片后显示通道分布</p>
            ) : hists.grayscaleOnly ? (
              <HistCanvas hist={hists.gray} color="#a1a1aa" title="gray hist" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <HistCanvas hist={hists.b} color="#3b82f6" title="b hist" />
                <HistCanvas hist={hists.g} color="#22c55e" title="g hist" />
                <HistCanvas hist={hists.r} color="#ef4444" title="r hist" />
                <HistCanvas hist={hists.gray} color="#a1a1aa" title="gray hist" />
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
