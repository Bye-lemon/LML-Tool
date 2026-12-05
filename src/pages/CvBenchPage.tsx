import { writePathBytes } from "@/lib/native-file-io";
import { OpEditor } from "@/components/cv-bench/OpEditor";
import { Sortable, SortableContent, SortableItem, SortableItemHandle } from "@/components/ui/sortable";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Slider } from "@/components/ui/slider";
import { VisualComparePreview, type VisualCompareMode } from "@/components/visual/VisualComparePreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { VisualJsonImport } from "@/components/visual/VisualJsonImport";
import { VisualWorkbench } from "@/components/visual/VisualWorkbench";
import { useVisualPipelinePreview } from "@/hooks/useVisualPipelinePreview";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { resolvePath } from "@/lib/base64";
import {
  buildCvBenchOpenCvScript,
  createDefaultPipeline,
  createDistTransformPreset,
  resultExportFilename,
  runPipelineBatch,
  serializePipeline,
  validatePipeline,
  type CvOp,
  type CvOpType,
  type CvPipeline,
} from "@/lib/cv-bench";
import { createOp, OP_LABELS, pipelineOutputKind } from "@/lib/cv-bench/editor-model";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { readPathBytes } from "@/lib/native-file-io";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import {
  basenameFromPath,
  classifyImageName,
  decodeImageBytes,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { OPENCV_ENGINE } from "@/lib/visual/opencv-runtime";
import { downsampleForPreview } from "@/lib/visual/preview";
import { processVisualImage } from "@/lib/visual/processing";
import { getVisualAsset, type VisualResourceKind } from "@/lib/visual/workspace";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode,
  GripVertical,
  Plus,
  RotateCcw,
} from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

interface LoadedImage {
  label: string;
  kind: VisualResourceKind;
  file?: File;
  path?: string;
  assetId?: string;
}

async function loadBenchImage(item: LoadedImage): Promise<ImageData> {
  if (item.assetId) {
    const asset = getVisualAsset(item.assetId);
    if (!asset) throw new Error("共享图像已不可用");
    return asset.image;
  }
  const bytes = item.file
    ? new Uint8Array(await item.file.arrayBuffer())
    : item.path
      ? await readPathBytes(item.path)
      : null;
  if (!bytes) throw new Error("图片来源无效");
  return (await decodeImageBytes(bytes, item.label)).imageData;
}

