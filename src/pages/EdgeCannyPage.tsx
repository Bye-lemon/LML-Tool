import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import type { CvPipeline } from "@/lib/cv-bench/ops";
import { processVisualPipeline } from "@/lib/visual/processing";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import type { VisualResourceKind } from "@/lib/visual/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualHubToolbar } from "@/components/visual/VisualHubLayout";
import { VisualParamRow } from "@/components/visual/VisualParamRow";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import {
  buildCannyOpenCvScript,
  CANNY_PARAM_LIMITS,
  defaultCannyParams,
  parseCannyParamsJson,
  runSobelMagnitude,
  validateCannyParams,
  type CannyParams,
} from "@/lib/edge-canny";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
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

const CANNY_TOOL_ID = "edge-canny";

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

export default function EdgeCannyPage() {
  const [params, setParams] = useVisualState<CannyParams>("edge-canny", "params", defaultCannyParams);
  const [source, setSource] = useVisualState<ImageData | null>("edge-canny", "source", null);
  const [fileLabel, setFileLabel] = useVisualState<string | null>("edge-canny", "fileLabel", null);
  const [sourceKind, setSourceKind] = useVisualState<VisualResourceKind>("edge-canny", "sourceKind", "image");
  const [dropActive, setDropActive] = useState(false);
  const [compareMode, setCompareMode] = useVisualState<VisualCompareMode>("edge-canny", "compareMode", "wipe");
  const [showSobel, setShowSobel] = useVisualState("edge-canny", "showSobel", false);
  const [status, setStatus] = useVisualState("edge-canny", "status", "选择图片开始");

  const pipeline = useMemo<CvPipeline>(
    () => ({ version: 1, ops: [{ id: "canny", type: "canny", enabled: true, ...params }] }),
    [params],
  );
  const {
    result: edges,
    computing,
    error: processingError,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !validateCannyParams(params) });

  const sobel = useMemo(() => {
    if (!source || !showSobel) return null;
    return runSobelMagnitude(source, params.l2gradient);
  }, [source, showSobel, params.l2gradient]);

  const after = showSobel ? sobel : edges;

  useVisualWorkbench({
    toolId: "edge-canny",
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
        label: "Canny 边缘掩码",
        kind: "binary-mask",
        preview: edges,
        prepare: source
          ? async (signal) => edges ?? (await processVisualPipeline(source, pipeline, { signal })).image
          : undefined,
      },
      { id: "sobel", label: "Sobel 梯度幅值", kind: "image", image: sobel },
    ],
    params: params,
  });

  useEffect(() => {
    const err = validateCannyParams(params);
    if (processingError) setStatus(processingError);
    else if (err) setStatus(err);
    else if (!source) setStatus("选择图片开始");
    else if (showSobel) setStatus("Sobel 梯度幅值对比");
    else {
      const modeLabel = compareMode === "wipe" ? "滑杆" : compareMode === "overlay" ? "叠加" : "并排";
      setStatus(`对比预览 · ${modeLabel} · 白=边缘`);
    }
  }, [params, source, compareMode, showSobel, processingError, setStatus]);

  const patch = (partial: Partial<CannyParams>) => setParams((p) => ({ ...p, ...partial }));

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

  const exportEdges = useCallback(async () => {
    if (!edges) return;
    try {
      const bytes = await imageDataToPngBytes(edges);
      const name = `${(fileLabel || "edges").replace(/\.[^.]+$/, "")}-canny.png`;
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
  }, [edges, fileLabel]);

  const exportJson = useCallback(async () => {
    const envelope = makeEnvelope(CANNY_TOOL_ID, params);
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
        notifyOperationSuccess("已下载", "edge-canny-params.json");
      }
    } catch (e) {
      notifyOperationError("保存参数失败", e);
    }
  }, [params]);

  const parseImportedCannyJson = useCallback((raw: unknown) => {
    const envelope = parseEnvelope(raw);
    const payload = envelope?.toolId === CANNY_TOOL_ID ? envelope.params : raw;
    return parseCannyParamsJson(payload);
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
        const parsed = parseImportedCannyJson(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", "需要 blurRadius、t1、t2");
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
          const parsed = parseImportedCannyJson(JSON.parse(await file.text()));
          if (!parsed) {
            notifyOperationError("JSON 无效", "需要 blurRadius、t1、t2");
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
  }, [parseImportedCannyJson, setParams]);

  const L = CANNY_PARAM_LIMITS;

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
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void exportOpenCvScript("edge-canny-opencv.py", buildCannyOpenCvScript(params))}
        >
          <FileCode className="mr-1.5 h-3.5 w-3.5" />
          导出 OpenCV 脚本
        </Button>
        <Button type="button" size="sm" disabled={!edges} onClick={() => void exportEdges()}>
          <Download className="mr-1.5 h-3.5 w-3.5" />
          导出边缘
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
            <div className="flex flex-col gap-2">
              <VisualParamRow
                label="模糊"
                hint="Canny 前的降噪模糊半径。调大→抑制噪声但边缘更钝；调小→细节更多但噪点也更容易成边。"
                value={params.blurRadius}
                min={L.blurRadius.min}
                max={L.blurRadius.max}
                onChange={(blurRadius) => patch({ blurRadius })}
              />
              <VisualParamRow
                label="t1"
                hint="Canny 低阈值，决定弱边缘保留。调大→弱边更少；调小→更多弱边缘和噪声进入。"
                value={params.t1}
                min={L.t1.min}
                max={L.t1.max}
                onChange={(t1) => patch({ t1: Math.min(t1, params.t2) })}
              />
              <VisualParamRow
                label="t2"
                hint="Canny 高阈值，决定强边缘种子。调大→只保留更强边；调小→边缘更密集。"
                value={params.t2}
                min={L.t2.min}
                max={L.t2.max}
                onChange={(t2) => patch({ t2: Math.max(t2, params.t1) })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">L2 梯度</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => patch({ l2gradient: !params.l2gradient })}
              >
                {params.l2gradient ? "L2" : "L1"}
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">Sobel 预览</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                disabled={!source}
                onClick={() => setShowSobel((v) => !v)}
              >
                {showSobel ? "Sobel 开" : "Sobel 关"}
              </Button>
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
              loading={computing && !!source && !showSobel}
              before={source}
              after={after}
              mode={compareMode}
              onModeChange={setCompareMode}
              emptyText={showSobel ? "加载图片后显示 Sobel 对比" : "加载图片后显示边缘对比"}
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
