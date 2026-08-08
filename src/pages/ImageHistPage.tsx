import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Crosshair, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError } from "@/lib/feedback";
import { parseImageExif, resolveImageSize, type ImageExifMeta } from "@/lib/image-exif";
import {
  computeGrayLineProfile,
  computeImageHistograms,
  drawGrayProfile,
  drawHistogram,
  extractMagnifierPatch,
  sampleSourceAt,
  type GrayLineProfile,
  type ImageHistograms,
  type ImagePoint,
  type PixelProbe,
} from "@/lib/image-hist";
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

function ProfileChart({ profile }: { profile: GrayLineProfile | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    const w = Math.max(280, parent?.clientWidth ?? 280);
    canvas.width = w;
    canvas.height = 140;
    drawGrayProfile(canvas, profile?.samples ?? []);
  }, [profile]);
  return <canvas ref={ref} className="w-full rounded-md" />;
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="truncate text-right tabular-nums" title={value}>
        {value}
      </span>
    </div>
  );
}

function ImageMetaPanel({
  fileLabel,
  source,
  meta,
}: {
  fileLabel: string | null;
  source: ImageData | null;
  meta: ImageExifMeta | null;
}) {
  if (!source && !meta) {
    return <p className="text-muted-foreground text-sm">加载图片后显示文件与 EXIF 信息</p>;
  }

  const { width, height } = resolveImageSize(source, meta);
  const sizeLabel = width != null && height != null ? `${width}×${height}` : "—";

  return (
    <div className="flex flex-col gap-2.5">
      <MetaRow label="文件" value={fileLabel ?? "—"} />
      <MetaRow label="尺寸" value={sizeLabel} />
      {meta?.mimeType ? <MetaRow label="类型" value={meta.mimeType} /> : null}

      {!meta?.hasExif ? (
        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">未检测到 EXIF 元数据</p>
      ) : (
        <div className="border-border/60 mt-1 flex flex-col gap-2 border-t pt-2.5">
          {meta.orientation ? <MetaRow label="Orientation" value={meta.orientation} /> : null}
          {meta.colorSpace ? <MetaRow label="ColorSpace" value={meta.colorSpace} /> : null}
          {meta.make ? <MetaRow label="Make" value={meta.make} /> : null}
          {meta.model ? <MetaRow label="Model" value={meta.model} /> : null}
          {meta.dateTime ? <MetaRow label="DateTime" value={meta.dateTime} /> : null}
          {!meta.orientation && !meta.colorSpace && !meta.make && !meta.model && !meta.dateTime ? (
            <p className="text-muted-foreground text-xs leading-relaxed">EXIF 存在，但无常用字段</p>
          ) : null}
        </div>
      )}
    </div>
  );
}

const MAG_RADIUS = 6;
const MAG_SCALE = 8;

