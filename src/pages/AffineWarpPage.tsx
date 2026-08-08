import { useCallback, useEffect, useMemo, useState } from "react";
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
  AFFINE_PARAM_LIMITS,
  defaultAffineWarpParams,
  formatAffineMatrix,
  matrixToJson,
  parseAffineWarpJson,
  runAffineWarp,
  serializeAffineWarpParams,
  validateAffineWarpParams,
  type AffineOutputMode,
  type AffineWarpParams,
} from "@/lib/affine-warp";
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

function RangeRow({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-primary h-1.5 w-full"
        aria-label={label}
      />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="border-border bg-background h-7 w-full rounded border px-1 text-right text-xs tabular-nums"
        aria-label={`${label}数值`}
      />
    </label>
  );
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function AffineWarpPage() {
  const [params, setParams] = useState<AffineWarpParams>(defaultAffineWarpParams);
  const [source, setSource] = useState<ImageData | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useState("选择图片开始");

  const result = useMemo(() => {
    if (!source) return null;
    const err = validateAffineWarpParams(params);
    if (err) return null;
    try {
      return runAffineWarp(source, params);
    } catch {
      return null;
    }
  }, [source, params]);

  const matrixText = result ? formatAffineMatrix(result.matrix) : null;

  useEffect(() => {
    const err = validateAffineWarpParams(params);
    if (err) {
      setStatus(err);
      return;
    }
    if (!source) {
      setStatus("选择图片开始");
      return;
    }
    if (result) {
      const mode = params.outputMode ?? "fit";
      setStatus(`已变换 · ${result.outW}×${result.outH} · ${mode === "fit" ? "适应包围盒" : "固定尺寸"}`);
    } else {
      setStatus("无法生成预览");
    }
  }, [params, source, result]);

  const patch = (partial: Partial<AffineWarpParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    setSource(decoded.imageData);
    setFileLabel(name);
    setParams((p) => ({
      ...p,
      outW: p.outW ?? decoded.imageData.width,
      outH: p.outH ?? decoded.imageData.height,
    }));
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

  const resetParams = useCallback(() => {
    setParams(defaultAffineWarpParams());
  }, []);

  const exportPng = useCallback(async () => {
    if (!result) return;
    try {
      const bytes = await imageDataToPngBytes(result.image);
      const name = `${(fileLabel || "warp").replace(/\.[^.]+$/, "")}-affine.png`;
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
  }, [result, fileLabel]);

  const exportJson = useCallback(async () => {
    const text = serializeAffineWarpParams(params);
    const name = "affine-warp.json";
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
  }, [params]);

  const exportMatrix = useCallback(async () => {
    if (!result) return;
    const text = JSON.stringify({ matrix: matrixToJson(result.matrix) }, null, 2);
    const name = "affine-matrix.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("矩阵已保存");
      } else {
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("保存矩阵失败", e);
    }
  }, [result]);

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
        const parsed = parseAffineWarpJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 rotationDeg/scale/translate/flip 等字段");
          return;
        }
        setParams(parsed);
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
          const parsed = parseAffineWarpJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 rotationDeg/scale/translate/flip 等字段");
            return;
          }
          setParams(parsed);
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

  const L = AFFINE_PARAM_LIMITS;
  const mode: AffineOutputMode = params.outputMode ?? "fit";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="仿射变换"
        lead="旋转、缩放、平移、翻转与可选 shear；实时预览，导出 2×3 矩阵、参数 JSON 与 PNG。默认输出适应变换后包围盒（fit）。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={resetParams}>
              重置参数
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void importJson()}>
              导入 JSON
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void exportJson()}>
              导出 JSON
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!result} onClick={() => void exportMatrix()}>
              导出矩阵
            </Button>
            <Button type="button" size="sm" disabled={!result} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出 PNG
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与变换</CardTitle>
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
              <RangeRow
                label="旋转 °"
                value={params.rotationDeg}
                min={L.rotationDeg.min}
                max={L.rotationDeg.max}
                step={1}
                onChange={(rotationDeg) => patch({ rotationDeg })}
              />
              <RangeRow
                label="缩放"
                value={params.scale}
                min={L.scale.min}
                max={L.scale.max}
                step={0.05}
                onChange={(scale) => patch({ scale })}
              />
              <RangeRow
                label="平移 X"
                value={params.translateX}
                min={L.translateX.min}
                max={L.translateX.max}
                step={1}
                onChange={(translateX) => patch({ translateX })}
              />
              <RangeRow
                label="平移 Y"
                value={params.translateY}
                min={L.translateY.min}
                max={L.translateY.max}
                step={1}
                onChange={(translateY) => patch({ translateY })}
              />
              <RangeRow
                label="Shear X"
                value={params.shearX ?? 0}
                min={L.shearX.min}
                max={L.shearX.max}
                step={0.01}
                onChange={(shearX) => patch({ shearX })}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={params.flipH ? "default" : "outline"}
                className="h-7"
                onClick={() => patch({ flipH: !params.flipH })}
              >
                水平翻转
              </Button>
              <Button
                type="button"
                size="sm"
                variant={params.flipV ? "default" : "outline"}
                className="h-7"
                onClick={() => patch({ flipV: !params.flipV })}
              >
                垂直翻转
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">输出尺寸</Label>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "fit" ? "default" : "outline"}
                  className="h-7"
                  onClick={() => patch({ outputMode: "fit" })}
                >
                  适应 (fit)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "fixed" ? "default" : "outline"}
                  className="h-7"
                  onClick={() =>
                    patch({
                      outputMode: "fixed",
                      outW: params.outW ?? source?.width ?? 512,
                      outH: params.outH ?? source?.height ?? 512,
                    })
                  }
                >
                  固定
                </Button>
              </div>
            </div>
            {mode === "fixed" && (
              <div className="flex flex-col gap-2">
                <RangeRow
                  label="宽度"
                  value={params.outW ?? source?.width ?? 512}
                  min={64}
                  max={4096}
                  onChange={(outW) => patch({ outW })}
                />
                <RangeRow
                  label="高度"
                  value={params.outH ?? source?.height ?? 512}
                  min={64}
                  max={4096}
                  onChange={(outH) => patch({ outH })}
                />
              </div>
            )}
            {matrixText && (
              <div>
                <Label className="text-muted-foreground text-xs">2×3 仿射矩阵</Label>
                <pre className="border-border bg-muted/30 mt-1 overflow-x-auto rounded border p-2 font-mono text-[11px] leading-relaxed">
                  {matrixText}
                </pre>
              </div>
            )}
            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">原图</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={source} emptyText="加载图片后显示原图" />
            </CardContent>
          </Card>

          <Card className="flex min-h-0 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">变换预览</CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={result?.image ?? null} emptyText="调整参数后显示变换结果" />
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
