import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  DEFAULT_OUTPUT_SIZE,
  defaultInsetQuad,
  defaultOutputSize,
  parsePerspectiveWarpJson,
  runPerspectiveWarp,
  serializePerspectiveWarpParams,
  validateOutputSize,
  validateQuadPoints,
  type Point,
} from "@/lib/perspective-warp";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { base64ToUint8Array } from "@/lib/base64";
import { downscaleImageData } from "@/lib/visual/preview-perf";
import { useDebouncedValue } from "@/lib/visual/use-debounced-value";

const HANDLE_LABELS = ["左上", "右上", "右下", "左下"] as const;

function SizeRow({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-primary h-1.5 w-full"
        aria-label={label}
      />
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="border-border bg-background h-7 w-full rounded border px-1 text-right text-xs tabular-nums"
        aria-label={`${label}数值`}
      />
    </label>
  );
}

function fitContain(imgW: number, imgH: number, boxW: number, boxH: number) {
  const scale = Math.min(boxW / imgW, boxH / imgH, 1);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const offsetX = (boxW - drawW) / 2;
  const offsetY = (boxH - drawH) / 2;
  return { scale, offsetX, offsetY, drawW, drawH };
}

function SourceQuadCanvas({
  imageData,
  points,
  onPointsChange,
}: {
  imageData: ImageData;
  points: Point[];
  onPointsChange: (next: Point[]) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<number | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // Height must NOT follow clientHeight — canvas size feeding back into RO causes infinite growth.
    const measure = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.min(420, Math.max(240, Math.round(w * 0.72)));
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const off = document.createElement("canvas");
    off.width = imageData.width;
    off.height = imageData.height;
    off.getContext("2d")?.putImageData(imageData, 0, 0);
    sourceCanvasRef.current = off;
  }, [imageData]);

  const layout = useMemo(
    () => fitContain(imageData.width, imageData.height, Math.max(1, box.w), Math.max(1, box.h)),
    [imageData.width, imageData.height, box.w, box.h],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const off = sourceCanvasRef.current;
    if (!canvas || !off || box.w < 1 || box.h < 1) return;
    if (canvas.width !== box.w || canvas.height !== box.h) {
      canvas.width = box.w;
      canvas.height = box.h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, box.w, box.h);
    ctx.fillStyle = "rgba(0,0,0,0.04)";
    ctx.fillRect(0, 0, box.w, box.h);
    ctx.drawImage(off, layout.offsetX, layout.offsetY, layout.drawW, layout.drawH);

    const toScreen = (p: Point) => ({
      x: layout.offsetX + p.x * layout.scale,
      y: layout.offsetY + p.y * layout.scale,
    });

    const screenPts = points.map(toScreen);

    ctx.strokeStyle = "rgba(59,130,246,0.95)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(screenPts[0]!.x, screenPts[0]!.y);
    for (let i = 1; i < 4; i++) ctx.lineTo(screenPts[i]!.x, screenPts[i]!.y);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.strokeStyle = "rgba(37,99,235,1)";
    for (let i = 0; i < 4; i++) {
      const sp = screenPts[i]!;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }, [imageData, points, layout, box.w, box.h]);

  const screenToImage = useCallback(
    (sx: number, sy: number): Point => ({
      x: Math.max(0, Math.min(imageData.width, (sx - layout.offsetX) / layout.scale)),
      y: Math.max(0, Math.min(imageData.height, (sy - layout.offsetY) / layout.scale)),
    }),
    [imageData.width, imageData.height, layout.offsetX, layout.offsetY, layout.scale],
  );

  const hitHandle = useCallback(
    (sx: number, sy: number): number | null => {
      for (let i = 0; i < 4; i++) {
        const p = points[i]!;
        const px = layout.offsetX + p.x * layout.scale;
        const py = layout.offsetY + p.y * layout.scale;
        if (Math.hypot(sx - px, sy - py) <= 12) return i;
      }
      return null;
    },
    [points, layout.offsetX, layout.offsetY, layout.scale],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const hit = hitHandle(sx, sy);
    if (hit == null) return;
    dragRef.current = hit;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current == null) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const imgPt = screenToImage(sx, sy);
    const next = points.map((p, i) => (i === dragRef.current ? imgPt : p));
    onPointsChange(next);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current != null) {
      dragRef.current = null;
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div ref={wrapRef} className="relative w-full shrink-0 overflow-hidden">
      <canvas
        ref={canvasRef}
        width={Math.max(1, box.w)}
        height={Math.max(1, box.h)}
        style={{ width: box.w || "100%", height: box.h || 280 }}
        className="border-border/60 bg-muted/15 block max-w-full cursor-crosshair rounded-lg border shadow-sm"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      />
      <p className="text-muted-foreground mt-2 text-xs">拖拽四角手柄调整透视区域（顺序：左上 → 右上 → 右下 → 左下）</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {HANDLE_LABELS.map((label, i) => (
          <span key={label} className="text-muted-foreground text-[10px] tabular-nums">
            {label}: {Math.round(points[i]!.x)},{Math.round(points[i]!.y)}
          </span>
        ))}
      </div>
    </div>
  );
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function PerspectiveWarpPage() {
  const [source, setSource] = useState<ImageData | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [outW, setOutW] = useState<number>(DEFAULT_OUTPUT_SIZE.width);
  const [outH, setOutH] = useState<number>(DEFAULT_OUTPUT_SIZE.height);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useState("选择图片开始");

  const debouncedPoints = useDebouncedValue(points, 60);
  const debouncedOutW = useDebouncedValue(outW, 60);
  const debouncedOutH = useDebouncedValue(outH, 60);

  const previewPack = useMemo(() => {
    if (!source) return null;
    return downscaleImageData(source, 960);
  }, [source]);

  const warpedPreview = useMemo(() => {
    if (!previewPack || debouncedPoints.length !== 4) return null;
    const { image, scale } = previewPack;
    const scaledPoints = debouncedPoints.map((p) => ({ x: p.x * scale, y: p.y * scale }));
    const pw = Math.max(64, Math.round(debouncedOutW * scale));
    const ph = Math.max(64, Math.round(debouncedOutH * scale));
    const quadErr = validateQuadPoints(scaledPoints, image.width, image.height);
    const sizeErr = validateOutputSize(pw, ph);
    if (quadErr || sizeErr) return null;
    try {
      return runPerspectiveWarp(image, { points: scaledPoints, outW: pw, outH: ph });
    } catch {
      return null;
    }
  }, [previewPack, debouncedPoints, debouncedOutW, debouncedOutH]);

  const canExport = useMemo(() => {
    if (!source || points.length !== 4) return false;
    return !validateQuadPoints(points, source.width, source.height) && !validateOutputSize(outW, outH);
  }, [source, points, outW, outH]);

  useEffect(() => {
    if (!source) {
      setStatus("选择图片开始");
      return;
    }
    const quadErr = validateQuadPoints(points, source.width, source.height);
    const sizeErr = validateOutputSize(outW, outH);
    if (quadErr) setStatus(quadErr);
    else if (sizeErr) setStatus(sizeErr);
    else if (warpedPreview) setStatus(`已矫正预览 · 输出 ${outW}×${outH}（导出全分辨率）`);
    else setStatus("无法生成预览");
  }, [source, points, outW, outH, warpedPreview]);

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    const quad = defaultInsetQuad(decoded.imageData.width, decoded.imageData.height);
    const size = defaultOutputSize(quad);
    setSource(decoded.imageData);
    setPoints(quad);
    setOutW(size.width);
    setOutH(size.height);
    setFileLabel(name);
    setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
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

  const resetQuad = useCallback(() => {
    if (!source) return;
    const quad = defaultInsetQuad(source.width, source.height);
    setPoints(quad);
    const size = defaultOutputSize(quad);
    setOutW(size.width);
    setOutH(size.height);
  }, [source]);

  const exportPng = useCallback(async () => {
    if (!source || !canExport) return;
    try {
      const full = runPerspectiveWarp(source, { points, outW, outH });
      const bytes = await imageDataToPngBytes(full);
      const name = `${(fileLabel || "warp").replace(/\.[^.]+$/, "")}-perspective.png`;
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["png"]);
        if (!savePath) return;
        await api.writeBase64ToFile(bytesToBase64(bytes), savePath.includes(".") ? savePath : `${savePath}.png`);
        notifyOperationSuccess("已保存", name);
      } else {
        downloadBytes(bytes, "image/png", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [source, canExport, points, outW, outH, fileLabel]);

  const exportJson = useCallback(async () => {
    const text = serializePerspectiveWarpParams({ points, outW, outH });
    const name = "perspective-warp.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("参数已保存");
      } else {
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [points, outW, outH]);

  const importJson = useCallback(async () => {
    try {
      if (isTauriRuntime()) {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (!picked) return;
        const path = resolvePath(picked);
        await api.syncFileReadAllowlist(path);
        const text = await api.readFileAsText(path);
        const parsed = parsePerspectiveWarpJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 points[4]、outW、outH");
          return;
        }
        setPoints(parsed.points);
        setOutW(parsed.outW);
        setOutH(parsed.outH);
        notifyOperationSuccess("已载入参数");
        return;
      }
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const parsed = parsePerspectiveWarpJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 points[4]、outW、outH");
            return;
          }
          setPoints(parsed.points);
          setOutW(parsed.outW);
          setOutH(parsed.outH);
          notifyOperationSuccess("已载入参数");
        } catch (e) {
          notifyOperationError("读取失败", e);
        }
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, []);

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="透视矫正"
        lead="在源图上标记四角，将倾斜区域矫正为矩形输出。支持参数 JSON 往返与 PNG 导出。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={resetQuad}>
              重置角点
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void importJson()}>
              导入 JSON
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => void exportJson()}>
              导出 JSON
            </Button>
            <Button type="button" size="sm" disabled={!canExport} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出 PNG
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与输出</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <VisualImageDropzone
              active={dropActive}
              hasImage={!!source}
              label={fileLabel}
              useNativePicker={isTauriRuntime()}
              onNativePick={() => void pickNative()}
              onDragState={setDropActive}
              onFiles={(f) => void loadFiles(f)}
            />
            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">输出尺寸</Label>
              <SizeRow label="宽度" value={outW} min={64} max={4096} onChange={setOutW} />
              <SizeRow label="高度" value={outH} min={64} max={4096} onChange={setOutH} />
            </div>
            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">源图与角点</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              {source ? (
                <SourceQuadCanvas imageData={source} points={points} onPointsChange={setPoints} />
              ) : (
                <VisualCanvasPreview imageData={null} emptyText="加载图片后在此调整四角" />
              )}
            </CardContent>
          </Card>

          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">矫正预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={warpedPreview} emptyText="调整角点后显示矫正结果" />
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