function ProfilerPreview({
  source,
  profileMode,
  lineFrom,
  lineTo,
  onHover,
  onLineChange,
}: {
  source: ImageData;
  profileMode: boolean;
  lineFrom: ImagePoint | null;
  lineTo: ImagePoint | null;
  onHover: (probe: PixelProbe | null) => void;
  onLineChange: (from: ImagePoint | null, to: ImagePoint | null) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const magRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{
    active: boolean;
    from: ImagePoint | null;
    moved: boolean;
    startClient: { x: number; y: number } | null;
  }>({ active: false, from: null, moved: false, startClient: null });
  const [magPos, setMagPos] = useState<{ left: number; top: number } | null>(null);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(source, 0, 0);

    if (lineFrom) {
      ctx.fillStyle = "rgba(37,99,235,0.95)";
      ctx.beginPath();
      ctx.arc(lineFrom.x + 0.5, lineFrom.y + 0.5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (lineFrom && lineTo) {
      ctx.strokeStyle = "rgba(37,99,235,0.9)";
      ctx.lineWidth = Math.max(1, source.width / 400);
      ctx.beginPath();
      ctx.moveTo(lineFrom.x + 0.5, lineFrom.y + 0.5);
      ctx.lineTo(lineTo.x + 0.5, lineTo.y + 0.5);
      ctx.stroke();
      ctx.fillStyle = "rgba(16,185,129,0.95)";
      ctx.beginPath();
      ctx.arc(lineTo.x + 0.5, lineTo.y + 0.5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [source, lineFrom, lineTo]);

  useEffect(() => {
    paint();
  }, [paint]);

  const paintMagnifier = (probe: PixelProbe | null) => {
    const mag = magRef.current;
    if (!mag) return;
    const side = MAG_RADIUS * 2 + 1;
    mag.width = side * MAG_SCALE;
    mag.height = side * MAG_SCALE;
    const ctx = mag.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, mag.width, mag.height);
    if (!probe) return;
    const patch = extractMagnifierPatch(source, probe.x, probe.y, MAG_RADIUS);
    const off = document.createElement("canvas");
    off.width = patch.width;
    off.height = patch.height;
    off.getContext("2d")?.putImageData(patch, 0, 0);
    ctx.drawImage(off, 0, 0, mag.width, mag.height);
    const cx = Math.floor(mag.width / 2);
    const cy = Math.floor(mag.height / 2);
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx + 0.5, 0);
    ctx.lineTo(cx + 0.5, mag.height);
    ctx.moveTo(0, cy + 0.5);
    ctx.lineTo(mag.width, cy + 0.5);
    ctx.stroke();
    ctx.strokeStyle = "rgba(37,99,235,0.85)";
    ctx.strokeRect(0.5, 0.5, mag.width - 1, mag.height - 1);
  };

  const resolvePoint = (clientX: number, clientY: number): ImagePoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const probe = sampleSourceAt(source, clientX, clientY, canvas);
    return probe ? { x: probe.x, y: probe.y } : null;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const probe = sampleSourceAt(source, e.clientX, e.clientY, canvas);
    onHover(probe);
    paintMagnifier(probe);

    const wrap = wrapRef.current;
    if (wrap && probe) {
      const rect = wrap.getBoundingClientRect();
      const left = Math.min(rect.width - 112, Math.max(8, e.clientX - rect.left + 16));
      const top = Math.min(rect.height - 112, Math.max(8, e.clientY - rect.top + 16));
      setMagPos({ left, top });
    } else {
      setMagPos(null);
    }

    if (profileMode && dragRef.current.active && dragRef.current.from && dragRef.current.startClient) {
      const dist = Math.hypot(e.clientX - dragRef.current.startClient.x, e.clientY - dragRef.current.startClient.y);
      if (dist > 4) dragRef.current.moved = true;
      if (dragRef.current.moved) {
        const to = resolvePoint(e.clientX, e.clientY);
        if (to) onLineChange(dragRef.current.from, to);
      }
    }
  };

  const onPointerLeave = () => {
    onHover(null);
    paintMagnifier(null);
    setMagPos(null);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!profileMode) return;
    const pt = resolvePoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      active: true,
      from: pt,
      moved: false,
      startClient: { x: e.clientX, y: e.clientY },
    };
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!profileMode || !dragRef.current.active) return;
    const start = dragRef.current.from;
    const moved = dragRef.current.moved;
    dragRef.current = { active: false, from: null, moved: false, startClient: null };
    if (!start) return;
    const end = resolvePoint(e.clientX, e.clientY) ?? start;
    if (moved) {
      onLineChange(start, end);
      return;
    }
    // Click two points: first click sets start; second completes the segment.
    if (!lineFrom || lineTo) {
      onLineChange(start, null);
    } else {
      onLineChange(lineFrom, end);
    }
  };

  return (
    <div
      ref={wrapRef}
      className="border-border/60 bg-muted/15 relative flex min-h-[12rem] items-center justify-center overflow-hidden rounded-lg border"
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
    >
      <canvas ref={canvasRef} className="max-h-56 max-w-full cursor-crosshair shadow-sm" />
      <canvas
        ref={magRef}
        className="pointer-events-none absolute z-10 rounded-md shadow-md"
        style={{
          left: magPos?.left ?? -999,
          top: magPos?.top ?? -999,
          width: (MAG_RADIUS * 2 + 1) * MAG_SCALE,
          height: (MAG_RADIUS * 2 + 1) * MAG_SCALE,
          imageRendering: "pixelated",
          opacity: magPos ? 1 : 0,
        }}
        aria-hidden
      />
    </div>
  );
}

