import { useEffect, useMemo, useRef, useState } from "react";



import { Link } from "react-router-dom";



import { Sparkles, Wand2 } from "lucide-react";



import { ToolPageHead } from "@/components/layout/ToolPageHead";

import { ImageGenPreview } from "@/components/image-gen/ImageGenPreview";



import { ImageGenPromptBar } from "@/components/image-gen/ImageGenPromptBar";



import { ImageGenSidebar } from "@/components/image-gen/ImageGenSidebar";



import type { ImageGenMaskEditorHandle } from "@/components/image-gen/ImageGenMaskEditor";



import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";



import { PageShell } from "@/components/layout/PageShell";



import { LoadingOverlay } from "@/components/layout/motion";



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



export default function ImageGenPage() {

  const { data: servicesData, isLoading: servicesLoading } = useImageGenServicesQuery();

  const generateMutation = useGenerateGptImagesMutation();

  const editMutation = useEditGptImagesMutation();

  const maskEditorRef = useRef<ImageGenMaskEditorHandle | null>(null);



  const services = useMemo(() => servicesData?.services ?? [], [servicesData?.services]);

  const [serviceId, setServiceId] = useState("");

  const [quality, setQuality] = useState("auto");

  const [aspectRatio, setAspectRatio] = useState("auto");

  const [count, setCount] = useState("1");

  const [background, setBackground] = useState("auto");

  const [outputFormat, setOutputFormat] = useState("png");

  const [mode, setMode] = useState<ImageGenMode>("generate");

  const [prompt, setPrompt] = useState("");

  const [referenceImagePaths, setReferenceImagePaths] = useState<string[]>([]);

  const [editImagePaths, setEditImagePaths] = useState<string[]>([]);

  const [maskPath, setMaskPath] = useState<string | null>(null);

  const [sourceImageSrc, setSourceImageSrc] = useState<string | null>(null);

  const [referencePreviewSrc, setReferencePreviewSrc] = useState<string | null>(null);

  const [results, setResults] = useState<GeneratedImageDto[]>([]);

  const [selectedIndex, setSelectedIndex] = useState(0);



  const sidebarImagePaths = mode === "generate" ? referenceImagePaths : editImagePaths;

  const setSidebarImagePaths = mode === "generate" ? setReferenceImagePaths : setEditImagePaths;



  useEffect(() => {

    if (!serviceId && services.length > 0) {

      const active = servicesData?.active?.trim();

      const fallback = services.find((s) => s.id === active)?.id ?? services[0].id;

      setServiceId(fallback);

    }

  }, [serviceId, services, servicesData?.active]);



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



  const busy = generateMutation.isPending || editMutation.isPending || servicesLoading;

  const noServices = services.length === 0 && !servicesLoading;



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



  const showMaskEditor = mode === "edit" && results.length === 0 && !!sourceImageSrc;



  const handleModeChange = (value: string) => {

    if (value === "generate" || value === "edit") {

      setMode(value);

      setResults([]);

      setSelectedIndex(0);

    }

  };



  const handleSubmit = async () => {

    if (!serviceId) {

      notifyOperationError(mode === "generate" ? "无法生成" : "无法修改", "请先配置并选择服务。");

      return;

    }

    if (!prompt.trim()) {

      notifyOperationError(mode === "generate" ? "无法生成" : "无法修改", "请输入 prompt。");

      return;

    }



    if (mode === "generate") {

      try {

        const images = await generateMutation.mutateAsync({

          ...sharedReq,

          prompt: prompt.trim(),

          reference_image_paths:

            referenceImagePaths.length > 0 ? referenceImagePaths : undefined,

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

      }

      return;

    }



    if (editImagePaths.length === 0) {

      notifyOperationError("无法修改", "请在侧栏上传至少一张原图。");

      return;

    }



    let maskBase64: string | null | undefined;

    if (!maskPath && maskEditorRef.current?.hasMask()) {

      maskBase64 = await maskEditorRef.current.exportMaskBase64();

    }



    try {

      const images = await editMutation.mutateAsync({

        ...sharedReq,

        prompt: prompt.trim(),

        image_paths: editImagePaths,

        mask_path: maskPath,

        mask_base64: maskBase64 ?? undefined,

      });

      setResults(images);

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

            if (mode === "edit" && paths.length === 0) {

              setMaskPath(null);

              maskEditorRef.current?.clearMask();

            }

          }}

          maskPath={maskPath}

          onMaskPathChange={setMaskPath}

          disabled={noServices || busy}

        />



        <main className="flex min-h-0 min-w-0 flex-1 flex-col px-1">

          <ImageGenPreview

            mode={mode}

            results={results}

            selectedIndex={selectedIndex}

            onSelectedIndexChange={setSelectedIndex}

            sourceImageSrc={sourceImageSrc}

            referencePreviewSrc={referencePreviewSrc}

            showMaskEditor={showMaskEditor}

            maskEditorRef={maskEditorRef}

            requestedTransparent={background === "transparent"}

          />

        </main>

      </div>



      <ImageGenPromptBar

        mode={mode}

        value={prompt}

        onChange={setPrompt}

        onSubmit={() => void handleSubmit()}

        requireSourceImage={mode === "edit"}

        hasSourceImage={editImagePaths.length > 0}

        disabled={noServices}

        busy={busy}

      />

    </>

  );



  return (

    <PageShell wide className="relative flex min-h-[calc(100dvh-6rem)] flex-col gap-3 p-4">

      <LoadingOverlay

        show={busy}

        label={generateMutation.isPending ? "正在生成…" : editMutation.isPending ? "正在修改…" : "加载中…"}

      />



      <ToolPageHead kicker="AI" title="GPT-Image 生图" className="mb-4" />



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



      <Tabs

        value={mode}

        onValueChange={handleModeChange}

        className="flex min-h-0 flex-1 flex-col gap-3"

      >

        <TabsList className="mb-4 grid w-full max-w-md grid-cols-2">

          <TabsTrigger value="generate" className="gap-2">

            <Sparkles className="h-4 w-4" />

            生成

          </TabsTrigger>

          <TabsTrigger value="edit" className="gap-2">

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