export default function CvBenchPage() {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [images, setImages] = useVisualState<LoadedImage[]>("cv-bench", "images", []);
  const [index, setIndex] = useVisualState("cv-bench", "index", 0);
  const [pipeline, setPipeline] = useVisualState<CvPipeline>("cv-bench", "pipeline", createDefaultPipeline);
  const [dropActive, setDropActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exportStatus, setStatus] = useState("");
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [addType, setAddType] = useState<CvOpType>("hsvInRange");
  const [compareMode, setCompareMode] = useState<VisualCompareMode>("wipe");
  const [loaded, setLoaded] = useState<{ item: LoadedImage; image: ImageData } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const job = useRef<AbortController | null>(null);
  const current = images[index] ?? null;
  const source = loaded?.item === current ? loaded.image : null;
  const previewSource = useMemo(() => (source ? downsampleForPreview(source).image : null), [source]);
  const {
    result: fullOutput,
    preview: output,
    computing,
    error: processingError,
    progress,
  } = useVisualPipelinePreview(source, pipeline, { enabled: !busy });

  const [previousImage, setPreviousImage] = useState(current);
  if (previousImage !== current) {
    setPreviousImage(current);
    setLoaded(null);
    setLoadError(null);
  }
  useEffect(() => {
    let active = true;
    if (current)
      void loadBenchImage(current)
        .then((image) => {
          if (active) setLoaded({ item: current, image });
        })
        .catch((error: unknown) => {
          if (active) setLoadError(error instanceof Error ? error.message : String(error));
        });
    return () => {
      active = false;
    };
  }, [current]);
  useEffect(
    () => () => {
      job.current?.abort();
    },
    [],
  );

  useVisualWorkbench({
    toolId: "cv-bench",
    inputs: [
      {
        id: "source",
        label: "加入图片队列",
        accept: ["image", "binary-mask", "alpha-mask"],
        receive: (asset) => {
          setImages((previous) => [...previous, { label: asset.label, assetId: asset.id, kind: asset.kind }]);
          setIndex(images.length);
        },
      },
    ],
    resources: [
      { id: "source", label: current?.label ?? "输入图像", kind: current?.kind ?? "image", image: source },
      {
        id: "result",
        label: "管线结果",
        kind: pipelineOutputKind(pipeline, current?.kind ?? "image"),
        preview: output,
        image: fullOutput,
        prepare: async (signal) =>
          source ? (fullOutput ?? (await processVisualImage(source, pipeline, { signal }))) : null,
      },
    ],
    params: { engine: OPENCV_ENGINE, pipeline },
  });

  const enabledOps = pipeline.ops.filter((op) => op.enabled).length;
  const status = busy
    ? exportStatus
    : !current
      ? ""
      : loadError ||
        processingError ||
        (!source
          ? "解码中…"
          : computing
            ? progress
              ? `第 ${progress.index + 1} 步 ${progress.type}`
              : "计算中…"
            : enabledOps === 0
              ? "无启用算子，输出原图 · 预览≤1024"
              : "预览≤1024");

  const appendImages = useCallback(
    (items: LoadedImage[]) => {
      const valid = items.filter((item) => item.assetId || classifyImageName(item.label));
      if (!valid.length) {
        notifyOperationError("无有效图片", "请选择 png / jpg / webp / bmp");
        return;
      }
      setImages((previous) => [...previous, ...valid]);
      setBatchStatus(null);
    },
    [setImages],
  );

  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      appendImages(Array.from(fileList, (file) => ({ label: file.name, file, kind: "image" as const })));
    },
    [appendImages],
  );

  const pickNative = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const picked = await openDialog({
        multiple: true,
        filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
      });
      if (!picked) return;
      const paths = (Array.isArray(picked) ? picked : [picked]).map((p) => resolvePath(p)).filter(Boolean);
      appendImages(paths.map((path) => ({ label: basenameFromPath(path), path, kind: "image" })));
    } catch (error) {
      notifyOperationError("打开失败", error);
    }
  }, [appendImages]);

  const updateOp = (id: string, next: CvOp) => {
    setPipeline((p) => ({ ...p, ops: p.ops.map((o) => (o.id === id ? next : o)) }));
  };

  const removeOp = (id: string) => {
    setPipeline((p) => ({ ...p, ops: p.ops.filter((o) => o.id !== id) }));
  };

  const moveOp = (id: string, offset: -1 | 1) => {
    setPipeline((p) => {
      const index = p.ops.findIndex((op) => op.id === id);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= p.ops.length) return p;
      const ops = [...p.ops];
      [ops[index], ops[target]] = [ops[target], ops[index]];
      return { ...p, ops };
    });
  };

  const exportResult = useCallback(async () => {
    if (!source || !current) return;
    const controller = new AbortController();
    job.current = controller;
    const cached = fullOutput;
    setBusy(true);
    try {
      const full = cached ?? (await processVisualImage(source, pipeline, { signal: controller.signal }));
      controller.signal.throwIfAborted();
      const bytes = await imageDataToPngBytes(full);
      controller.signal.throwIfAborted();
      const name = resultExportFilename(current.label);
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["png"]);
        if (!savePath) return;
        controller.signal.throwIfAborted();
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.png`;
        if (finalPath !== savePath) await api.syncFileSaveAllowlist(finalPath);
        await writePathBytes(finalPath, bytes);
        notifyOperationSuccess("已保存", name);
      } else {
        await downloadBytes(bytes, "image/png", name);
      }
    } catch (error) {
      if (!controller.signal.aborted) notifyOperationError("导出失败", error);
    } finally {
      if (job.current === controller) job.current = null;
      setBusy(false);
    }
  }, [source, current, fullOutput, pipeline]);

  const exportAllResults = useCallback(async () => {
    if (!images.length) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setBatchStatus(null);
    try {
      setStatus(`导出中 0/${images.length}`);
      const summary = await runPipelineBatch(
        images.map((item) => ({ label: item.label, load: () => loadBenchImage(item) })),
        pipeline,
        {
          signal: controller.signal,
          onProgress: (completed, total) => setStatus(`导出中 ${completed}/${total}`),
          onResult: async (item) => {
            const bytes = await imageDataToPngBytes(item.imageData);
            controller.signal.throwIfAborted();
            if ((await downloadBytes(bytes, "image/png", item.filename)) === false) {
              throw new Error("文件未保存：保存已取消或写入失败");
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          },
        },
      );
      const failures = summary.failures.map((item) => `${item.label}：${item.error}`).join("；");
      const action = isTauriRuntime() ? "已导出" : "已提交浏览器下载";
      setBatchStatus(`${action} ${summary.succeeded}/${images.length} 张${failures ? "；失败：" + failures : ""}`);
      if (!summary.failures.length && isTauriRuntime()) notifyOperationSuccess("已导出全部", `${summary.succeeded} 张`);
    } catch (error) {
      if (controller.signal.aborted) setBatchStatus("已取消批量导出，已完成的文件保留");
      else {
        setBatchStatus(error instanceof Error ? error.message : String(error));
        notifyOperationError("批量导出失败", error);
      }
    } finally {
      if (job.current === controller) job.current = null;
      setBusy(false);
    }
  }, [images, pipeline]);

  const exportPipeline = useCallback(async () => {
    const name = "cv-pipeline.json";
    try {
      const text = serializePipeline(validatePipeline(pipeline));
      if (isTauriRuntime()) {
        let savePath: string | null = null;
        try {
          savePath = await saveDialog({ defaultPath: name, filters: [{ name: "JSON", extensions: ["json"] }] });
        } catch {
          savePath = await api.pickSaveFileForDecode(name);
        }
        if (!savePath) return;
        await api.syncFileSaveAllowlist(savePath);
        await api.writeTextToFile(text, savePath);
        notifyOperationSuccess("管线已保存");
      } else {
        await downloadBytes(new TextEncoder().encode(text), "application/json", name);
      }
    } catch (e) {
      notifyOperationError("保存管线失败", e);
    }
  }, [pipeline]);

  const importPipeline = useCallback(
    async (text: string) => {
      try {
        const parsed = validatePipeline(JSON.parse(text));
        setPipeline(parsed);
        notifyOperationSuccess("已载入管线");
      } catch (error) {
        notifyOperationError("导入失败", error);
      }
    },
    [setPipeline],
  );

  const exportScript = useCallback(async () => {
    try {
      await exportOpenCvScript("cv-bench-opencv.py", buildCvBenchOpenCvScript(pipeline));
    } catch (error) {
      notifyOperationError("脚本导出失败", error);
    }
  }, [pipeline]);

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="图像调试台"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={images.length === 0 || busy}
              onClick={() => {
                setImages([]);
                setIndex(0);
              }}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除图片
            </Button>
            <VisualJsonImport onImport={importPipeline} label="导入管线" />
            <Button type="button" variant="outline" size="sm" onClick={() => void exportPipeline()}>
              导出管线
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void exportScript()}>
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!source || busy || !!processingError}
              onClick={() => void exportResult()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出结果
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={images.length === 0 || busy}
              onClick={() => void exportAllResults()}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出全部结果
            </Button>
            {busy ? (
              <Button type="button" variant="outline" size="sm" onClick={() => job.current?.abort()}>
                取消处理
              </Button>
            ) : null}
          </div>
        }
      />

      <VisualWorkbench storageKey="CvBench">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="text-base">图片</CardTitle>
              {images.length > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">{images.length} 张</span>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <VisualImageDropzone
                active={dropActive}
                hasImage={images.length > 0}
                label={current ? `${index + 1}/${images.length} · ${current.label}` : null}
                multiple
                hint="可多选；支持 png / jpg / webp / bmp"
                disabled={busy}
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative()}
                onDragState={setDropActive}
                onFiles={(f) => void loadFiles(f)}
              />
              {images.length > 1 ? (
                <div className="flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={index <= 0 || busy}
                    ref={previousRef}
                    aria-label="上一张图片"
                    onClick={(event) => navigate("previous", event.currentTarget, () => setIndex((i) => i - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Slider
                    aria-label="当前图片"
                    disabled={busy}
                    min={0}
                    max={images.length - 1}
                    value={[index]}
                    onValueChange={(e) => setIndex(Number(e[0]))}
                    className="accent-primary h-1.5 flex-1"
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={index >= images.length - 1 || busy}
                    ref={nextRef}
                    aria-label="下一张图片"
                    onClick={(event) => navigate("next", event.currentTarget, () => setIndex((i) => i + 1))}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
              {status && (
                <p className="text-muted-foreground text-xs" role="status">
                  {status}
                </p>
              )}
              {batchStatus ? (
                <p className="text-muted-foreground text-xs" role="status">
                  {batchStatus}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card
            role="group"
            aria-label="算子管线"
            aria-busy={busy}
            aria-disabled={busy}
            inert={busy}
            className={busy ? "opacity-70" : undefined}
          >
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="text-base">算子管线</CardTitle>
              {pipeline.ops.length > 0 ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {pipeline.ops.length} 步 · {enabledOps} 启用
                </span>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => setPipeline(createDefaultPipeline())}
                >
                  HSV 预设
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  onClick={() => setPipeline(createDistTransformPreset())}
                >
                  距离变换预设
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <NativeSelect
                  aria-label="添加算子类型"
                  className="border-input bg-background h-8 flex-1 rounded-md border px-2 text-sm"
                  value={addType}
                  onChange={(e) => setAddType(e.target.value as CvOpType)}
                >
                  {(Object.keys(OP_LABELS) as CvOpType[]).map((t) => (
                    <NativeSelectOption key={t} value={t}>
                      {OP_LABELS[t]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button
                  type="button"
                  size="sm"
                  className="h-8"
                  onClick={() => setPipeline((p) => ({ ...p, ops: [...p.ops, createOp(addType)] }))}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  添加
                </Button>
              </div>
              <Sortable
                value={pipeline.ops}
                getItemValue={(op: CvOp) => op.id}
                onValueChange={(ops) => setPipeline((current) => ({ ...current, ops }))}
              >
                <SortableContent className="flex flex-col gap-2">
                  {pipeline.ops.map((op, index) => (
                    <SortableItem key={op.id} value={op.id}>
                      <OpEditor
                        op={op}
                        onChange={(next) => updateOp(op.id, next)}
                        onRemove={() => removeOp(op.id)}
                        onMoveUp={() => moveOp(op.id, -1)}
                        onMoveDown={() => moveOp(op.id, 1)}
                        moveUpDisabled={index === 0}
                        moveDownDisabled={index === pipeline.ops.length - 1}
                        dragHandle={
                          <SortableItemHandle
                            aria-label={`拖动排序 ${OP_LABELS[op.type]}`}
                            className="focus-windows text-muted-foreground h-8 rounded px-2"
                          >
                            <GripVertical className="size-4" />
                          </SortableItemHandle>
                        }
                      />
                    </SortableItem>
                  ))}
                </SortableContent>
              </Sortable>
            </CardContent>
          </Card>
        </div>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">对比预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualComparePreview
              before={previewSource}
              after={output}
              canvasLabel="视觉流水线输入与输出对比"
              mode={compareMode}
              onModeChange={setCompareMode}
              loading={busy || (!source && !!current && !loadError) || (computing && !!previewSource)}
              emptyText={current ? "配置管线后显示输入/输出对比" : "加载图片后显示输入/输出对比"}
              className="min-h-[18rem] flex-1"
            />
          </CardContent>
        </Card>
      </VisualWorkbench>
    </PageShell>
  );
}