export default function ImageHistPage() {
  const [source, setSource] = useState<ImageData | null>(null);
  const [hists, setHists] = useState<ImageHistograms | null>(null);
  const [meta, setMeta] = useState<ImageExifMeta | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useState("选择图片开始");
  const [probe, setProbe] = useState<PixelProbe | null>(null);
  const [profileMode, setProfileMode] = useState(false);
  const [lineFrom, setLineFrom] = useState<ImagePoint | null>(null);
  const [lineTo, setLineTo] = useState<ImagePoint | null>(null);
  const [profile, setProfile] = useState<GrayLineProfile | null>(null);

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const [decoded, exif] = await Promise.all([decodeImageBytes(bytes, name), parseImageExif(bytes)]);
    const stats = computeImageHistograms(decoded.imageData);
    setSource(decoded.imageData);
    setHists(stats);
    setMeta(exif);
    setFileLabel(name);
    setProbe(null);
    setLineFrom(null);
    setLineTo(null);
    setProfile(null);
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

  const clear = useCallback(() => {
    setSource(null);
    setHists(null);
    setMeta(null);
    setFileLabel(null);
    setProbe(null);
    setLineFrom(null);
    setLineTo(null);
    setProfile(null);
    setProfileMode(false);
    setStatus("选择图片开始");
  }, []);

  const onLineChange = useCallback(
    (from: ImagePoint | null, to: ImagePoint | null) => {
      setLineFrom(from);
      setLineTo(to);
      if (source && from && to) {
        const next = computeGrayLineProfile(source, from.x, from.y, to.x, to.y);
        setProfile(next);
        setStatus(
          `剖面 (${from.x},${from.y})→(${to.x},${to.y}) · ${next.samples.length} 点 · ${next.lengthPx.toFixed(1)} px`,
        );
      } else {
        setProfile(null);
      }
    },
    [source],
  );

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="直方图分析"
        lead="查看图像 R/G/B 与灰度通道分布，悬停读 RGB/HSV，可选灰度线剖面。灰度图将仅突出灰度直方图。来自 OpenCV Debug 工具箱。"
        actions={
          <Button type="button" variant="outline" size="sm" disabled={!source} onClick={clear}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            清除
          </Button>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(16rem,20rem)_1fr]">
        <div className="flex h-fit flex-col gap-4">
          <Card>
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
              <div className="flex items-center justify-between gap-2">
                <Label className="text-muted-foreground text-xs">像素检查</Label>
                <Button
                  type="button"
                  size="sm"
                  variant={profileMode ? "default" : "outline"}
                  className="h-7"
                  disabled={!source}
                  onClick={() => {
                    setProfileMode((v) => !v);
                    if (profileMode) {
                      setLineFrom(null);
                      setLineTo(null);
                      setProfile(null);
                    }
                  }}
                >
                  <Crosshair className="mr-1 h-3.5 w-3.5" />
                  {profileMode ? "剖面中" : "线剖面"}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">{status}</p>
              {source ? (
                <ProfilerPreview
                  source={source}
                  profileMode={profileMode}
                  lineFrom={lineFrom}
                  lineTo={lineTo}
                  onHover={setProbe}
                  onLineChange={onLineChange}
                />
              ) : (
                <div className="border-border/60 bg-muted/15 text-muted-foreground flex min-h-[12rem] items-center justify-center rounded-lg border text-sm">
                  原图预览
                </div>
              )}
              {probe ? (
                <div className="border-border/60 grid grid-cols-2 gap-x-3 gap-y-1 rounded-md border px-2.5 py-2 text-xs tabular-nums">
                  <MetaRow label="位置" value={`(${probe.x}, ${probe.y})`} />
                  <MetaRow label="Gray" value={String(probe.gray)} />
                  <MetaRow label="RGB" value={`${probe.r}, ${probe.g}, ${probe.b}`} />
                  <MetaRow label="HSV" value={`${probe.h}, ${probe.s}, ${probe.v}`} />
                </div>
              ) : (
                <p className="text-muted-foreground text-xs">
                  悬停预览读取 RGB / HSV；开启线剖面后拖拽或点两点采样灰度。
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">元数据</CardTitle>
            </CardHeader>
            <CardContent>
              <ImageMetaPanel fileLabel={fileLabel} source={source} meta={meta} />
            </CardContent>
          </Card>
        </div>

        <div className="flex min-h-0 flex-col gap-4">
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

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">灰度剖面</CardTitle>
            </CardHeader>
            <CardContent>
              {profile ? (
                <div className="flex flex-col gap-2">
                  <ProfileChart profile={profile} />
                  <p className="text-muted-foreground text-xs tabular-nums">
                    ({profile.from.x},{profile.from.y}) → ({profile.to.x},{profile.to.y}) · 长度{" "}
                    {profile.lengthPx.toFixed(1)} px · {profile.samples.length} 采样
                  </p>
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">开启「线剖面」后在预览上拖拽或点击两点</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
