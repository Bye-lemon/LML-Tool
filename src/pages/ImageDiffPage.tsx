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
import { base64ToUint8Array, resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  absDiff,
  buildImageDiffExportMeta,
  computeSsim,
  defaultImageDiffParams,
  serializeImageDiffParams,
  ssimMapToImage,
  thresholdDiff,
  type ImageDiffMode,
  type ImageDiffParams,
} from "@/lib/image-diff";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { downloadEnvelopeJson, makeEnvelope, prepareEnvelopeSave } from "@/lib/visual/export-schema";
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";

const IMAGE_DIFF_TOOL_ID = "image-diff";

const MODE_OPTIONS: { id: ImageDiffMode; label: string }[] = [
  { id: "abs-diff", label: "绝对差分" },
  { id: "threshold", label: "阈值掩码" },
  { id: "ssim", label: "SSIM 图" },
];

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
    <label className="grid grid-cols-[4.5rem_1fr_2.5rem] items-center gap-2">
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
  return base64ToUint8Array(await api.encodeFileAsBase64(path, false));
}

type Slot = "a" | "b";

export default function ImageDiffPage() {
  const [params, setParams] = useState<ImageDiffParams>(defaultImageDiffParams);
  const [imageA, setImageA] = useState<ImageData | null>(null);
  const [imageB, setImageB] = useState<ImageData | null>(null);
  const [labelA, setLabelA] = useState<string | null>(null);
  const [labelB, setLabelB] = useState<string | null>(null);
  const [dropA, setDropA] = useState(false);
  const [dropB, setDropB] = useState(false);
  const [status, setStatus] = useState("加载图 A 与图 B 开始对比");

  const patch = (partial: Partial<ImageDiffParams>) => setParams((p) => serializeImageDiffParams({ ...p, ...partial }));

  const diffResult = useMemo(() => {
    if (!imageA || !imageB) return null;
    return absDiff(imageA, imageB);
  }, [imageA, imageB]);

  const ssimResult = useMemo(() => {
    if (!imageA || !imageB) return null;
    return computeSsim(imageA, imageB);
  }, [imageA, imageB]);

  const preview = useMemo(() => {
    if (!imageA || !imageB) return null;
    if (params.mode === "abs-diff") return diffResult;
    if (params.mode === "threshold" && diffResult) return thresholdDiff(diffResult, params.thresh);
    if (params.mode === "ssim" && ssimResult) {
      return ssimMapToImage(ssimResult.ssimMap, ssimResult.width, ssimResult.height);
    }
    return null;
  }, [imageA, imageB, params, diffResult, ssimResult]);

  useEffect(() => {
    if (!imageA || !imageB) {
      setStatus("加载图 A 与图 B 开始对比");
      return;
    }
    const sizeNote =
      imageA.width === imageB.width && imageA.height === imageB.height
        ? `${imageA.width}×${imageA.height}`
        : `A ${imageA.width}×${imageA.height} · B ${imageB.width}×${imageB.height}（已对齐至 A）`;
    if (params.mode === "ssim" && ssimResult) {
      setStatus(`SSIM 对比 · ${sizeNote} · 均值 ${ssimResult.meanSsim.toFixed(4)}`);
    } else if (params.mode === "threshold") {
      setStatus(`阈值掩码 · 阈值 ${params.thresh} · ${sizeNote}`);
    } else {
      setStatus(`绝对差分 · ${sizeNote}`);
    }
  }, [imageA, imageB, params, ssimResult]);

  const loadBytes = useCallback(async (slot: Slot, bytes: Uint8Array, name: string) => {
    const decoded = await decodeImageBytes(bytes, name);
    if (slot === "a") {
      setImageA(decoded.imageData);
      setLabelA(name);
    } else {
      setImageB(decoded.imageData);
      setLabelB(name);
    }
  }, []);

  const loadFiles = useCallback(
    async (slot: Slot, fileList: FileList | File[]) => {
      const file = Array.from(fileList)[0];
      if (!file) return;
      if (!classifyImageName(file.name)) {
        notifyOperationError("不支持的文件", "请选择图片");
        return;
      }
      try {
        await loadBytes(slot, new Uint8Array(await file.arrayBuffer()), file.name);
      } catch (e) {
        notifyOperationError("加载失败", e);
      }
    },
    [loadBytes],
  );

  const pickNative = useCallback(
    async (slot: Slot) => {
      if (!isTauriRuntime()) return;
      try {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
        });
        if (!picked) return;
        const path = resolvePath(picked);
        await loadBytes(slot, await readPathBytes(path), basenameFromPath(path));
      } catch (e) {
        notifyOperationError("打开失败", e);
      }
    },
    [loadBytes],
  );

  const clearAll = () => {
    setImageA(null);
    setImageB(null);
    setLabelA(null);
    setLabelB(null);
    setStatus("加载图 A 与图 B 开始对比");
  };

  const exportPng = useCallback(async () => {
    if (!preview) return;
    try {
      const bytes = await imageDataToPngBytes(preview);
      const base = (labelA || labelB || "image-diff").replace(/\.[^.]+$/, "");
      const name = `${base}-${params.mode}.png`;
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
  }, [preview, labelA, labelB, params.mode]);

  const exportJson = useCallback(async () => {
    const meta = buildImageDiffExportMeta(params, ssimResult?.meanSsim);
    const envelope = makeEnvelope(IMAGE_DIFF_TOOL_ID, meta);
    try {
      if (isTauriRuntime()) {
        const { text, suggestedName } = prepareEnvelopeSave(envelope);
        const savePath = await pickSavePath(suggestedName, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("结果已保存");
      } else {
        downloadEnvelopeJson(envelope);
        notifyOperationSuccess("已下载", "image-diff-params.json");
      }
    } catch (e) {
      notifyOperationError("导出 JSON 失败", e);
    }
  }, [params, ssimResult?.meanSsim]);

  const ready = !!imageA && !!imageB;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="图像差分"
        lead="对比两张图像的绝对差分、阈值掩码与 SSIM 结构相似度图。尺寸不一致时自动将图 B 缩放至图 A。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!imageA && !imageB} onClick={clearAll}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!ready} onClick={() => void exportJson()}>
              导出 JSON
            </Button>
            <Button type="button" size="sm" disabled={!preview} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出 PNG
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">图 A</Label>
              <VisualImageDropzone
                active={dropA}
                hasImage={!!imageA}
                label={labelA}
                hint="基准尺寸"
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative("a")}
                onDragState={setDropA}
                onFiles={(f) => void loadFiles("a", f)}
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">图 B</Label>
              <VisualImageDropzone
                active={dropB}
                hasImage={!!imageB}
                label={labelB}
                hint="将缩放至图 A 尺寸"
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative("b")}
                onDragState={setDropB}
                onFiles={(f) => void loadFiles("b", f)}
              />
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">显示模式</span>
              <select
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.mode}
                onChange={(e) => patch({ mode: e.target.value as ImageDiffMode })}
              >
                {MODE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            {params.mode === "threshold" ? (
              <RangeRow label="阈值" value={params.thresh} min={0} max={255} onChange={(thresh) => patch({ thresh })} />
            ) : null}

            {ready && ssimResult ? (
              <div className="bg-muted/40 rounded-lg px-3 py-3 text-center">
                <p className="text-muted-foreground text-xs">平均 SSIM</p>
                <p className="text-2xl font-semibold tracking-tight tabular-nums">{ssimResult.meanSsim.toFixed(4)}</p>
              </div>
            ) : null}

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <div className="flex min-h-0 flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">图 A</CardTitle>
              </CardHeader>
              <CardContent>
                <VisualCanvasPreview imageData={imageA} className="min-h-[10rem]" emptyText="未加载" />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">图 B</CardTitle>
              </CardHeader>
              <CardContent>
                <VisualCanvasPreview imageData={imageB} className="min-h-[10rem]" emptyText="未加载" />
              </CardContent>
            </Card>
          </div>

          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">
                {params.mode === "abs-diff" ? "绝对差分" : params.mode === "threshold" ? "阈值掩码" : "SSIM 图"}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              <VisualCanvasPreview imageData={preview} emptyText="加载两张图后显示对比结果" />
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}
