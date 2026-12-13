import { loadImageGenModels, saveImageGenModels } from "@/lib/image-gen-preferences";
import { readPathBytes } from "@/lib/native-file-io";
import { useNativeWatch } from "@/hooks/useNativeWatch";
import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { Link } from "react-router-dom";

import { History, ImagePlus, Pencil } from "@/components/ui/fluent-icons";

import { ToolPageHead } from "@/components/layout/ToolPageHead";

import { ImageGenPreview } from "@/components/image-gen/ImageGenPreview";

import { ImageGenPromptBar } from "@/components/image-gen/ImageGenPromptBar";

import { ImageGenSidebar } from "@/components/image-gen/ImageGenSidebar";

import {
  ImageGenMaskEditor,
  type ImageGenMaskEditorHandle,
  type MaskStroke,
} from "@/components/image-gen/ImageGenMaskEditor";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { SlotArt } from "@/components/layout/state-art";

import type { ImageGenMode } from "@/components/image-gen/imageGenTypes";

import { PageShell } from "@/components/layout/PageShell";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { ROUTES } from "@/lib/routes";
import { isTauriRuntime } from "@/lib/tools";
import { STATE_COPY } from "@/lib/state-copy";

import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";

import { showSystemNotification } from "@/lib/system-notification";

import { base64ToUint8Array } from "@/lib/base64";

import { createImageQueueReader } from "@/lib/image-gen-queue-reader";
import { ImageGenGallery } from "@/components/image-gen/ImageGenGallery";
import { ImageGenDeleteDialog } from "@/components/image-gen/ImageGenDeleteDialog";
import { ImageGenHistory } from "@/components/image-gen/ImageGenHistory";
import { newlyCompletedTasks } from "@/components/image-gen/imageGenResults";
import {
  deleteImageGenHistory,
  planImageGenDeletion,
  type ImageDeletePlan,
  cancelImageGenTask,
  enqueueImageGenTask,
  listImageGenTasks,
  readImageGenTaskResults,
  type QueuedImageTask,
  type QueuedImageRequest,
} from "@/lib/image-gen-queue";

import { encodeFileAsBase64, syncFileReadAllowlist, stageVisualImage } from "@/lib/tauri-commands";

import { useImageGenServicesQuery } from "@/hooks/useQueries";

import type { GeneratedImageDto } from "@/lib/tauri-commands";
import { decodeImageBytes } from "@/lib/visual/image-io";
import { stageVisualAsset } from "@/lib/visual/image-gen-bridge";
import { getVisualValue, type VisualResource } from "@/lib/visual/workspace";

