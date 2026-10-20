import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  HueHistChart,
  ImageDataThumb,
  PaletteRow,
  ProjectionCharts,
  QualityMetrics,
  RoiHistChart,
  StatsSummaryPanel,
} from "@/components/visual/AnalyticsPanels";
import { HistogramCharts, ProfileLineChart } from "@/components/visual/HistogramCharts";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useDeferredImagePreview } from "@/hooks/useDeferredImagePreview";
import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { cropImage } from "@/lib/cv-bench";
import {
  clampRoi,
  computeAxisProjections,
  computeHsHeatmap,
  computeHueHistogram,
  computeImageStats,
  computeLaplacianHeatmap,
  computeLaplacianVariance,
  computeLocalContrastMap,
  computeMagnitudeSpectrumImage,
  computeRoiGrayHistogram,
  defaultRoi,
  estimateNoise,
  extractPalette,
  hsHeatmapToImage,
  type ImageStatsSummary,
  type RoiRect,
} from "@/lib/image-analytics";
import { parseImageExif, resolveImageSize, type ImageExifMeta } from "@/lib/image-exif";
import {
  buildImageHistOpenCvScript,
  computeGrayLineProfile,
  computeImageHistograms,
  extractMagnifierPatch,
  sampleSourceAt,
  type GrayLineProfile,
  type ImageHistograms,
  type ImagePoint,
  type PixelProbe,
} from "@/lib/image-hist";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { decodeImageBytes } from "@/lib/visual/image-io";
import { Crosshair, FileCode, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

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

const ANALYTICS_TABS = [
  { value: "histogram", label: "直方图" },
  { value: "stats", label: "统计摘要" },
  { value: "profile", label: "线剖面" },
  { value: "project", label: "投影/ROI" },
  { value: "color", label: "色彩" },
  { value: "spectrum", label: "频域" },
  { value: "quality", label: "质量" },
  { value: "meta", label: "元数据" },
] as const;

function rectFromCorners(from: ImagePoint, to: ImagePoint): RoiRect {
  const x = Math.min(from.x, to.x);
  const y = Math.min(from.y, to.y);
  return {
    x,
    y,
    width: Math.abs(to.x - from.x) + 1,
    height: Math.abs(to.y - from.y) + 1,
  };
}

function drawRoiRect(ctx: CanvasRenderingContext2D, roi: RoiRect, imgW: number, dashed = false) {
  if (roi.width <= 0 || roi.height <= 0) return;
  ctx.strokeStyle = "rgba(34,197,94,0.95)";
  ctx.lineWidth = Math.max(1, imgW / 400);
  if (dashed) ctx.setLineDash([4, 4]);
  ctx.strokeRect(roi.x + 0.5, roi.y + 0.5, roi.width, roi.height);
  ctx.setLineDash([]);
}

function ProfilerPreview({
  source,
  profileMode,
  roiMode,
  roi,
  roiDragPreview,
  onRoiChange,
  lineFrom,
  lineTo,
  onHover,
  onLineChange,
  onRoiDragPreview,
}: {
  source: ImageData;
  profileMode: boolean;
  roiMode: boolean;
  roi: RoiRect | null;
  roiDragPreview: RoiRect | null;
  onRoiChange: (r: RoiRect) => void;
  lineFrom: ImagePoint | null;
  lineTo: ImagePoint | null;
  onHover: (probe: PixelProbe | null) => void;
  onLineChange: (from: ImagePoint | null, to: ImagePoint | null) => void;
  onRoiDragPreview: (r: RoiRect | null) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const magRef = useRef<HTMLCanvasElement>(null);
  const profileDragRef = useRef<{
    active: boolean;
    from: ImagePoint | null;
    moved: boolean;
    startClient: { x: number; y: number } | null;
  }>({ active: false, from: null, moved: false, startClient: null });
  const roiDragRef = useRef<{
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

    if (roi) drawRoiRect(ctx, roi, source.width);
    if (roiDragPreview) drawRoiRect(ctx, roiDragPreview, source.width, true);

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
  }, [source, lineFrom, lineTo, roi, roiDragPreview]);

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

    if (roiMode && roiDragRef.current.active && roiDragRef.current.from && roiDragRef.current.startClient) {
      const dist = Math.hypot(
        e.clientX - roiDragRef.current.startClient.x,
        e.clientY - roiDragRef.current.startClient.y,
      );
      if (dist > 4) roiDragRef.current.moved = true;
      if (roiDragRef.current.moved) {
        const to = resolvePoint(e.clientX, e.clientY);
        if (to) {
          onRoiDragPreview(clampRoi(rectFromCorners(roiDragRef.current.from, to), source.width, source.height));
        }
      }
      return;
    }

    if (
      profileMode &&
      profileDragRef.current.active &&
      profileDragRef.current.from &&
      profileDragRef.current.startClient
    ) {
      const dist = Math.hypot(
        e.clientX - profileDragRef.current.startClient.x,
        e.clientY - profileDragRef.current.startClient.y,
      );
      if (dist > 4) profileDragRef.current.moved = true;
      if (profileDragRef.current.moved) {
        const to = resolvePoint(e.clientX, e.clientY);
        if (to) onLineChange(profileDragRef.current.from, to);
      }
    }
  };

  const onPointerLeave = () => {
    onHover(null);
    paintMagnifier(null);
    setMagPos(null);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pt = resolvePoint(e.clientX, e.clientY);
    if (!pt) return;

    if (roiMode) {
      e.currentTarget.setPointerCapture?.(e.pointerId);
      roiDragRef.current = {
        active: true,
        from: pt,
        moved: false,
        startClient: { x: e.clientX, y: e.clientY },
      };
      onRoiDragPreview(clampRoi(rectFromCorners(pt, pt), source.width, source.height));
      return;
    }

    if (!profileMode) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    profileDragRef.current = {
      active: true,
      from: pt,
      moved: false,
      startClient: { x: e.clientX, y: e.clientY },
    };
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (roiMode && roiDragRef.current.active) {
      const from = roiDragRef.current.from;
      const moved = roiDragRef.current.moved;
      roiDragRef.current = { active: false, from: null, moved: false, startClient: null };
      onRoiDragPreview(null);
      if (from && moved) {
        const end = resolvePoint(e.clientX, e.clientY) ?? from;
        onRoiChange(clampRoi(rectFromCorners(from, end), source.width, source.height));
      }
      return;
    }

    if (!profileMode || !profileDragRef.current.active) return;
    const start = profileDragRef.current.from;
    const moved = profileDragRef.current.moved;
    profileDragRef.current = { active: false, from: null, moved: false, startClient: null };
    if (!start) return;
    const end = resolvePoint(e.clientX, e.clientY) ?? start;
    if (moved) {
      onLineChange(start, end);
      return;
    }
    if (!lineFrom || lineTo) {
      onLineChange(start, null);
    } else {
      onLineChange(lineFrom, end);
    }
  };

  const surfaceLabel = roiMode
    ? "图像预览：拖拽绘制 ROI 矩形"
    : profileMode
      ? "图像预览：拖拽或点击两点采样灰度线剖面"
      : "图像预览：悬停读取像素 RGB / HSV";

  return (
    <div
      ref={wrapRef}
      role="img"
      aria-label={surfaceLabel}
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

export function RoiInputs({
  roi,
  source,
  onChange,
}: {
  roi: RoiRect;
  source: ImageData;
  onChange: (r: RoiRect) => void;
}) {
  const roiValues = { x: String(roi.x), y: String(roi.y), width: String(roi.width), height: String(roi.height) };
  const [draftState, setDraftState] = useState(() => ({ committed: { ...roi }, values: roiValues }));
  if (
    draftState.committed.x !== roi.x ||
    draftState.committed.y !== roi.y ||
    draftState.committed.width !== roi.width ||
    draftState.committed.height !== roi.height
  ) {
    setDraftState({ committed: { ...roi }, values: roiValues });
  }
  const drafts = draftState.values;

  const setField = (field: keyof RoiRect, raw: string) => {
    setDraftState((current) => ({ ...current, values: { ...current.values, [field]: raw } }));
    if (raw.trim() === "" || raw === "-") return;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n)) return;
    onChange(clampRoi({ ...roi, [field]: n }, source.width, source.height));
  };

  return (
    <div className="responsive-metrics">
      {(
        [
          { key: "x", label: "左上 X（像素）", max: source.width },
          { key: "y", label: "左上 Y（像素）", max: source.height },
          { key: "width", label: "宽度（像素）", max: source.width - roi.x },
          { key: "height", label: "高度（像素）", max: source.height - roi.y },
        ] as const
      ).map(({ key, label, max }) => {
        const id = `analytics-roi-${key}`;
        return (
          <div key={key} className="flex flex-col gap-1">
            <Label htmlFor={id} className="text-muted-foreground text-xs">
              {label}
            </Label>
            <Input
              id={id}
              type="number"
              min={0}
              max={max}
              step={1}
              className="h-8 tabular-nums"
              value={drafts[key]}
              onChange={(e) => setField(key, e.target.value)}
            />
          </div>
        );
      })}
    </div>
  );
}

