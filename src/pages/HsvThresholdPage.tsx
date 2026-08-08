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
  applyHsvPreset,
  defaultRangeForSpace,
  HSV_PRESETS,
  INRANGE_SPACE_META,
  inRangeMask,
  overlayMaskOnImage,
  parseInRangeJson,
  serializeInRange,
  validateChannelRange3,
  type ChannelRange3,
  type HsvPresetId,
  type InRangeSpace,
} from "@/lib/hsv-threshold";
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

const SPACES = Object.keys(INRANGE_SPACE_META) as InRangeSpace[];

function RangeRow({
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
    <label className="grid grid-cols-[5.5rem_1fr_2.5rem] items-center gap-2">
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
      <span className="text-muted-foreground text-right text-xs tabular-nums">{value}</span>
    </label>
  );
}

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

function hsvPresetToRange(id: HsvPresetId): ChannelRange3 {
  const p = applyHsvPreset(id);
  return {
    c0min: p.hmin,
    c0max: p.hmax,
    c1min: p.smin,
    c1max: p.smax,
    c2min: p.vmin,
    c2max: p.vmax,
  };
}

export default function HsvThresholdPage() {
  const [space, setSpace] = useState<InRangeSpace>("hsv");
  const [range, setRange] = useState<ChannelRange3>(() => defaultRangeForSpace("hsv"));
  const [source, setSource] = useState<ImageData | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [status, setStatus] = useState("选择图片开始");

  const previewSource = useMemo(() => (source ? downscaleImageData(source, 960).image : null), [source]);
  const debouncedRange = useDebouncedValue(range, 80);
  const debouncedSpace = useDebouncedValue(space, 80);

  const mask = useMemo(() => {
    if (!previewSource) return null;
    const err = validateChannelRange3(debouncedSpace, debouncedRange);
    if (err) return null;
    return inRangeMask(previewSource, debouncedSpace, debouncedRange);
  }, [previewSource, debouncedSpace, debouncedRange]);

  const preview = useMemo(() => {
    if (!previewSource || !mask) return null;
    return showOverlay ? overlayMaskOnImage(previewSource, mask) : mask;
  }, [previewSource, mask, showOverlay]);

  useEffect(() => {
    const err = validateChannelRange3(space, range);
    if (err) setStatus(err);
    else if (source) {
      const label = INRANGE_SPACE_META[space].label;
      setStatus(showOverlay ? `${label} 叠加预览 · 亮区为命中` : `${label} 掩码预览 · 白=命中`);
    }
  }, [range, space, source, showOverlay]);

  const patchRange = (partial: Partial<ChannelRange3>) => setRange((r) => ({ ...r, ...partial }));

  const switchSpace = (next: InRangeSpace) => {
    setSpace(next);
    setRange(defaultRangeForSpace(next));
  };

  const loadBytes = useCallback(async (bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    setSource(decoded.imageData);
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

  const exportMask = useCallback(async () => {
    if (!source) return;
    const err = validateChannelRange3(space, range);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const fullMask = inRangeMask(source, space, range);
      const bytes = await imageDataToPngBytes(fullMask);
      const name = `${(fileLabel || "mask").replace(/\.[^.]+$/, "")}-${space}-mask.png`;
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
  }, [source, space, range, fileLabel]);

  const exportJson = useCallback(async () => {
    const text = JSON.stringify(serializeInRange(space, range), null, 2);
    const name = "inrange-params.json";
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
  }, [space, range]);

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
        const parsed = parseInRangeJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 space + 通道范围，或旧版 hmin…vmax");
          return;
        }
        setSpace(parsed.space);
        setRange(parsed.range);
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
          const parsed = parseInRangeJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 space + 通道范围，或旧版 hmin…vmax");
            return;
          }
          setSpace(parsed.space);
          setRange(parsed.range);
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

  const meta = INRANGE_SPACE_META[space];
  const keys = ["c0", "c1", "c2"] as const;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="色彩阈值调试"
        lead="OpenCV 风格 inRange：支持 HSV / RGB / Lab / YCrCb。Lab 适合肤色与亮度分离，YCrCb 适合肤色/光照，RGB 适合简单色块。兼容旧版 HSV JSON。"
        actions={
          <div className="flex flex-wrap gap-2">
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
            <Button type="button" size="sm" disabled={!source} onClick={() => void exportMask()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出掩码
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与阈值</CardTitle>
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
              <Label className="text-muted-foreground text-xs">色彩空间</Label>
              <div className="flex flex-wrap gap-1.5">
                {SPACES.map((id) => (
                  <Button
                    key={id}
                    type="button"
                    size="sm"
                    variant={space === id ? "default" : "outline"}
                    className="h-7"
                    onClick={() => switchSpace(id)}
                  >
                    {INRANGE_SPACE_META[id].label}
                  </Button>
                ))}
              </div>
            </div>

            {space === "hsv" ? (
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(HSV_PRESETS) as HsvPresetId[]).map((id) => (
                  <Button
                    key={id}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7"
                    onClick={() => setRange(hsvPresetToRange(id))}
                  >
                    {HSV_PRESETS[id].label}
                  </Button>
                ))}
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              {meta.channels.map((ch, i) => {
                const loKey = `${keys[i]}min` as keyof ChannelRange3;
                const hiKey = `${keys[i]}max` as keyof ChannelRange3;
                return (
                  <div key={ch.key} className="flex flex-col gap-1.5 rounded-md border border-border/50 p-2">
                    <p className="text-xs font-medium">{ch.label}</p>
                    <RangeRow
                      label="下限"
                      value={range[loKey]}
                      min={ch.min}
                      max={ch.max}
                      onChange={(v) => patchRange({ [loKey]: v })}
                    />
                    <RangeRow
                      label="上限"
                      value={range[hiKey]}
                      min={ch.min}
                      max={ch.max}
                      onChange={(v) => patchRange({ [hiKey]: v })}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">叠加原图预览</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setShowOverlay((v) => !v)}
              >
                {showOverlay ? "叠加中" : "仅掩码"}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">预览 · {meta.label}</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview imageData={preview} />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
