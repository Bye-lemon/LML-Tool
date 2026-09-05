import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { useEffect, useMemo, useRef, useState } from "react";

import { Link } from "react-router-dom";

import { Sparkles, Wand2 } from "lucide-react";

import { ToolPageHead } from "@/components/layout/ToolPageHead";

import { ImageGenPreview } from "@/components/image-gen/ImageGenPreview";

import { ImageGenPromptBar } from "@/components/image-gen/ImageGenPromptBar";

import { ImageGenSidebar } from "@/components/image-gen/ImageGenSidebar";

import {
  ImageGenMaskEditor,
  type ImageGenMaskEditorHandle,
  type MaskStroke,
} from "@/components/image-gen/ImageGenMaskEditor";
import { Button } from "@/components/ui/button";
import { QueryErrorState } from "@/components/layout/QueryErrorState";

import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";

import { PageShell } from "@/components/layout/PageShell";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { ROUTES } from "@/lib/routes";

import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import { base64ToUint8Array } from "@/lib/base64";
import { imageHasAlphaChannel } from "@/lib/image-format";
import { showSystemNotification } from "@/lib/system-notification";

import { encodeFileAsBase64, syncFileReadAllowlist } from "@/lib/tauri-commands";

import { useEditGptImagesMutation, useGenerateGptImagesMutation } from "@/hooks/useMutations";

import { useImageGenServicesQuery } from "@/hooks/useQueries";

import type { GeneratedImageDto } from "@/lib/tauri-commands";
import { decodeImageBytes } from "@/lib/visual/image-io";
import { stageVisualAsset } from "@/lib/visual/image-gen-bridge";
import type { VisualResource } from "@/lib/visual/workspace";

function imageFileResource(path: string, index: number): VisualResource {
  return {
    id: index === 0 ? "source" : `input-${index}`,
    label: `生成输入 ${index + 1}`,
    kind: "image",
    prepare: async (signal) => {
      signal.throwIfAborted();
      await syncFileReadAllowlist(path);
      const bytes = base64ToUint8Array(await encodeFileAsBase64(path, false));
      signal.throwIfAborted();
      return (await decodeImageBytes(bytes)).imageData;
    },
  };
}