export function ProfileCoordinateInputs({
  source,
  onLineChange,
}: {
  source: ImageData;
  onLineChange: (from: ImagePoint, to: ImagePoint) => void;
}) {
  const [coordinates, setCoordinates] = useState({ x1: "0", y1: "0", x2: "0", y2: "0" });
  const fields = [
    { key: "x1", label: "起点 X", max: source.width - 1 },
    { key: "y1", label: "起点 Y", max: source.height - 1 },
    { key: "x2", label: "终点 X", max: source.width - 1 },
    { key: "y2", label: "终点 Y", max: source.height - 1 },
  ] as const;
  const point = (x: string, y: string): ImagePoint => ({
    x: Math.min(source.width - 1, Math.max(0, Number.parseInt(x, 10) || 0)),
    y: Math.min(source.height - 1, Math.max(0, Number.parseInt(y, 10) || 0)),
  });

  return (
    <div role="group" aria-label="线剖面坐标" className="space-y-2">
      <div className="responsive-metrics gap-2">
        {fields.map(({ key, label, max }) => (
          <div key={key} className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`analytics-profile-${key}`} className="text-muted-foreground text-xs">
              {label}
            </Label>
            <Input
              id={`analytics-profile-${key}`}
              type="number"
              min={0}
              max={max}
              step={1}
              inputMode="numeric"
              className="h-8 tabular-nums"
              value={coordinates[key]}
              onChange={(event) => setCoordinates((current) => ({ ...current, [key]: event.target.value }))}
            />
          </div>
        ))}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => onLineChange(point(coordinates.x1, coordinates.y1), point(coordinates.x2, coordinates.y2))}
      >
        按坐标计算剖面
      </Button>
    </div>
  );
}

