import { useVisualFileInput } from "@/hooks/useVisualFileInput";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { NumericFields } from "@/components/visual/NumericFields";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  absDiff,
  alignImageDiffPair,
  buildImageDiffExportMeta,
  buildImageDiffOpenCvScript,
  computeSsim,
  defaultImageDiffParams,
  serializeImageDiffParams,
  ssimMapToImage,
  thresholdDiff,
  type ImageDiffMode,
  type ImageDiffParams,
  type ImageDiffSizePolicy,
} from "@/lib/image-diff";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { savePngBytes } from "@/lib/visual/export-file";
import { downloadEnvelopeJson, makeEnvelope, prepareEnvelopeSave } from "@/lib/visual/export-schema";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { decodeImageBytes, imageDataToPngBytes } from "@/lib/visual/image-io";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

const IMAGE_DIFF_TOOL_ID = "image-diff";

const MODE_OPTIONS: { id: ImageDiffMode; label: string }[] = [
  { id: "abs-diff", label: "绝对差分" },
  { id: "threshold", label: "阈值掩码" },
  { id: "ssim", label: "SSIM 图" },
];

type Slot = "a" | "b";

export default function ImageDiffPage() {
  const [params, setParams] = useVisualState<ImageDiffParams>("image-diff", "params", defaultImageDiffParams);
  const [imageA, setImageA] = useVisualState<ImageData | null>("image-diff", "imageA", null);
  const [imageB, setImageB] = useVisualState<ImageData | null>("image-diff", "imageB", null);
  const [labelA, setLabelA] = useVisualState<string | null>("image-diff", "labelA", null);
  const [labelB, setLabelB] = useVisualState<string | null>("image-diff", "labelB", null);
  const [dropA, setDropA] = useState(false);
  const [dropB, setDropB] = useState(false);
  const [status, setStatus] = useVisualState("image-diff", "status", "");

  const patch = (partial: Partial<ImageDiffParams>) => setParams((p) => serializeImageDiffParams({ ...p, ...partial }));

  const sizePolicy = params.sizePolicy ?? "strict";
  const comparison = useMemo(() => {
    if (!imageA || !imageB) return { pair: null, error: null };
    try {
      return { pair: alignImageDiffPair(imageA, imageB, sizePolicy), error: null };
    } catch (error) {
      return { pair: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [imageA, imageB, sizePolicy]);

  const diffResult = useMemo(() => {
    if (!comparison.pair) return null;
    return absDiff(...comparison.pair);
  }, [comparison.pair]);

  const ssimResult = useMemo(() => {
    if (!comparison.pair) return null;
    return computeSsim(...comparison.pair);
  }, [comparison.pair]);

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
      setStatus("");
      return;
    }
    if (comparison.error) {
      setStatus(comparison.error);
      return;
    }
    const sizeNote =
      imageA.width === imageB.width && imageA.height === imageB.height
        ? `${imageA.width}×${imageA.height}`
        : `A ${imageA.width}×${imageA.height} · B ${imageB.width}×${imageB.height}（已按最近邻缩放 B 至 A）`;
    if (params.mode === "ssim" && ssimResult) {
      setStatus(`SSIM 对比 · ${sizeNote} · 均值 ${ssimResult.meanSsim.toFixed(4)}`);
    } else if (params.mode === "threshold") {
      setStatus(`阈值掩码 · 阈值 ${params.thresh} · ${sizeNote}`);
    } else {
      setStatus(`绝对差分 · ${sizeNote}`);
    }
  }, [imageA, imageB, params, setStatus, ssimResult, comparison.error]);

  useVisualWorkbench({
    toolId: "image-diff",
    params: serializeImageDiffParams(params),
    inputs: [
      {
        id: "a",
        label: "基准图 A",
        accept: ["image", "binary-mask", "alpha-mask"],
        receive: (asset) => {
          inputA.cancelLoad();
          setImageA(asset.image);
          setLabelA(asset.label);
        },
      },
      {
        id: "b",
        label: "待比较图 B",
        accept: ["image", "binary-mask", "alpha-mask"],
        receive: (asset) => {
          inputB.cancelLoad();
          setImageB(asset.image);
          setLabelB(asset.label);
        },
      },
    ],
    resources: [
      { id: "a", label: labelA || "基准图 A", kind: "image", image: imageA },
      { id: "b", label: labelB || "待比较图 B", kind: "image", image: imageB },
      {
        id: "result",
        label: params.mode === "threshold" ? "差异区域掩码" : "图像差异结果",
        kind: params.mode === "threshold" ? "binary-mask" : "image",
        image: preview,
      },
    ],
  });

  const loadBytes = useCallback(
    async (slot: Slot, bytes: Uint8Array, name: string, signal: AbortSignal) => {
      const decoded = await decodeImageBytes(bytes, name, signal);
      signal.throwIfAborted();
      if (slot === "a") {
        setImageA(decoded.imageData);
        setLabelA(name);
      } else {
        setImageB(decoded.imageData);
        setLabelB(name);
      }
    },
    [setImageA, setImageB, setLabelA, setLabelB],
  );

  const loadA = useCallback(
    (bytes: Uint8Array, name: string, signal: AbortSignal) => loadBytes("a", bytes, name, signal),
    [loadBytes],
  );
  const loadB = useCallback(
    (bytes: Uint8Array, name: string, signal: AbortSignal) => loadBytes("b", bytes, name, signal),
    [loadBytes],
  );
  const inputA = useVisualFileInput(loadA);
  const inputB = useVisualFileInput(loadB);
  const loadFiles = (slot: Slot, files: FileList | File[]) => (slot === "a" ? inputA : inputB).loadFiles(files);
  const pickNative = (slot: Slot) => (slot === "a" ? inputA : inputB).pickNative();

  const clearAll = () => {
    inputA.cancelLoad();
    inputB.cancelLoad();
    setImageA(null);
    setImageB(null);
    setLabelA(null);
    setLabelB(null);
    setStatus("");
  };

  const exportPng = useCallback(async () => {
    if (!preview) return;
    try {
      const bytes = await imageDataToPngBytes(preview);
      const base = (labelA || labelB || "image-diff").replace(/\.[^.]+$/, "");
      const name = `${base}-${params.mode}.png`;
      await savePngBytes(bytes, name);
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
        await downloadEnvelopeJson(envelope);
      }
    } catch (e) {
      notifyOperationError("导出 JSON 失败", e);
    }
  }, [params, ssimResult?.meanSsim]);

  const ready = !!comparison.pair;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="图像差分"
        help="默认要求两张图同尺寸；选择缩放图 B 会改变比较输入。SSIM 衡量局部结构相似性。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!imageA && !imageB} onClick={clearAll}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!ready} onClick={() => void exportJson()}>
              导出 JSON
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void exportOpenCvScript("image-diff-opencv.py", buildImageDiffOpenCvScript(params))}
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button type="button" size="sm" disabled={!preview} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出 PNG
            </Button>
          </div>
        }
      />

      <VisualWorkbench storageKey="ImageDiff">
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
                imageLabel="图 A"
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
                imageLabel="图 B"
                hint={sizePolicy === "strict" ? "与图 A 保持同尺寸" : "比较时按最近邻缩放至图 A 尺寸"}
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative("b")}
                onDragState={setDropB}
                onFiles={(f) => void loadFiles("b", f)}
              />
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">尺寸策略</span>
              <NativeSelect
                aria-label="尺寸策略"
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={sizePolicy}
                onChange={(event) => patch({ sizePolicy: event.target.value as ImageDiffSizePolicy })}
              >
                <NativeSelectOption value="strict">严格同尺寸</NativeSelectOption>
                <NativeSelectOption value="resize-b">缩放 B 到 A（最近邻）</NativeSelectOption>
              </NativeSelect>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">显示模式</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.mode}
                onChange={(e) => patch({ mode: e.target.value as ImageDiffMode })}
              >
                {MODE_OPTIONS.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            {params.mode === "threshold" ? (
              <NumericFields
                value={params}
                onPatch={patch}
                fields={[
                  ["thresh", "阈值", 0, 255, "差分掩码阈值。调大→只显示差异更大的像素；调小→更小差异也会显现。"],
                ]}
              />
            ) : null}

            {ready && ssimResult ? (
              <div className="bg-muted/40 rounded-lg px-3 py-3 text-center">
                <p className="text-muted-foreground text-xs">平均 SSIM</p>
                <p className="text-2xl font-semibold tracking-tight tabular-nums">{ssimResult.meanSsim.toFixed(4)}</p>
              </div>
            ) : null}

            {status && (
              <p role="status" aria-live="polite" aria-atomic="true" className="text-muted-foreground text-xs">
                {status}
              </p>
            )}
          </CardContent>
        </Card>

        <div className="responsive-panels min-h-0">
          <div className="responsive-cards min-h-0">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">图 A</CardTitle>
              </CardHeader>
              <CardContent>
                <VisualCanvasPreview
                  imageData={imageA}
                  canvasLabel="图 A 基准图像"
                  className="min-h-[10rem]"
                  emptyText="未加载"
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">图 B</CardTitle>
              </CardHeader>
              <CardContent>
                <VisualCanvasPreview
                  imageData={imageB}
                  canvasLabel="图 B 待比较图像"
                  className="min-h-[10rem]"
                  emptyText="未加载"
                />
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
              <VisualCanvasPreview
                imageData={preview}
                canvasLabel={params.mode === "threshold" ? "差异阈值掩码" : "图像差异结果"}
                emptyText={comparison.error ?? "加载两张图后显示对比结果"}
              />
            </CardContent>
          </Card>
        </div>
      </VisualWorkbench>
    </PageShell>
  );
}
