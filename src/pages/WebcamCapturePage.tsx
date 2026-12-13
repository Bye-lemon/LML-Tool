import { useVisualState, useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import { useLatestTask } from "@/hooks/useLatestTask";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CameraOff, Download, Snowflake } from "@/components/ui/fluent-icons";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { notifyOperationError } from "@/lib/feedback";
import {
  bindStreamToVideo,
  captureVideoFrame,
  defaultFreezeFilename,
  formatCameraError,
  requestCameraStream,
  stopMediaStream,
  unbindVideo,
} from "@/lib/webcam-capture";
import { downloadBytes, imageDataToPngBytes } from "@/lib/visual/image-io";

export default function WebcamCapturePage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const { begin: beginCamera, cancel: cancelCamera } = useLatestTask();
  const [live, setLive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [frozen, setFrozen] = useVisualState<ImageData | null>("webcam-capture", "frozen", null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  useVisualWorkbench({
    toolId: "webcam-capture",
    inputs: [],
    resources: [{ id: "source", label: "摄像头冻结帧", kind: "image", image: frozen }],
  });

  const releaseCamera = useCallback(() => {
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    unbindVideo(videoRef.current);
    setLive(false);
  }, []);

  useEffect(() => () => releaseCamera(), [releaseCamera]);

  const startCamera = useCallback(async () => {
    setError(null);
    setStarting(true);
    const signal = beginCamera();
    try {
      releaseCamera();
      const stream = await requestCameraStream();
      if (signal.aborted) {
        stopMediaStream(stream);
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        bindStreamToVideo(video, stream);
        await video.play().catch(() => {
          /* autoplay may be blocked until user gesture; stream is still bound */
        });
      }
      signal.throwIfAborted();
      setLive(true);
      setStatus("摄像头已启动");
    } catch (e) {
      if (signal.aborted) return;
      releaseCamera();
      setError(formatCameraError(e));
      setStatus("摄像头未启动");
    } finally {
      if (!signal.aborted) setStarting(false);
    }
  }, [releaseCamera, beginCamera]);

  const stopCamera = useCallback(() => {
    cancelCamera();
    releaseCamera();
    setStarting(false);
    setStatus("摄像头已停止");
  }, [releaseCamera, cancelCamera]);

  const freezeFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || !live) {
      setError("请先启动摄像头再冻结帧。");
      return;
    }
    try {
      const frame = captureVideoFrame(video);
      setFrozen(frame);
      setError(null);
      setStatus(`已冻结 · ${frame.width}×${frame.height}`);
    } catch (e) {
      setError(formatCameraError(e));
    }
  }, [live, setFrozen]);

  const downloadPng = useCallback(async () => {
    if (!frozen) return;
    try {
      const bytes = await imageDataToPngBytes(frozen);
      const name = defaultFreezeFilename();
      await downloadBytes(bytes, "image/png", name);
    } catch (e) {
      notifyOperationError("下载失败", e);
    }
  }, [frozen]);

  const clearFrozen = useCallback(() => {
    setFrozen(null);
    setStatus(live ? "摄像头已启动" : "");
  }, [live, setFrozen]);

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        title="摄像头实况"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {live ? (
              <Button type="button" variant="outline" size="sm" onClick={stopCamera}>
                <CameraOff className="mr-1.5 h-3.5 w-3.5" />
                停止
              </Button>
            ) : (
              <Button type="button" size="sm" disabled={starting} onClick={() => void startCamera()}>
                <Camera className="mr-1.5 h-3.5 w-3.5" />
                {starting ? "启动中…" : "启动摄像头"}
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" disabled={!live} onClick={freezeFrame}>
              <Snowflake className="mr-1.5 h-3.5 w-3.5" />
              冻结帧
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!frozen} onClick={() => void downloadPng()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              下载 PNG
            </Button>
          </div>
        }
      />

      {error ? (
        <Alert variant="destructive" className="mb-4">
          <AlertTriangle className="size-4" />
          <AlertTitle>摄像头不可用</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {status && (
        <p role="status" aria-live="polite" aria-atomic="true" className="text-muted-foreground mb-3 text-sm">
          {status}
        </p>
      )}

      <div className="responsive-panels min-h-0 flex-1">
        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">实时预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <div className="border-border/60 bg-muted/15 relative flex min-h-[18rem] flex-1 items-center justify-center overflow-hidden rounded-lg border">
              <video
                ref={videoRef}
                aria-label="摄像头实时预览"
                className={live ? "max-h-full max-w-full object-contain" : "hidden"}
                playsInline
                muted
                autoPlay
              />
              {!live ? (
                <EmptyState
                  className="border-0 bg-transparent px-6 py-6"
                  illustration={<DrawerArt className="w-[112px]" />}
                  title={STATE_COPY.empty.title}
                  description="点右上角「启动摄像头」，画面会出现在这里。"
                  quote={STATE_COPY.empty.quote}
                  quoteBy={STATE_COPY.empty.quoteBy}
                />
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">冻结帧</CardTitle>
            {frozen ? (
              <Button type="button" variant="ghost" size="sm" onClick={clearFrozen}>
                清除
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview
              imageData={frozen}
              canvasLabel="冻结的摄像头画面"
              emptyText="冻结后显示静态帧"
              className="min-h-[18rem]"
            />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