export default function AnalyticsLabPage() {
  const [source, setSource] = useVisualState<ImageData | null>("analytics", "source", null);
  const [hists, setHists] = useVisualState<ImageHistograms | null>("analytics", "hists", null);
  const [imageStats, setImageStats] = useVisualState<ImageStatsSummary | null>("analytics", "imageStats", null);
  const [meta, setMeta] = useVisualState<ImageExifMeta | null>("analytics", "meta", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("analytics", "fileLabel", null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("analytics", "status", "");
  const [probe, setProbe] = useVisualState<PixelProbe | null>("analytics", "probe", null);
  const [profileMode, setProfileMode] = useVisualState("analytics", "profileMode", false);
  const [lineFrom, setLineFrom] = useVisualState<ImagePoint | null>("analytics", "lineFrom", null);
  const [lineTo, setLineTo] = useVisualState<ImagePoint | null>("analytics", "lineTo", null);
  const [profile, setProfile] = useVisualState<GrayLineProfile | null>("analytics", "profile", null);
  const [roi, setRoi] = useVisualState<RoiRect | null>("analytics", "roi", null);
  const [roiDragPreview, setRoiDragPreview] = useState<RoiRect | null>(null);
  const [activeTab, setActiveTab] = useVisualState("analytics", "activeTab", "histogram");

  const roiMode = activeTab === "project";
  const effectiveProfileMode = activeTab === "profile" || (profileMode && !roiMode);

  // Heavy packs run only on the active tab — loading used to kick off FFT/quality/color
  // all at once on the main thread and freeze the UI.
  const deferOpts = { clearOnDisable: false as const, debounceMs: 80 };

  const { result: projectPack, computing: projectComputing } = useDeferredImagePreview(
    () => {
      if (!source || !roi) return null;
      return {
        projections: computeAxisProjections(source),
        roiHist: computeRoiGrayHistogram(source, roi),
      };
    },
    [source, roi],
    { ...deferOpts, enabled: !!source && !!roi && activeTab === "project" },
  );

  const { result: colorPack, computing: colorComputing } = useDeferredImagePreview(
    () => {
      if (!source) return null;
      const heatmap = computeHsHeatmap(source);
      return {
        hue: computeHueHistogram(source),
        hsImage: hsHeatmapToImage(heatmap),
        palette: extractPalette(source),
      };
    },
    [source],
    { ...deferOpts, enabled: !!source && activeTab === "color" },
  );

  const { result: spectrumImage, computing: spectrumComputing } = useDeferredImagePreview(
    () => (source ? computeMagnitudeSpectrumImage(source) : null),
    [source],
    { ...deferOpts, enabled: !!source && activeTab === "spectrum" },
  );

  const { result: qualityPack, computing: qualityComputing } = useDeferredImagePreview(
    () => {
      if (!source) return null;
      return {
        noise: estimateNoise(source),
        lapVar: computeLaplacianVariance(source),
        lapHeat: computeLaplacianHeatmap(source),
        contrastMap: computeLocalContrastMap(source),
      };
    },
    [source],
    { ...deferOpts, enabled: !!source && activeTab === "quality" },
  );

  const { result: histPack, computing: histComputing } = useDeferredImagePreview(
    () => {
      if (!source) return null;
      return {
        hists: computeImageHistograms(source),
        stats: computeImageStats(source),
      };
    },
    [source],
    {
      ...deferOpts,
      enabled: !!source && (activeTab === "histogram" || activeTab === "stats" || activeTab === "quality"),
    },
  );

  useEffect(() => {
    if (!histPack) return;
    setHists(histPack.hists);
    setImageStats(histPack.stats);
  }, [histPack, setHists, setImageStats]);

  useVisualWorkbench({
    toolId: "analytics",
    params: { roi, activeTab },
    inputs: [
      {
        id: "source",
        label: "分析图像",
        accept: ["image", "binary-mask", "alpha-mask"],
        receive: (asset) => {
          cancelLoad();
          setSource(asset.image);
          setFileLabel(asset.label);
          setMeta(null);
          setHists(null);
          setImageStats(null);
          setRoi(defaultRoi(asset.image));
          setProbe(null);
          setLineFrom(null);
          setLineTo(null);
          setProfile(null);
          setRoiDragPreview(null);
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel || "分析原图", kind: "image", image: source },
      ...(source && roi
        ? [
            {
              id: "roi",
              label: "当前 ROI 图像",
              kind: "image" as const,
              prepare: async () => cropImage(source, roi.x, roi.y, roi.width, roi.height),
            },
          ]
        : []),
      { id: "spectrum", label: "频谱图", kind: "image", image: activeTab === "spectrum" ? spectrumImage : null },
    ],
  });

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const [decoded, exif] = await Promise.all([decodeImageBytes(bytes, name, signal), parseImageExif(bytes)]);
      signal.throwIfAborted();
      const img = decoded.imageData;
      // Paint UI first; hist/stats/FFT/etc. run deferred by active tab only.
      setSource(img);
      setHists(null);
      setImageStats(null);
      setRoi(defaultRoi(img));
      setMeta(exif);
      setFileLabel(name);
      setProbe(null);
      setLineFrom(null);
      setLineTo(null);
      setProfile(null);
      setRoiDragPreview(null);
      setStatus(`已加载 · ${name} · ${img.width}×${img.height}`);
    },
    [
      setFileLabel,
      setHists,
      setImageStats,
      setLineFrom,
      setLineTo,
      setMeta,
      setProbe,
      setProfile,
      setRoi,
      setSource,
      setStatus,
    ],
  );

  const { loadFiles, pickNative, cancelLoad } = useVisualFileInput(loadBytes);

  const clear = useCallback(() => {
    cancelLoad();
    setSource(null);
    setHists(null);
    setImageStats(null);
    setMeta(null);
    setFileLabel(null);
    setProbe(null);
    setLineFrom(null);
    setLineTo(null);
    setProfile(null);
    setRoi(null);
    setRoiDragPreview(null);
    setProfileMode(false);
    setStatus("");
  }, [
    cancelLoad,
    setFileLabel,
    setHists,
    setImageStats,
    setLineFrom,
    setLineTo,
    setMeta,
    setProbe,
    setProfile,
    setProfileMode,
    setRoi,
    setSource,
    setStatus,
  ]);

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
    [setLineFrom, setLineTo, setProfile, setStatus, source],
  );

  const toggleProfileMode = useCallback(() => {
    setProfileMode((v) => {
      if (v) {
        setLineFrom(null);
        setLineTo(null);
        setProfile(null);
      }
      return !v;
    });
    setActiveTab("profile");
  }, [setActiveTab, setLineFrom, setLineTo, setProfile, setProfileMode]);

  const handleTabChange = useCallback(
    (value: string) => {
      setActiveTab(value);
      setRoiDragPreview(null);
      if (value === "profile" && source) {
        setProfileMode(true);
      } else if (value !== "profile") {
        setProfileMode(false);
      }
    },
    [setActiveTab, setProfileMode, source],
  );

  const updateRoi = useCallback(
    (next: RoiRect) => {
      if (!source) return;
      setRoi(clampRoi(next, source.width, source.height));
    },
    [setRoi, source],
  );

  const computingHint =
    histComputing || projectComputing || colorComputing || spectrumComputing || qualityComputing
      ? " · 分析计算中…"
      : "";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="分析学实验室"
        className="mb-4"
        underline={false}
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
              onClick={() => void exportOpenCvScript("image-hist-opencv.py", buildImageHistOpenCvScript())}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
          </div>
        }
      />

      <VisualWorkbench storageKey="AnalyticsLab">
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
                  variant={effectiveProfileMode ? "default" : "outline"}
                  className="h-8"
                  disabled={!source}
                  aria-pressed={effectiveProfileMode}
                  onClick={toggleProfileMode}
                >
                  <Crosshair className="mr-1 h-3.5 w-3.5" />
                  {effectiveProfileMode ? "剖面中" : "线剖面"}
                </Button>
              </div>
              <p role="status" aria-live="polite" className="text-muted-foreground text-xs">
                {status}
                {computingHint}
              </p>
              {source && effectiveProfileMode ? (
                <ProfileCoordinateInputs source={source} onLineChange={onLineChange} />
              ) : null}
              {source ? (
                <ProfilerPreview
                  source={source}
                  profileMode={effectiveProfileMode}
                  roiMode={roiMode}
                  roi={roi}
                  roiDragPreview={roiDragPreview}
                  onRoiChange={updateRoi}
                  onRoiDragPreview={setRoiDragPreview}
                  lineFrom={lineFrom}
                  lineTo={lineTo}
                  onHover={setProbe}
                  onLineChange={onLineChange}
                />
              ) : (
                <div className="border-border/60 bg-muted/15 text-muted-foreground flex min-h-[12rem] items-center justify-center rounded-lg border text-sm">
                  加载图片后显示原图预览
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
                  {roiMode
                    ? "在预览上拖拽绘制 ROI 矩形（绿色）；亦可用右侧数值输入。"
                    : "悬停预览读取 RGB / HSV；线剖面页拖拽或点两点采样灰度。"}
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={handleTabChange} className="flex min-h-0 flex-col">
          <TabsList aria-label="分析视图">
            {ANALYTICS_TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="histogram" className="mt-4 min-h-0 flex-1">
            <Card className="min-h-0">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">通道分布</CardTitle>
              </CardHeader>
              <CardContent>
                <HistogramCharts hists={hists} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="stats" className="mt-4 min-h-0 flex-1">
            <Card className="min-h-0">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">统计摘要</CardTitle>
              </CardHeader>
              <CardContent>
                <StatsSummaryPanel stats={imageStats} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="profile" className="mt-4 min-h-0 flex-1">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">灰度线剖面</CardTitle>
              </CardHeader>
              <CardContent>
                {profile ? (
                  <div className="flex flex-col gap-3">
                    <ProfileLineChart samples={profile.samples} />
                    <p className="text-muted-foreground text-xs tabular-nums">
                      ({profile.from.x},{profile.from.y}) → ({profile.to.x},{profile.to.y}) · 长度{" "}
                      {profile.lengthPx.toFixed(1)} px · {profile.samples.length} 采样
                    </p>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">在左侧预览上拖拽，或依次点击两点采样灰度线剖面。</p>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="project" className="mt-4 min-h-0 flex-1">
            <div className="flex flex-col gap-4">
              {source && roi ? (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">ROI 区域</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <RoiInputs roi={roi} source={source} onChange={updateRoi} />
                  </CardContent>
                </Card>
              ) : null}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">轴投影</CardTitle>
                </CardHeader>
                <CardContent>
                  <ProjectionCharts projections={projectPack?.projections ?? null} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">ROI 灰度直方图</CardTitle>
                </CardHeader>
                <CardContent>
                  <RoiHistChart bins={projectPack?.roiHist ?? null} />
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="color" className="mt-4 min-h-0 flex-1">
            <div className="flex flex-col gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">色相分布</CardTitle>
                </CardHeader>
                <CardContent>
                  <HueHistChart hue={colorPack?.hue ?? null} />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">H–S 热力图</CardTitle>
                </CardHeader>
                <CardContent>
                  <ImageDataThumb image={colorPack?.hsImage ?? null} label="加载图片后显示 H–S 分布热力图" />
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">主色板</CardTitle>
                </CardHeader>
                <CardContent>
                  <PaletteRow palette={colorPack?.palette ?? []} loaded={!!source} />
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="spectrum" className="mt-4 min-h-0 flex-1">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">幅度谱（FFT）</CardTitle>
              </CardHeader>
              <CardContent>
                <ImageDataThumb image={spectrumImage} label="加载图片后显示频域幅度谱" />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="quality" className="mt-4 min-h-0 flex-1">
            <div className="flex flex-col gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">质量指标</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  <QualityMetrics noise={qualityPack?.noise ?? null} lapVar={qualityPack?.lapVar ?? null} />
                  {imageStats ? (
                    <p className="text-muted-foreground border-border/60 border-t pt-2 text-xs tabular-nums">
                      灰度熵 {imageStats.entropyGray.toFixed(2)} bit
                    </p>
                  ) : null}
                </CardContent>
              </Card>
              <div className="responsive-panels">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">Laplacian 热力图</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ImageDataThumb image={qualityPack?.lapHeat ?? null} label="加载图片后显示 Laplacian 响应" />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">局部对比度</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ImageDataThumb image={qualityPack?.contrastMap ?? null} label="加载图片后显示局部对比度图" />
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="meta" className="mt-4 min-h-0 flex-1">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">文件与 EXIF</CardTitle>
              </CardHeader>
              <CardContent>
                <ImageMetaPanel fileLabel={fileLabel} source={source} meta={meta} />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </VisualWorkbench>
    </PageShell>
  );
}
