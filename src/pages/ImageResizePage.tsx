import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { useDeferredImagePreview } from "@/hooks/useDeferredImagePreview";
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  defaultImageResizeParams,
  parseImageResizeParamsJson,
  RESIZE_PARAM_LIMITS,
  resolveResizeOutputSize,
  runImageResize,
  validateImageResizeParams,
  type ImageResizeParams,
} from "@/lib/image-resize";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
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
import { downsampleForPreview } from "@/lib/visual/preview";

const TOOL_ID = "resize";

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
    <label className="grid grid-cols-[4.5rem_1fr_2.75rem] items-center gap-2">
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
      <span className="text-muted-foreground text-right text-xs tabular-nums">
        {step < 1 ? value.toFixed(2) : value}
      </span>
    </label>
  );
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

export default function ImageResizePage() {
  const [params, setParams] = useState<ImageResizeParams>(defaultImageResizeParams);
  const [source, setSource] = useState<ImageData | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useState("选择图片开始");
  const [compareMode, setCompareMode] = useState<VisualCompareMode>("side-by-side");

  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const { result, computing } = useDeferredImagePreview(() => {
    if (!previewSource) return null;
    if (validateImageResizeParams(params)) return null;
    return runImageResize(previewSource, params);
  }, [previewSource, params]);

  useEffect(() => {
    const err = validateImageResizeParams(params);
    if (err) setStatus(err);
    else if (!source) setStatus("选择图片开始");
    else {
      const size = resolveResizeOutputSize(source.width, source.height, params);
      setStatus(
        computing
          ? `Resize → ${size.outW}×${size.outH} · 计算中…`
          : `Resize → ${size.outW}×${size.outH} · ${params.interp} · 预览≤1024`,
      );
    }
  }, [params, source, computing]);

  const patch = (partial: Partial<ImageResizeParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    setSource(decoded.imageData);
    setFileLabel(name);
    setParams((p) => ({
      ...p,
      width: decoded.imageData.width,
      height: decoded.imageData.height,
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

  const exportPng = useCallback(async () => {
    if (!source) return;
    const err = validateImageResizeParams(params);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const full = runImageResize(source, params);
      const bytes = await imageDataToPngBytes(full);
      const name = `${(fileLabel || "resize").replace(/\.[^.]+$/, "")}-resize.png`;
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
  }, [source, params, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(TOOL_ID, params);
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
        notifyOperationSuccess("已下载");
      }
    } catch (e) {
      notifyOperationError("保存失败", e);
    }
  }, [params]);

  const importJson = useCallback(async () => {
    try {
      const parse = (raw: unknown) => {
        const env = parseEnvelope(raw);
        return parseImageResizeParamsJson(env?.toolId === TOOL_ID ? env.params : raw);
      };
      if (isTauriRuntime()) {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: "JSON", extensions: ["json"] }],
        });
        if (!picked) return;
        const path = resolvePath(picked);
        await api.syncFileReadAllowlist(path);
        const parsed = parse(JSON.parse(await api.readFileAsText(path)));
        if (!parsed) {
          notifyOperationError("JSON 无效", "resize 参数不正确");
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
          const parsed = parse(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "resize 参数不正确");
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

  const L = RESIZE_PARAM_LIMITS;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <VisualHubToolbar>
        <Button type="button" variant="outline" size="sm" disabled={!source} onClick={() => setSource(null)}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
          清除
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void importJson()}>
          导入 JSON
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void exportJson()}>
          导出 JSON
        </Button>
        <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出 PNG
        </Button>
      </VisualHubToolbar>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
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
            <div className="flex flex-col gap-3">
              <div>
                <Label htmlFor="resize-mode" className="text-xs">
                  模式
                </Label>
                <select
                  id="resize-mode"
                  className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                  value={params.mode}
                  onChange={(e) => patch({ mode: e.target.value as ImageResizeParams["mode"] })}
                >
                  <option value="absolute">绝对尺寸</option>
                  <option value="scale">比例缩放</option>
                </select>
              </div>
              {params.mode === "absolute" ? (
                <>
                  <RangeRow
                    label="宽"
                    value={params.width}
                    min={L.size.min}
                    max={2048}
                    onChange={(width) => patch({ width })}
                  />
                  <RangeRow
                    label="高"
                    value={params.height}
                    min={L.size.min}
                    max={2048}
                    onChange={(height) => patch({ height })}
                  />
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={params.keepAspect}
                      onChange={(e) => patch({ keepAspect: e.target.checked })}
                    />
                    保持比例（letterbox）
                  </label>
                </>
              ) : (
                <RangeRow
                  label="scale"
                  value={params.scale}
                  min={L.scale.min}
                  max={L.scale.max}
                  step={0.05}
                  onChange={(scale) => patch({ scale })}
                />
              )}
              <div>
                <Label htmlFor="resize-interp" className="text-xs">
                  插值
                </Label>
                <select
                  id="resize-interp"
                  className="border-input bg-background mt-1 h-8 w-full rounded-md border px-2 text-sm"
                  value={params.interp}
                  onChange={(e) => patch({ interp: e.target.value as ImageResizeParams["interp"] })}
                >
                  <option value="nearest">最近邻</option>
                  <option value="bilinear">双线性</option>
                </select>
              </div>
            </div>
            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualComparePreview
              before={previewSource}
              after={result}
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={computing && !!previewSource}
              emptyText="加载图片后显示缩放对比"
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