export default function ImageGenPage() {
  const {
    data: servicesData,
    isLoading: servicesLoading,
    error: servicesError,
    refetch: refetchServices,
  } = useImageGenServicesQuery();

  const generateMutation = useGenerateGptImagesMutation();

  const editMutation = useEditGptImagesMutation();

  const maskEditorRef = useRef<ImageGenMaskEditorHandle | null>(null);
  const [maskStrokes, setMaskStrokes] = useVisualState<MaskStroke[]>("image-gen", "maskStrokes", []);
  const [showEditDraft, setShowEditDraft] = useVisualState("image-gen", "showEditDraft", true);
  const submitInFlight = useRef(false);
  const [preparingMask, setPreparingMask] = useState(false);

  const services = useMemo(() => servicesData?.services ?? [], [servicesData?.services]);

  const [serviceId, setServiceId] = useVisualState("image-gen", "serviceId", "");

  const [quality, setQuality] = useVisualState("image-gen", "quality", "auto");

  const [aspectRatio, setAspectRatio] = useVisualState("image-gen", "aspectRatio", "auto");

  const [count, setCount] = useVisualState("image-gen", "count", "1");

  const [background, setBackground] = useVisualState("image-gen", "background", "auto");

  const [outputFormat, setOutputFormat] = useVisualState("image-gen", "outputFormat", "png");

  const [mode, setMode] = useVisualState<ImageGenMode>("image-gen", "mode", "generate");

  const [prompt, setPrompt] = useVisualState("image-gen", "prompt", "");

  const [referenceImagePaths, setReferenceImagePaths] = useVisualState<string[]>(
    "image-gen",
    "referenceImagePaths",
    [],
  );

  const [editImagePaths, setEditImagePaths] = useVisualState<string[]>("image-gen", "editImagePaths", []);

  const [maskPath, setMaskPath] = useVisualState<string | null>("image-gen", "maskPath", null);

  const [sourceImageSrc, setSourceImageSrc] = useState<string | null>(null);

  const [referencePreviewSrc, setReferencePreviewSrc] = useState<string | null>(null);

  const [results, setResults] = useVisualState<GeneratedImageDto[]>("image-gen", "results", []);

  const [selectedIndex, setSelectedIndex] = useVisualState("image-gen", "selectedIndex", 0);
  const [resultContext, setResultContext] = useVisualState<{ params: unknown; parents: VisualResource[] } | null>(
    "image-gen",
    "resultContext",
    null,
  );

  useVisualWorkbench({
    toolId: "image-gen",
    params: { mode, prompt, quality, aspectRatio, outputFormat, serviceId },
    inputs: [
      {
        id: "reference",
        label: "生成参考图",
        accept: ["image"],
        receive: async (asset) => {
          const path = await stageVisualAsset(asset);
          setReferenceImagePaths((previous) => {
            if (previous.includes(path)) return previous;
            if (previous.length >= 16) throw new Error("参考图已达到 16 张，请先移除不需要的参考图");
            return [...previous, path];
          });
          setMode("generate");
        },
      },
      {
        id: "edit",
        label: "编辑原图",
        accept: ["image"],
        receive: async (asset) => {
          const path = await stageVisualAsset(asset);
          setEditImagePaths([path]);
          setMode("edit");
          setMaskPath(null);
          setMaskStrokes([]);
          setShowEditDraft(true);
        },
      },
      {
        id: "mask",
        label: "编辑蒙版",
        accept: ["binary-mask", "alpha-mask"],
        receive: async (asset) => {
          if (!editImagePaths.length) throw new Error("请先为生成工作台共享或选择编辑原图，再添加蒙版");
          await syncFileReadAllowlist(editImagePaths[0]);
          const original = await decodeImageBytes(
            base64ToUint8Array(await encodeFileAsBase64(editImagePaths[0], false)),
          );
          if (original.imageData.width !== asset.image.width || original.imageData.height !== asset.image.height)
            throw new Error("蒙版尺寸必须与编辑原图一致");
          const path = await stageVisualAsset(asset, true);
          setMaskPath(path);
          setMaskStrokes([]);
          setMode("edit");
          setShowEditDraft(true);
        },
      },
    ],
    resources: [
      ...(mode === "edit" ? editImagePaths : referenceImagePaths).map((path, index) => ({
        id: index === 0 ? "source" : `input-${index}`,
        label: `${mode === "edit" ? "编辑原图" : "参考图"} ${index + 1}`,
        kind: "image" as const,
        thumbnailUrl: index === 0 ? ((mode === "edit" ? sourceImageSrc : referencePreviewSrc) ?? undefined) : undefined,
        prepare: async (signal: AbortSignal) => {
          signal.throwIfAborted();
          await syncFileReadAllowlist(path);
          return (await decodeImageBytes(base64ToUint8Array(await encodeFileAsBase64(path, false)))).imageData;
        },
      })),
      ...results.map((result, index) => ({
        id: `generated-${index}`,
        label: `生成结果 ${index + 1}`,
        kind: "image" as const,
        params: resultContext?.params ?? null,
        parents: resultContext?.parents ?? [],
        thumbnailUrl: `data:image/${result.output_format === "jpeg" ? "jpeg" : result.output_format === "webp" ? "webp" : "png"};base64,${result.b64}`,
        prepare: async (signal: AbortSignal) => {
          signal.throwIfAborted();
          return (await decodeImageBytes(base64ToUint8Array(result.b64))).imageData;
        },
      })),
    ],
  });

  const sidebarImagePaths = mode === "generate" ? referenceImagePaths : editImagePaths;

  const setSidebarImagePaths = mode === "generate" ? setReferenceImagePaths : setEditImagePaths;

  useEffect(() => {
    if (!serviceId && services.length > 0) {
      const active = servicesData?.active?.trim();

      const fallback = services.find((s) => s.id === active)?.id ?? services[0].id;

      setServiceId(fallback);
    }
  }, [serviceId, services, servicesData?.active, setServiceId]);

  useEffect(() => {
    let cancelled = false;

    const first = editImagePaths[0];

    if (!first) {
      setSourceImageSrc(null);

      return;
    }

    void syncFileReadAllowlist(first)
      .then(() => encodeFileAsBase64(first, true))

      .then((dataUrl) => {
        if (!cancelled) setSourceImageSrc(dataUrl);
      })

      .catch((err) => {
        if (!cancelled) {
          setSourceImageSrc(null);

          notifyOperationError("加载原图失败", err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [editImagePaths]);

  useEffect(() => {
    let cancelled = false;

    const first = referenceImagePaths[0];

    if (!first) {
      setReferencePreviewSrc(null);

      return;
    }

    void syncFileReadAllowlist(first)
      .then(() => encodeFileAsBase64(first, true))

      .then((dataUrl) => {
        if (!cancelled) setReferencePreviewSrc(dataUrl);
      })

      .catch(() => {
        if (!cancelled) setReferencePreviewSrc(null);
      });

    return () => {
      cancelled = true;
    };
  }, [referenceImagePaths]);

  const busy = generateMutation.isPending || editMutation.isPending || servicesLoading || preparingMask;

  const noServices = services.length === 0 && !servicesLoading && !servicesError;
  const serviceUnavailable = services.length === 0;

  const sharedReq = useMemo(
    () => ({
      service_id: serviceId,

      quality,

      aspect_ratio: aspectRatio,

      count: Number(count),

      background,

      output_format: outputFormat,
    }),

    [aspectRatio, background, count, outputFormat, quality, serviceId],
  );

  const showMaskEditor = mode === "edit" && showEditDraft && !!sourceImageSrc;

  const handleModeChange = (value: string) => {
    if (busy || submitInFlight.current) return;
    if (value === "generate" || value === "edit") {
      setMode(value);

      setResults([]);

      setSelectedIndex(0);
      setShowEditDraft(true);
    }
  };

  const handleSubmit = async () => {
    if (busy || submitInFlight.current) return;
    if (!serviceId) {
      notifyOperationError(mode === "generate" ? "无法生成" : "无法修改", "请先配置并选择服务。");

      return;
    }

    if (!prompt.trim()) {
      notifyOperationError(mode === "generate" ? "无法生成" : "无法修改", "请输入 prompt。");

      return;
    }

    if (mode === "generate") {
      submitInFlight.current = true;
      try {
        const images = await generateMutation.mutateAsync({
          ...sharedReq,

          prompt: prompt.trim(),

          reference_image_paths: referenceImagePaths.length > 0 ? referenceImagePaths : undefined,
        });

        setResultContext({
          params: {
            ...sharedReq,
            mode: "generate",
            prompt: prompt.trim(),
            reference_image_paths: [...referenceImagePaths],
          },
          parents: referenceImagePaths.map(imageFileResource),
        });
        setResults(images);

        setSelectedIndex(0);

        notifyOperationSuccess("生成完成", `共 ${images.length} 张图片`);

        if (background === "transparent" && images[0] && !imageHasAlphaChannel(base64ToUint8Array(images[0].b64))) {
          toast.info(
            "透明背景未生效",
            "返回图片不含透明通道；预览棋盘格仅为样式，不会写入文件。请确认网关是否支持 background=transparent。",
          );
        }

        void showSystemNotification("GPT-Image 生成完成", `共 ${images.length} 张图片已就绪`);
      } catch (err) {
        notifyOperationError("生成失败", err);
      } finally {
        submitInFlight.current = false;
      }

      return;
    }

    if (editImagePaths.length === 0) {
      notifyOperationError("无法修改", "请在侧栏上传至少一张原图。");

      return;
    }

    submitInFlight.current = true;
    setPreparingMask(true);
    try {
      let maskBase64: string | null | undefined;
      if (!maskPath && maskStrokes.length > 0) {
        maskBase64 = await maskEditorRef.current?.exportMaskBase64();
        if (!maskBase64) throw new Error("蒙版尚未就绪，请等待原图加载后重试。");
      }
      const images = await editMutation.mutateAsync({
        ...sharedReq,

        prompt: prompt.trim(),

        image_paths: editImagePaths,

        mask_path: maskPath,

        mask_base64: maskBase64 ?? undefined,
      });

      setResultContext({
        params: {
          ...sharedReq,
          mode: "edit",
          prompt: prompt.trim(),
          image_paths: [...editImagePaths],
          mask_path: maskPath,
          maskStrokes: structuredClone(maskStrokes),
        },
        parents: editImagePaths.map(imageFileResource),
      });
      setResults(images);
      setShowEditDraft(false);

      setSelectedIndex(0);

      notifyOperationSuccess("修改完成", `共 ${images.length} 张图片`);

      if (background === "transparent" && images[0] && !imageHasAlphaChannel(base64ToUint8Array(images[0].b64))) {
        toast.info(
          "透明背景未生效",
          "返回图片不含透明通道；预览棋盘格仅为样式，不会写入文件。请确认网关是否支持 background=transparent。",
        );
      }

      void showSystemNotification("GPT-Image 修改完成", `共 ${images.length} 张图片已就绪`);
    } catch (err) {
      notifyOperationError("修改失败", err);
    } finally {
      submitInFlight.current = false;
      setPreparingMask(false);
    }
  };

  const workspace = (
    <>
      <div className="flex min-h-0 flex-1 gap-3">
        <ImageGenSidebar
          mode={mode}
          serviceId={serviceId}
          onServiceIdChange={setServiceId}
          services={services}
          quality={quality}
          onQualityChange={setQuality}
          aspectRatio={aspectRatio}
          onAspectRatioChange={setAspectRatio}
          count={count}
          onCountChange={setCount}
          background={background}
          onBackgroundChange={setBackground}
          outputFormat={outputFormat}
          onOutputFormatChange={setOutputFormat}
          imagePaths={sidebarImagePaths}
          onImagePathsChange={(paths) => {
            setSidebarImagePaths(paths);

            if (mode === "edit" && paths[0] !== editImagePaths[0]) {
              setMaskPath(null);
              setMaskStrokes([]);
              setSourceImageSrc(null);
              setResults([]);
              setShowEditDraft(true);
            }
          }}
          maskPath={maskPath}
          onMaskPathChange={setMaskPath}
          disabled={serviceUnavailable || busy}
        />

        <main className="flex min-h-0 min-w-0 flex-1 flex-col px-1">
          {mode === "edit" && results.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="mb-2 self-start"
              disabled={busy}
              onClick={() => setShowEditDraft((value) => !value)}
            >
              {showEditDraft ? "查看修改结果" : "返回编辑"}
            </Button>
          )}
          {mode === "edit" && sourceImageSrc && (
            <div className={showMaskEditor ? "flex min-h-0 flex-1 flex-col" : "hidden"} inert={busy}>
              <ImageGenMaskEditor
                ref={maskEditorRef}
                imageSrc={sourceImageSrc}
                strokes={maskStrokes}
                onStrokesChange={setMaskStrokes}
              />
            </div>
          )}
          {!showMaskEditor && (
            <ImageGenPreview
              mode={mode}
              results={results}
              selectedIndex={selectedIndex}
              onSelectedIndexChange={setSelectedIndex}
              sourceImageSrc={sourceImageSrc}
              referencePreviewSrc={referencePreviewSrc}
              requestedTransparent={background === "transparent"}
            />
          )}
        </main>
      </div>

      {busy && (
        <p role="status" className="text-muted-foreground text-sm">
          {generateMutation.isPending
            ? "正在生成图片…"
            : editMutation.isPending
              ? "正在修改图片…"
              : preparingMask
                ? "准备蒙版…"
                : "加载生图服务…"}
        </p>
      )}
      <ImageGenPromptBar
        mode={mode}
        value={prompt}
        onChange={setPrompt}
        onSubmit={() => void handleSubmit()}
        requireSourceImage={mode === "edit"}
        hasSourceImage={editImagePaths.length > 0}
        disabled={serviceUnavailable}
        busy={busy}
      />
    </>
  );

  return (
    <PageShell wide className="relative flex min-h-[calc(100dvh-6rem)] flex-col gap-3 p-4">
      <ToolPageHead kicker="AI" title="GPT-Image 生图" className="mb-4" />
      {servicesError && (
        <QueryErrorState title="加载生图服务失败" error={servicesError} onRetry={() => void refetchServices()} />
      )}

      {noServices ? (
        <Alert>
          <Sparkles className="h-4 w-4" />

          <AlertTitle>尚未配置服务</AlertTitle>

          <AlertDescription>
            <Link to={ROUTES.settingsSection("image-gen")} className="text-primary underline-offset-4 hover:underline">
              设置 → GPT-Image
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      <Tabs value={mode} onValueChange={handleModeChange} className="flex min-h-0 flex-1 flex-col gap-3">
        <TabsList className="mb-4 grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="generate" className="gap-2" disabled={busy}>
            <Sparkles className="h-4 w-4" />
            生成
          </TabsTrigger>

          <TabsTrigger value="edit" className="gap-2" disabled={busy}>
            <Wand2 className="h-4 w-4" />
            修改
          </TabsTrigger>
        </TabsList>

        <TabsContent value="generate" className="mt-0 flex min-h-0 flex-1 flex-col gap-3">
          {workspace}
        </TabsContent>

        <TabsContent value="edit" className="mt-0 flex min-h-0 flex-1 flex-col gap-3">
          {workspace}
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
