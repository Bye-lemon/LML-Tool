import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { GeometrySampling } from "@/lib/visual/geometry-sampling";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  DEFAULT_OUTPUT_SIZE,
  buildPerspectiveWarpOpenCvScript,
  defaultInsetQuad,
  defaultOutputSize,
  parsePerspectiveWarpJson,
  runPerspectiveWarp,
  validateOutputSize,
  validateQuadPoints,
  type Point,
} from "@/lib/perspective-warp";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { downloadEnvelopeJson, makeEnvelope, parseEnvelope, prepareEnvelopeSave } from "@/lib/visual/export-schema";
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

const PERSPECTIVE_WARP_TOOL_ID = "perspective-warp";

const HANDLE_LABELS = ["左上", "右上", "右下", "左下"] as const;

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
  const dragRef = useRef<number | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const applySize = (width: number, height: number) => {
      const w = Math.max(1, Math.floor(width));
      const h = Math.max(280, Math.floor(height));
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      applySize(rect.width, rect.height);
    });
    ro.observe(el);
    applySize(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(
    () => fitContain(imageData.width, imageData.height, Math.max(1, box.w), Math.max(1, box.h)),
    [imageData.width, imageData.height, box.w, box.h],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || box.w < 1 || box.h < 1) return;
    canvas.width = box.w;
    canvas.height = box.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, box.w, box.h);
    ctx.fillStyle = "rgba(0,0,0,0.04)";
    ctx.fillRect(0, 0, box.w, box.h);

    const off = document.createElement("canvas");
    off.width = imageData.width;
    off.height = imageData.height;
    off.getContext("2d")?.putImageData(imageData, 0, 0);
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
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Measure only the canvas host — keep captions outside to avoid ResizeObserver height feedback. */}
      <div ref={wrapRef} className="relative min-h-[18rem] flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          className="border-border/60 bg-muted/15 block h-full max-h-full w-full max-w-full cursor-crosshair rounded-lg border shadow-sm"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerUp}
        />
      </div>
      <p className="text-muted-foreground mt-2 shrink-0 text-xs">
        拖拽四角手柄调整透视区域（顺序：左上 → 右上 → 右下 → 左下）
      </p>
      <div className="mt-1 flex shrink-0 flex-wrap gap-2">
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
  const [source, setSource] = useVisualState<ImageData | null>("perspective-warp", "source", null);
  const [points, setPoints] = useVisualState<Point[]>("perspective-warp", "points", []);
  const [outW, setOutW] = useVisualState<number>("perspective-warp", "outW", DEFAULT_OUTPUT_SIZE.width);
  const [outH, setOutH] = useVisualState<number>("perspective-warp", "outH", DEFAULT_OUTPUT_SIZE.height);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("perspective-warp", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("perspective-warp", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("perspective-warp", "status", "选择图片开始");

  const [sampling, setSampling] = useVisualState<GeometrySampling>("perspective-warp", "sampling", {});
  const binaryMask = sourceKind === "binary-mask";
  const effectiveParams = useMemo(
    () => ({
      points,
      outW,
      outH,
      ...sampling,
      ...(binaryMask ? { interp: "nearest" as const, opaqueBackground: true } : {}),
    }),
    [points, outW, outH, sampling, binaryMask],
  );

  const warped = useMemo(() => {
    if (!source || points.length !== 4) return null;
    const quadErr = validateQuadPoints(points, source.width, source.height);
    const sizeErr = validateOutputSize(outW, outH);
    if (quadErr || sizeErr) return null;
    try {
      return runPerspectiveWarp(source, effectiveParams);
    } catch {
      return null;
    }
  }, [source, points, outW, outH, effectiveParams]);

  useVisualWorkbench({
    toolId: "perspective-warp",
    inputs: [
      {
        id: "source",
        label: "输入图像",
        accept: ["image", "binary-mask"],
        receive: (asset) => {
          setSource(asset.image);
          setSourceKind(asset.kind);
          setFileLabel(asset.label);
          const quad = defaultInsetQuad(asset.image.width, asset.image.height);
          const size = defaultOutputSize(quad);
          setPoints(quad);
          setOutW(size.width);
          setOutH(size.height);
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      { id: "result", label: "透视矫正结果", kind: binaryMask ? "binary-mask" : "image", image: warped },
    ],
    params: effectiveParams,
  });

  useEffect(() => {
    if (!source) {
      setStatus("选择图片开始");
      return;
    }
    const quadErr = validateQuadPoints(points, source.width, source.height);
    const sizeErr = validateOutputSize(outW, outH);
    if (quadErr) setStatus(quadErr);
    else if (sizeErr) setStatus(sizeErr);
    else if (warped) setStatus(`已矫正 · 输出 ${outW}×${outH}`);
    else setStatus("无法生成预览");
  }, [source, points, outW, outH, warped, setStatus]);

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string) => {
      const decoded = await decodeImageBytes(bytes, name);
      const quad = defaultInsetQuad(decoded.imageData.width, decoded.imageData.height);
      const size = defaultOutputSize(quad);
      setSource(decoded.imageData);
      setSourceKind("image");
      setPoints(quad);
      setOutW(size.width);
      setOutH(size.height);
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setOutH, setOutW, setPoints, setSource, setSourceKind, setStatus],
  );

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
  }, [setOutH, setOutW, setPoints, source]);

  const exportPng = useCallback(async () => {
    if (!warped) return;
    try {
      const bytes = await imageDataToPngBytes(warped);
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
  }, [warped, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(PERSPECTIVE_WARP_TOOL_ID, effectiveParams);
    try {
      if (isTauriRuntime()) {
        const { text, suggestedName } = prepareEnvelopeSave(envelope);
        const savePath = await pickSavePath(suggestedName, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("参数已保存");
      } else {
        downloadEnvelopeJson(envelope);
        notifyOperationSuccess("已下载", "perspective-warp-params.json");
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [effectiveParams]);

  const parseImportedPerspectiveJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === PERSPECTIVE_WARP_TOOL_ID ? envelope.params : raw;
    return parsePerspectiveWarpJson(payload);
  }, []);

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
        const parsed = parseImportedPerspectiveJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 points[4]、outW、outH");
          return;
        }
        setPoints(parsed.points);
        setOutW(parsed.outW);
        setOutH(parsed.outH);
        setSampling({ interp: parsed.interp, opaqueBackground: parsed.opaqueBackground });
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
          const parsed = parseImportedPerspectiveJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 points[4]、outW、outH");
            return;
          }
          setPoints(parsed.points);
          setOutW(parsed.outW);
          setOutH(parsed.outH);
          setSampling({ interp: parsed.interp, opaqueBackground: parsed.opaqueBackground });
          notifyOperationSuccess("已载入参数");
        } catch (e) {
          notifyOperationError("读取失败", e);
        }
      };
      input.click();
    } catch (e) {
      notifyOperationError("导入失败", e);
    }
  }, [parseImportedPerspectiveJson, setOutH, setOutW, setPoints, setSampling]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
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
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={points.length !== 4}
          onClick={() =>
            void exportOpenCvScript(
              "perspective-warp-opencv.py",
              buildPerspectiveWarpOpenCvScript(points, outW, outH, effectiveParams),
            )
          }
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!warped} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
        </Button>
      </VisualHubToolbar>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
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
              <VisualParamRow
                label="宽度"
                hint="透视矫正后的输出宽度。调大→横向像素更多；调小→输出更窄。"
                value={outW}
                min={64}
                max={4096}
                onChange={setOutW}
              />
              <VisualParamRow
                label="高度"
                hint="透视矫正后的输出高度。调大→纵向像素更多；调小→输出更矮。"
                value={outH}
                min={64}
                max={4096}
                onChange={setOutH}
              />
            </div>
            <div>
              <Label htmlFor="perspective-interp" className="text-xs">
                插值
              </Label>
              <NativeSelect
                id="perspective-interp"
                className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                value={effectiveParams.interp ?? "bilinear"}
                disabled={binaryMask}
                onChange={(e) => setSampling((p) => ({ ...p, interp: e.target.value as GeometrySampling["interp"] }))}
              >
                <NativeSelectOption value="nearest">最近邻</NativeSelectOption>
                <NativeSelectOption value="bilinear">双线性</NativeSelectOption>
              </NativeSelect>
              {binaryMask && (
                <p className="text-muted-foreground mt-1 text-xs">
                  二值掩膜固定使用最近邻插值，边界填充不透明黑色，保留 0/255 像素值。
                </p>
              )}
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
              <VisualCanvasPreview imageData={warped} emptyText="调整角点后显示矫正结果" />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