export default function ImageGenPage() {
  const {
    data: servicesData,
    isLoading: servicesLoading,
    error: servicesError,
    refetch: refetchServices,
  } = useImageGenServicesQuery();

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const maskEditorRef = useRef<ImageGenMaskEditorHandle | null>(null);
  const [maskStrokes, setMaskStrokes] = useVisualState<MaskStroke[]>("image-gen", "maskStrokes", []);
  const [showEditDraft, setShowEditDraft] = useVisualState("image-gen", "showEditDraft", true);
  const submitInFlight = useRef(false);
  const [tasks, setTasks] = useState<QueuedImageTask[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const historyOperation = useRef(false);
  const [deletePlan, setDeletePlan] = useState<ImageDeletePlan | null>(null);
  const [preview, setPreview] = useState<{
    task: QueuedImageTask;
    images: GeneratedImageDto[];
    index: number;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [view, setView] = useVisualState<"workspace" | "gallery">("image-gen", "view", "workspace");
  const pendingSubmission = useRef<{ id: string; request: QueuedImageRequest; retryOf: string | null } | null>(null);
  const historyReader = useMemo(
    () =>
      createImageQueueReader(
        listImageGenTasks,
        (next) => {
          setTasks(next);
          setQueueError(null);
        },
        (error) => setQueueError(String(error)),
      ),
    [],
  );
  const refreshTasks = useCallback(() => historyReader.refresh(), [historyReader]);
  useEffect(() => {
    historyReader.activate();
    void historyReader.refresh();
    return () => historyReader.dispose();
  }, [historyReader]);
  const historyWatch = useNativeWatch("image-history", true, () => void historyReader.refresh(false));
  const queueActive = tasks.some((task) => task.state === "queued" || task.state === "running");
  useEffect(() => {
    if (!queueActive || historyWatch.ready || !historyWatch.visible) return;
    const timer = setInterval(() => void historyReader.refresh(false), 2000);
    return () => clearInterval(timer);
  }, [queueActive, historyReader, historyWatch.ready, historyWatch.visible]);

  const services = useMemo(() => servicesData?.services ?? [], [servicesData?.services]);

  const [serviceId, setServiceId] = useVisualState("image-gen", "serviceId", "");

  const [modelsByService, setModelsByService] = useVisualState<Record<string, string>>(
    "image-gen",
    "modelsByService",
    loadImageGenModels,
  );
  useEffect(() => {
    if (!saveImageGenModels(modelsByService)) {
      notifyOperationError("模型偏好保存失败", "当前选择仍可使用，但重启后可能丢失。");
    }
  }, [modelsByService]);
  const model = modelsByService[serviceId] ?? services.find((service) => service.id === serviceId)?.model ?? "";
  const setModel = (value: string) => setModelsByService((previous) => ({ ...previous, [serviceId]: value }));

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
  const [resultTask, setResultTask] = useVisualState<{ id: string; paths: string[] } | null>(
    "image-gen",
    "resultTask",
    null,
  );

  const [selectedIndex, setSelectedIndex] = useVisualState("image-gen", "selectedIndex", 0);
  const [resultContext, setResultContext] = useVisualState<{ params: unknown; parents: VisualResource[] } | null>(
    "image-gen",
    "resultContext",
    null,
  );

  const knownTaskStates = useRef(new Map<string, QueuedImageTask["state"]>());
  const submittedTaskIds = useRef<Set<string>>(new Set());
  const pendingCompletedTasks = useRef<QueuedImageTask[]>([]);
  const adoptingResults = useRef(false);

  const adoptCompletedResults = useEffectEvent(async () => {
    if (adoptingResults.current) return;
    adoptingResults.current = true;
    try {
      while (pendingCompletedTasks.current.length) {
        const task = pendingCompletedTasks.current.shift();
        if (!task) break;
        submittedTaskIds.current.delete(task.id);
        try {
          const images = await readImageGenTaskResults(task.id);
          if (!mounted.current) return;
          if (!images.length || images.length !== task.results.length)
            throw new Error("结果数量与历史记录不一致，请刷新历史后重试。");
          setResults(images);
          setResultTask({ id: task.id, paths: task.results.map((result) => result.path) });
          setResultContext({ params: task.request.request, parents: [] });
          setSelectedIndex(0);
          const message = `${images.length} 张图片已显示在工作台。`;
          notifyOperationSuccess(task.request.mode === "edit" ? "修改完成" : "生成完成", message);
          void showSystemNotification("生图任务完成", message);
        } catch (error) {
          notifyOperationError("读取生成结果失败", error);
        }
      }
    } finally {
      adoptingResults.current = false;
    }
  });

  useEffect(() => {
    const previousStates = knownTaskStates.current;
    knownTaskStates.current = new Map(tasks.map((task) => [task.id, task.state]));
    const completed = newlyCompletedTasks(tasks, previousStates, submittedTaskIds.current);
    if (!completed.length) return;
    pendingCompletedTasks.current.push(...completed);
    void adoptCompletedResults();
  }, [tasks]);

  useVisualWorkbench({
    toolId: "image-gen",
    params: { mode, prompt, quality, aspectRatio, outputFormat, serviceId, model },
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
          const original = await decodeImageBytes(await readPathBytes(editImagePaths[0]));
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
          return (await decodeImageBytes(await readPathBytes(path))).imageData;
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
    if (servicesLoading || servicesError || !servicesData) return;
    if (!services.some((service) => service.id === serviceId)) {
      const active = servicesData?.active?.trim();

      const fallback = services.find((s) => s.id === active)?.id ?? services[0]?.id ?? "";

      setServiceId(fallback);
    }
  }, [serviceId, services, servicesData, servicesLoading, servicesError, setServiceId]);

  const [previousEditImage, setPreviousEditImage] = useState(editImagePaths[0]);
  if (previousEditImage !== editImagePaths[0]) {
    setPreviousEditImage(editImagePaths[0]);
    setSourceImageSrc(null);
  }
  useEffect(() => {
    let cancelled = false;
    const first = editImagePaths[0];
    if (!first) return;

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

  const [previousReferenceImage, setPreviousReferenceImage] = useState(referenceImagePaths[0]);
  if (previousReferenceImage !== referenceImagePaths[0]) {
    setPreviousReferenceImage(referenceImagePaths[0]);
    setReferencePreviewSrc(null);
  }
  useEffect(() => {
    let cancelled = false;
    const first = referenceImagePaths[0];
    if (!first) return;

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

  const busy = submitting || servicesLoading || historyBusy;

  const noServices = services.length === 0 && !servicesLoading && !servicesError;
  const serviceUnavailable = !services.some((service) => service.id === serviceId);
  const servicesUnavailable = services.length === 0 && !!servicesError;
  const staleServicesError = services.length > 0 && !!servicesError;
  const desktopRuntime = isTauriRuntime();

  const sharedReq = useMemo(
    () => ({
      service_id: serviceId,
      model: model.trim(),

      quality,

      aspect_ratio: aspectRatio,

      count: Number(count),

      background,

      output_format: outputFormat,
    }),

    [aspectRatio, background, count, outputFormat, quality, serviceId, model],
  );

  const showMaskEditor = mode === "edit" && showEditDraft && !!sourceImageSrc;

  const handleModeChange = (value: string) => {
    if (busy || submitInFlight.current) return;
    if (value === "generate" || value === "edit") {
      setMode(value);

      setResults([]);
      setResultTask(null);

      setSelectedIndex(0);
      setShowEditDraft(true);
    }
  };

  const loadTaskResults = async (task: QueuedImageTask, index = 0) => {
    if (historyOperation.current) return;
    historyOperation.current = true;
    setHistoryBusy(true);
    try {
      const images = await readImageGenTaskResults(task.id);
      if (!mounted.current) return;
      if (!images.length || images.length !== task.results.length) throw new Error("历史图片已变化，请刷新后重试。");
      setPreview({ task, images, index: Math.max(0, Math.min(index, images.length - 1)) });
    } catch (error) {
      notifyOperationError("读取历史图片失败", error);
    } finally {
      historyOperation.current = false;
      setHistoryBusy(false);
    }
  };
  const editPreviewImage = async (inputPath?: string) => {
    if (busy || historyOperation.current) return false;
    const path = inputPath ?? preview?.task.results[preview.index]?.path;
    if (!path) return false;
    historyOperation.current = true;
    setHistoryBusy(true);
    try {
      await syncFileReadAllowlist(path);
      const source = await encodeFileAsBase64(path, true);
      if (!mounted.current) return false;
      setEditImagePaths([path]);
      setSourceImageSrc(source);
      setMaskPath(null);
      setMaskStrokes([]);
      setResults([]);
      setResultTask(null);
      setResultContext(null);
      setSelectedIndex(0);
      setMode("edit");
      setShowEditDraft(true);
      setView("workspace");
      setHistoryOpen(false);
      setPreview(null);
      return true;
    } catch (error) {
      notifyOperationError("无法进入修改模式", error);
      return false;
    } finally {
      historyOperation.current = false;
      setHistoryBusy(false);
    }
  };
  const prepareDeletion = async (taskId: string, resultPath: string | null = null) => {
    if (historyOperation.current) return;
    historyOperation.current = true;
    setHistoryBusy(true);
    try {
      setDeletePlan(await planImageGenDeletion(taskId, resultPath));
    } catch (error) {
      notifyOperationError("无法删除", error);
    } finally {
      historyOperation.current = false;
      setHistoryBusy(false);
    }
  };
  const confirmDeletion = async () => {
    if (!deletePlan || historyOperation.current) return;
    historyOperation.current = true;
    setHistoryBusy(true);
    const plan = deletePlan;
    try {
      const outcome = await deleteImageGenHistory(plan);
      setTasks((previous) =>
        previous.flatMap((task) => (task.id === plan.id ? (outcome.task ? [outcome.task] : []) : [task])),
      );
      setPreview((current) => {
        if (!current || current.task.id !== plan.id) return current;
        if (!outcome.task?.results.length) return null;
        const kept = new Set(outcome.task.results.map((result) => result.path));
        const remaining = current.task.results.filter((result) => kept.has(result.path));
        const selectedPath = current.task.results[current.index]?.path;
        const preservedIndex = remaining.findIndex((result) => result.path === selectedPath);
        return {
          task: outcome.task,
          images: current.images.filter((_, index) => kept.has(current.task.results[index].path)),
          index: preservedIndex >= 0 ? preservedIndex : Math.min(current.index, remaining.length - 1),
        };
      });
      const currentResultTask = getVisualValue<typeof resultTask>("image-gen", "resultTask", null);
      const currentResults = getVisualValue<GeneratedImageDto[]>("image-gen", "results", []);
      const currentSelectedIndex = getVisualValue("image-gen", "selectedIndex", 0);
      if (currentResultTask?.id === plan.id) {
        const kept = outcome.task ? new Set(outcome.task.results.map((result) => result.path)) : new Set<string>();
        const remaining = currentResults.filter((_, index) => kept.has(currentResultTask.paths[index]));
        setResults(remaining);
        setResultTask(
          remaining.length ? { id: plan.id, paths: currentResultTask.paths.filter((path) => kept.has(path)) } : null,
        );
        // Keep the same image when deleting another result; otherwise move to its nearest neighbour.
        const selectedPath = currentResultTask.paths[currentSelectedIndex];
        const remainingPaths = currentResultTask.paths.filter((path) => kept.has(path));
        const preservedIndex = remainingPaths.indexOf(selectedPath);
        setSelectedIndex(
          preservedIndex >= 0 ? preservedIndex : Math.max(0, Math.min(currentSelectedIndex, remaining.length - 1)),
        );
        if (!remaining.length) {
          setResultContext(null);
          setShowEditDraft(true);
        }
      }
      // Reused inputs point to owned snapshots. Remove only references to files
      // in the confirmed plan so a deleted history cannot leave a broken draft.
      const normalizePath = (path: string) =>
        path
          .replace(/^\\\\\?\\/, "")
          .replaceAll("/", "\\")
          .toLowerCase();
      const removed = new Set(plan.files.map((file) => normalizePath(file.path)));
      const survives = (path: string) => !removed.has(normalizePath(path));
      setReferenceImagePaths((paths) => paths.filter(survives));
      const currentSource = getVisualValue<string[]>("image-gen", "editImagePaths", [])[0];
      const currentMask = getVisualValue<string | null>("image-gen", "maskPath", null);
      setEditImagePaths((paths) => paths.filter(survives));
      if (currentSource && !survives(currentSource)) {
        setMaskStrokes([]);
        setSourceImageSrc(null);
        setMaskPath(null);
      } else if (currentMask && !survives(currentMask)) setMaskPath(null);
      if (outcome.warning) notifyOperationError("文件清理未完成", outcome.warning);
      else notifyOperationSuccess(plan.remove_history ? "历史已删除" : "图片已删除");
    } catch (error) {
      notifyOperationError("删除失败", error);
    } finally {
      setDeletePlan(null);
      await refreshTasks();
      historyOperation.current = false;
      setHistoryBusy(false);
    }
  };
  const reuseTask = async (task: QueuedImageTask) => {
    const req = task.request.request;
    if (!services.some((service) => service.id === req.service_id)) {
      notifyOperationError("无法复用", "原服务已移除，请先配置同一服务。");
      return;
    }
    try {
      let reusedMask: string | null = null;
      if (task.request.mode === "edit") {
        reusedMask = task.request.request.mask_base64
          ? await stageVisualImage(task.request.request.mask_base64)
          : (task.request.request.mask_path ?? null);
      }
      setMode(task.request.mode);
      setServiceId(req.service_id);
      setModelsByService((previous) => {
        const next = { ...previous };
        if (req.model !== undefined) next[req.service_id] = req.model;
        else delete next[req.service_id];
        return next;
      });
      setPrompt(req.prompt);
      setQuality(req.quality);
      setAspectRatio(req.aspect_ratio);
      setCount(String(req.count));
      setBackground(req.background ?? "auto");
      setOutputFormat(req.output_format ?? "png");
      if (task.request.mode === "edit") {
        setEditImagePaths([...task.request.request.image_paths]);
        setMaskPath(reusedMask);
        setMaskStrokes([]);
      } else setReferenceImagePaths([...(task.request.request.reference_image_paths ?? [])]);
      setShowEditDraft(true);
      setView("workspace");
      setHistoryOpen(false);
      notifyOperationSuccess("已填入生成参数");
    } catch (error) {
      notifyOperationError("复用参数失败", error);
    }
  };
  const submitRequest = async (request: QueuedImageRequest, retryOf: string | null = null) => {
    // Retain the invocation ID after an ambiguous IPC response; repeating it is idempotent.
    const old = pendingSubmission.current;
    const id =
      old && old.retryOf === retryOf && JSON.stringify(old.request) === JSON.stringify(request)
        ? old.id
        : crypto.randomUUID();
    pendingSubmission.current = { id, request, retryOf };
    await enqueueImageGenTask(id, request, retryOf);
    submittedTaskIds.current.add(id);
    pendingSubmission.current = null;
    await refreshTasks();
    notifyOperationSuccess("已加入生图队列");
  };
  const retryTask = async (task: QueuedImageTask) => {
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setSubmitting(true);
    try {
      await submitRequest(task.request, task.id);
    } catch (error) {
      notifyOperationError("重试提交失败", error);
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };
  const handleSubmit = async () => {
    if (busy || submitInFlight.current) return;
    if (!serviceId || serviceUnavailable || !prompt.trim() || !model.trim()) {
      notifyOperationError("无法提交", "请配置服务、模型并输入提示词。");
      return;
    }
    if (mode === "edit" && !editImagePaths.length) {
      notifyOperationError("无法修改", "请上传至少一张原图。");
      return;
    }
    submitInFlight.current = true;
    setSubmitting(true);
    try {
      let request: QueuedImageRequest;
      if (mode === "generate")
        request = {
          mode,
          request: { ...sharedReq, prompt: prompt.trim(), reference_image_paths: [...referenceImagePaths] },
        };
      else {
        let maskBase64: string | null | undefined;
        if (!maskPath && maskStrokes.length > 0) {
          maskBase64 = await maskEditorRef.current?.exportMaskBase64();
          if (!maskBase64) throw new Error("蒙版尚未就绪，请等待原图加载后重试。");
        }
        request = {
          mode,
          request: {
            ...sharedReq,
            prompt: prompt.trim(),
            image_paths: [...editImagePaths],
            mask_path: maskPath,
            mask_base64: maskBase64 ?? undefined,
          },
        };
      }
      await submitRequest(request);
    } catch (error) {
      notifyOperationError("加入队列失败", error);
    } finally {
      submitInFlight.current = false;
      setSubmitting(false);
    }
  };

  const workspace = (
    <>
      {servicesLoading && (
        <p role="status" className="text-muted-foreground text-xs">
          加载生图服务…
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto @min-[60rem]/page:flex-row">
        <ImageGenSidebar
          mode={mode}
          serviceId={serviceId}
          onServiceIdChange={setServiceId}
          services={services}
          model={model}
          onModelChange={setModel}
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
              setResultTask(null);
              setShowEditDraft(true);
            }
          }}
          maskPath={maskPath}
          onMaskPathChange={setMaskPath}
          disabled={serviceUnavailable || busy}
        />

        <div className="flex min-h-80 min-w-0 flex-1 shrink-0 flex-col px-1 @min-[60rem]/page:min-h-0 @min-[60rem]/page:shrink">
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
          {mode === "edit" && sourceImageSrc && !servicesUnavailable && (
            <div className={showMaskEditor ? "flex min-h-0 flex-1 flex-col" : "hidden"} inert={busy}>
              <ImageGenMaskEditor
                ref={maskEditorRef}
                imageSrc={sourceImageSrc}
                strokes={maskStrokes}
                onStrokesChange={setMaskStrokes}
              />
            </div>
          )}
          {noServices ? (
            <EmptyState
              className="min-h-0 flex-1 justify-center"
              illustration={<SlotArt className="w-[200px]" />}
              title={STATE_COPY.unconfigured.title}
              description="在设置里填好服务地址与密钥，结果会出现在这里。"
              quote={STATE_COPY.unconfigured.quote}
              quoteBy={STATE_COPY.unconfigured.quoteBy}
              action={
                <Button asChild>
                  <Link to={ROUTES.settingsSection("ai") + "?tab=image"}>{STATE_COPY.unconfigured.action}</Link>
                </Button>
              }
            />
          ) : servicesUnavailable ? (
            desktopRuntime ? (
              <QueryErrorState
                className="min-h-0 flex-1 justify-center"
                title="加载生图服务失败"
                error={servicesError}
                onRetry={() => void refetchServices()}
              />
            ) : (
              <QueryErrorState
                className="min-h-0 flex-1 justify-center"
                title="此环境无法加载生图服务"
                error={servicesError}
                description="浏览器里没有本地应用进程，重试无法恢复。请从桌面端打开（npm run tauri:dev 或安装版）。"
              />
            )
          ) : !showMaskEditor ? (
            <ImageGenPreview
              mode={mode}
              results={results}
              selectedIndex={selectedIndex}
              onSelectedIndexChange={setSelectedIndex}
              sourceImageSrc={sourceImageSrc}
              referencePreviewSrc={referencePreviewSrc}
              requestedTransparent={background === "transparent"}
              deleteDisabled={busy}
              onDelete={
                resultTask && resultTask.paths[selectedIndex]
                  ? () => void prepareDeletion(resultTask.id, resultTask.paths[selectedIndex])
                  : undefined
              }
            />
          ) : null}
        </div>
      </div>

      <ImageGenPromptBar
        mode={mode}
        value={prompt}
        onChange={setPrompt}
        onSubmit={() => void handleSubmit()}
        requireSourceImage={mode === "edit"}
        hasSourceImage={editImagePaths.length > 0}
        disabled={serviceUnavailable || !model.trim()}
        busy={busy}
      />
    </>
  );

  const history = (
    <ImageGenHistory
      tasks={tasks}
      error={queueError}
      busy={busy}
      onRefresh={() => void refreshTasks()}
      onCancel={(task) =>
        void cancelImageGenTask(task.id)
          .then(refreshTasks)
          .catch((error) => notifyOperationError("取消失败", error))
      }
      onReuse={(task) => void reuseTask(task)}
      onRetry={(task) => void retryTask(task)}
      onEditInput={editPreviewImage}
      onResults={(task) => void loadTaskResults(task)}
      onDelete={(task) => void prepareDeletion(task.id)}
      selectedTaskId={preview?.task.id ?? null}
    />
  );

  return (
    <PageShell
      wide
      className="relative flex h-[calc(100dvh-var(--shell-titlebar-h))] max-w-none flex-col gap-3 overflow-hidden p-4"
    >
      <div className="border-border/70 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b pb-2">
        <ToolPageHead title="GPT-Image 生图" className="mb-0" underline={false} />
        <div className="ml-auto flex items-center gap-1" role="group" aria-label="生图视图">
          <Button
            variant={view === "workspace" ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={view === "workspace"}
            onClick={() => setView("workspace")}
          >
            工作台
          </Button>
          <Button
            variant={view === "gallery" ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={view === "gallery"}
            onClick={() => setView("gallery")}
          >
            图库
          </Button>
        </div>
        <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm" className="@min-[80rem]/page:hidden">
              <History className="mr-2 h-4 w-4" />
              队列与历史{tasks.length > 0 ? `（${tasks.length}）` : ""}
            </Button>
          </SheetTrigger>
          <SheetContent
            side="right"
            className="flex w-[min(24rem,100vw)] flex-col gap-3 p-4"
            aria-describedby={undefined}
          >
            <SheetTitle className="shrink-0 pr-8">生图历史</SheetTitle>
            {history}
          </SheetContent>
        </Sheet>
      </div>
      {historyWatch.error && (
        <p role="status" className="text-muted-foreground text-xs">
          历史变更通知不可用，运行中的任务改用定时刷新。
        </p>
      )}
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {view === "gallery" ? (
            <ImageGenGallery
              tasks={tasks}
              busy={busy}
              onEditInput={editPreviewImage}
              onView={(task, index) => void loadTaskResults(task, index)}
              onDelete={(task, path) => void prepareDeletion(task.id, path)}
            />
          ) : (
            <>
              {staleServicesError && (
                <Alert
                  variant="destructive"
                  className="flex shrink-0 flex-wrap items-center justify-between gap-3 py-2"
                >
                  <span className="text-[13px] leading-5">生图服务列表刷新失败，当前仍使用上次加载的服务。</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => void refetchServices()}>
                    重试
                  </Button>
                </Alert>
              )}

              <Tabs value={mode} onValueChange={handleModeChange} className="flex min-h-0 flex-1 flex-col gap-3">
                <TabsList>
                  <TabsTrigger value="generate" className="gap-2" disabled={busy}>
                    <ImagePlus className="h-4 w-4" />
                    生成
                  </TabsTrigger>

                  <TabsTrigger value="edit" className="gap-2" disabled={busy}>
                    <Pencil className="h-4 w-4" />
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
            </>
          )}
        </div>
        <aside
          className="hidden min-h-0 w-80 shrink-0 flex-col @min-[80rem]/page:flex"
          aria-label="生图历史侧栏"
          aria-hidden={historyOpen || undefined}
          inert={historyOpen || undefined}
        >
          {history}
        </aside>
      </div>
      <Dialog
        open={!!preview}
        busy={historyBusy}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent size="workspace" className="h-[min(88dvh,60rem)]" aria-describedby={undefined}>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 pr-8">
            <DialogTitle>图片预览</DialogTitle>
            <Button disabled={busy || !preview} onClick={() => void editPreviewImage()}>
              <Pencil className="mr-2 h-4 w-4" />
              进入修改模式
            </Button>
          </div>
          {preview && (
            <ImageGenPreview
              mode={preview.task.request.mode}
              results={preview.images}
              selectedIndex={preview.index}
              onSelectedIndexChange={(index) => setPreview((current) => (current ? { ...current, index } : null))}
              sourceImageSrc={null}
              requestedTransparent={preview.task.request.request.background === "transparent"}
              deleteDisabled={busy}
              onDelete={() => void prepareDeletion(preview.task.id, preview.task.results[preview.index].path)}
            />
          )}
        </DialogContent>
      </Dialog>
      <ImageGenDeleteDialog
        plan={deletePlan}
        busy={historyBusy}
        onCancel={() => setDeletePlan(null)}
        onConfirm={() => void confirmDeletion()}
      />
    </PageShell>
  );
}
