/** Webcam helpers: getUserMedia lifecycle, freeze frame, permission errors. */

export const DEFAULT_CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: {
    facingMode: "user",
    width: { ideal: 1280 },
    height: { ideal: 720 },
  },
};

/** Stop every track on a MediaStream (safe no-op for null/undefined). */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = "name" in err ? String((err as { name: unknown }).name) : "";
  return name === "NotAllowedError" || name === "PermissionDeniedError";
}

/** User-facing Chinese error copy for camera failures. */
export function formatCameraError(err: unknown): string {
  if (isPermissionDeniedError(err)) {
    return "无法访问摄像头：权限被拒绝。请在系统或浏览器设置中允许本应用使用摄像头后重试。";
  }
  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name: unknown }).name);
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "未检测到可用摄像头设备。";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "摄像头正被其他应用占用，请关闭后重试。";
    }
    if (name === "OverconstrainedError") {
      return "当前设备不满足请求的摄像头参数，请尝试降低分辨率。";
    }
    if (name === "SecurityError") {
      return "当前环境不允许访问摄像头（安全策略限制）。";
    }
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  return "无法启动摄像头。";
}

export async function requestCameraStream(
  constraints: MediaStreamConstraints = DEFAULT_CAMERA_CONSTRAINTS,
): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前环境不支持摄像头（缺少 getUserMedia）。");
  }
  return navigator.mediaDevices.getUserMedia(constraints);
}

export function bindStreamToVideo(video: HTMLVideoElement, stream: MediaStream): void {
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
}

export function unbindVideo(video: HTMLVideoElement | null | undefined): void {
  if (!video) return;
  video.srcObject = null;
}

/** Capture the current video frame as ImageData (freeze). */
export function captureVideoFrame(video: HTMLVideoElement): ImageData {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) {
    throw new Error("视频尚未就绪，无法冻结帧。");
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("无法创建 Canvas 上下文");
  ctx.drawImage(video, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export function defaultFreezeFilename(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `webcam-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.png`;
}
