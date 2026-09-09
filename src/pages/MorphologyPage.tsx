import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { processVisualPipeline } from "@/lib/visual/processing";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  buildMorphologyOpenCvScript,
  coerceOddKernelSize,
  defaultMorphologyParams,
  MORPH_OPS,
  MORPH_PARAM_LIMITS,
  MORPH_SHAPES,
  parseMorphologyParamsJson,
  validateMorphologyParams,
  type MorphOp,
  type MorphologyParams,
  type MorphShape,
} from "@/lib/morphology";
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
import { downsampleForPreview } from "@/lib/visual/preview";
import { base64ToUint8Array } from "@/lib/base64";

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function MorphologyPage() {
  const [params, setParams] = useVisualState<MorphologyParams>("morphology", "params", defaultMorphologyParams);
  const [source, setSource] = useVisualState<ImageData | null>("morphology", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("morphology", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("morphology", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [status, setStatus] = useVisualState("morphology", "status", "选择图片开始");

  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const pipeline = useMemo<CvPipeline>(
    () => ({
      version: 1,
      ops: [
        {
          id: "morphology",
          type: "morphology",
          enabled: true,
          morph: params.op,
          kernelSize: params.kernelSize,
          shape: params.shape,
          iterations: params.iterations,
          binary: sourceKind === "binary-mask" ? false : params.binary,
          binaryThreshold: params.binaryThreshold,
        },
      ],
    }),
    [params, sourceKind],
  );
  const {
    result: fullResult,
    preview: result,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !validateMorphologyParams(params) });

  useVisualWorkbench({
    toolId: "morphology",
    inputs: [
      {
        id: "source",
        label: "输入图像",
        accept: ["image", "binary-mask"],
        receive: (asset) => {
          setSource(asset.image);
          setSourceKind(asset.kind);
          setFileLabel(asset.label);
        },
      },
    ],
    resources: [
      { id: "source", label: fileLabel ?? "输入图像", kind: sourceKind, image: source },
      {
        id: "result",
        label: "形态学结果",
        kind: sourceKind === "binary-mask" || params.binary ? "binary-mask" : "image",
        preview: result,
        prepare: source
          ? async (signal) => fullResult ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
    ],
    params: { ...params, sourceKind },
  });

  useEffect(() => {
    const err = validateMorphologyParams(params);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (!source) setStatus("选择图片开始");
    else {
      const opLabel = MORPH_OPS.find((o) => o.id === params.op)?.label ?? params.op;
      const base =
        `${opLabel} · 核 ${params.kernelSize}×${params.kernelSize} ${params.shape} · ×${params.iterations}` +
        (sourceKind === "binary-mask"
          ? " · 沿用输入掩码"
          : params.binary
            ? ` · 二值>${params.binaryThreshold}`
            : " · 灰度");
      setStatus(computing ? `${base} · 计算中…` : `${base} · 预览≤1024`);
    }
  }, [params, source, computing, processingError, setStatus, sourceKind]);

  const patch = (partial: Partial<MorphologyParams>) => setParams((p) => ({ ...p, ...partial }));

  const loadBytes = useCallback(
    async (bytes: Uint8Array, name: string) => {
      const decoded = await decodeImageBytes(bytes, name);
      setSource(decoded.imageData);
      setSourceKind("image");
      setFileLabel(name);
      setStatus(`已加载 · ${name} · ${decoded.imageData.width}×${decoded.imageData.height}`);
    },
    [setFileLabel, setSource, setSourceKind, setStatus],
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

  const exportPng = useCallback(async () => {
    if (!source) return;
    const err = validateMorphologyParams(params);
    if (err) {
      notifyOperationError("参数无效", err);
      return;
    }
    try {
      const full = fullResult ?? (await processVisualPipeline(source, pipeline)).image;
      const bytes = await imageDataToPngBytes(full);
      const name = `${(fileLabel || "morph").replace(/\.[^.]+$/, "")}-morph.png`;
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
  }, [source, params, fullResult, pipeline, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope("morphology", params);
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
        notifyOperationSuccess("已下载", "morphology-params.json");
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [params]);

  const parseImportedMorphologyJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === "morphology" ? envelope.params : raw;
    return parseMorphologyParamsJson(payload);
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
        const parsed = parseImportedMorphologyJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 op/kernelSize/shape/iterations");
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
          const parsed = parseImportedMorphologyJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 op/kernelSize/shape/iterations");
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
  }, [parseImportedMorphologyJson, setParams]);

  const L = MORPH_PARAM_LIMITS;

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="形态学实验室"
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
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void exportOpenCvScript(
                  "morphology-opencv.py",
                  buildMorphologyOpenCvScript(sourceKind === "binary-mask" ? { ...params, binary: false } : params),
                )
              }
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button type="button" size="sm" disabled={!source} onClick={() => void exportPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出结果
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
            <VisualImageDropzone
              active={dropActive}
              hasImage={!!source}
              label={fileLabel}
              useNativePicker={isTauriRuntime()}
              onNativePick={() => void pickNative()}
              onDragState={setDropActive}
              onFiles={(f) => void loadFiles(f)}
            />

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">运算</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.op}
                onChange={(e) => patch({ op: e.target.value as MorphOp })}
              >
                {MORPH_OPS.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">核形状</span>
              <NativeSelect
                className="border-input bg-background h-8 rounded-md border px-2 text-sm"
                value={params.shape}
                onChange={(e) => patch({ shape: e.target.value as MorphShape })}
              >
                {MORPH_SHAPES.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            <div className="flex flex-col gap-2">
              <VisualParamRow
                label="核大小"
                hint="形态学结构元素尺寸。调大→腐蚀/膨胀影响范围更大；调小→更保留细节。"
                value={params.kernelSize}
                min={L.kernelSize.min}
                max={L.kernelSize.max}
                step={2}
                onChange={(kernelSize) => patch({ kernelSize: coerceOddKernelSize(kernelSize) })}
              />
              <VisualParamRow
                label="迭代"
                hint="重复执行次数。调大→形态学效果更强；调小→变化更轻。"
                value={params.iterations}
                min={L.iterations.min}
                max={L.iterations.max}
                onChange={(iterations) => patch({ iterations })}
              />
              {sourceKind !== "binary-mask" && params.binary ? (
                <VisualParamRow
                  label="阈值"
                  hint="二值化输入阈值。调大→更亮才进入前景；调小→前景范围更大。"
                  value={params.binaryThreshold}
                  min={L.binaryThreshold.min}
                  max={L.binaryThreshold.max}
                  onChange={(binaryThreshold) => patch({ binaryThreshold })}
                />
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">二值化输入</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                disabled={sourceKind === "binary-mask"}
                onClick={() => patch({ binary: !params.binary })}
              >
                {sourceKind === "binary-mask" ? "输入为掩码" : params.binary ? "二值开" : "灰度"}
              </Button>
            </div>

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview imageData={result} loading={computing && !!previewSource} />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
