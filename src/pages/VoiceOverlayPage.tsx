import { useQuery } from "@tanstack/react-query";
import { getVoiceStatus } from "@/lib/voice-input";
import {
  AudioLines,
  Check,
  ClipboardCheck,
  LoaderCircle,
  Sparkles,
  TriangleAlert,
  X,
} from "@/components/ui/fluent-icons";
import "./voice-overlay.css";

const feedback = {
  preparing: { title: "正在准备麦克风", detail: "就绪后按住 Alt 开始", icon: LoaderCircle, busy: true },
  ready: { title: "可以开始输入", detail: "按住 Alt 说话，松开输入", icon: Check },
  recording: { title: "正在聆听", detail: "松开 Alt 输入", icon: AudioLines, busy: true },
  recognizing: { title: "正在转写", detail: "请保持输入位置", icon: LoaderCircle, busy: true },
  polishing: { title: "正在整理", detail: "请保持输入位置", icon: Sparkles, busy: true },
  sent: { title: "输入事件已发送", detail: "请在原输入框核对文字", icon: Check },
  copied: { title: "结果已复制", detail: "在需要的位置手动粘贴", icon: ClipboardCheck },
  warning: { title: "已使用原转写", detail: "整理未完成，请核对结果", icon: TriangleAlert },
  blocked: { title: "已停止自动写入", detail: "返回工具箱复制保留结果", icon: TriangleAlert },
  failed: { title: "本次输入未完成", detail: "返回工具箱查看原因", icon: TriangleAlert },
  cancelled: { title: "已取消", detail: "本次录音不会写入", icon: X },
  empty: { title: "未检测到有效语音", detail: "按住 Alt 后再开始说话", icon: AudioLines },
};

export default function VoiceOverlayPage() {
  const status = useQuery({ queryKey: ["voice-status"], queryFn: getVoiceStatus, refetchInterval: 150 });
  const phase = status.data?.overlay_phase || status.data?.phase || "preparing";
  const state = feedback[phase as keyof typeof feedback] ?? feedback.ready;
  const recording = phase === "recording";
  const busy = "busy" in state && state.busy;
  const Icon = state.icon;
  const problem = phase === "failed" || phase === "blocked" || phase === "warning";
  const detail =
    !busy &&
    status.data?.recorder_ready === false &&
    ["sent", "copied", "warning", "cancelled", "empty"].includes(phase)
      ? "正在准备下一次输入"
      : state.detail;
  return (
    <div className="voice-overlay-root flex h-screen items-center justify-center p-2">
      <div
        className="voice-overlay-pill flex h-12 w-full items-center gap-3 rounded-full border px-4"
        role="status"
        aria-live="polite"
      >
        <span
          className={`${problem ? "bg-destructive/12 text-destructive" : "bg-primary/12 text-primary"} flex size-8 shrink-0 items-center justify-center rounded-full`}
        >
          {recording ? (
            <span className="flex h-4 items-center gap-0.5" aria-label="麦克风音量">
              {[0.6, 1, 0.8, 0.5].map((scale, index) => (
                <span
                  key={index}
                  className="bg-primary duration-micro w-0.5 rounded-full transition-[height] motion-reduce:transition-none"
                  style={{ height: `${Math.max(3, Math.min(16, (status.data?.audio_level ?? 0) * 120 * scale))}px` }}
                />
              ))}
            </span>
          ) : (
            <Icon className={`size-4 ${Icon === LoaderCircle ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{state.title}</p>
          <p className="text-muted-foreground truncate text-[0.8125rem]">{detail}</p>
        </div>
        {busy && phase !== "preparing" && (
          <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-[0.8125rem]">
            按<kbd className="bg-control rounded border px-1.5 py-0.5 font-sans">Esc</kbd>取消
          </span>
        )}
      </div>
    </div>
  );
}
