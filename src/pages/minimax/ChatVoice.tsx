import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useAui } from "@assistant-ui/react";
import { Mic, Square, Volume2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { minimaxSynthesize, minimaxTranscribe, minimaxVoices, speechBlob } from "@/lib/minimax";
import { recordingWave, spokenText } from "@/lib/voice-recording";
import { downloadBlob } from "@/lib/browser-download";
import { VoicePicker } from "./VoicePicker";
import { SpeechPlayer } from "./SpeechPlayer";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const VoiceContext = createContext<{
  id: string;
  busy: boolean;
  blob: Blob | null;
  error: string;
  speak: (id: string, text: string) => void;
  stop: () => void;
  voice: string;
  speed: number;
  configure: (voice: string, speed: number) => void;
} | null>(null);
export function useChatVoice() {
  const voice = useContext(VoiceContext);
  if (!voice) throw new Error("缺少语音上下文");
  return voice;
}
export function ChatVoiceProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("lml-tool.chat-voice.v1") ?? "null");
      if (typeof saved?.voice === "string" && saved.voice.length <= 256 && saved.speed >= 0.5 && saved.speed <= 2)
        return { voice: saved.voice, speed: Number(saved.speed) };
    } catch {
      /* Invalid settings fall back without touching stored data. */
    }
    return { voice: "female-shaonv", speed: 1 };
  });
  const [state, setState] = useState<{ id: string; busy: boolean; blob: Blob | null; error: string }>({
    id: "",
    busy: false,
    blob: null,
    error: "",
  });
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  const stop = () => {
    task.current?.abort();
    task.current = null;
    setState({ id: "", busy: false, blob: null, error: "" });
  };
  const speak = async (id: string, markdown: string) => {
    task.current?.abort();
    const controller = new AbortController();
    task.current = controller;
    const text = spokenText(markdown);
    setState({ id, busy: true, blob: null, error: "" });
    try {
      if (!text) throw new Error("这条回答没有可播报的正文。");
      if (Array.from(text).length > 10000) throw new Error("播报正文超过 10000 字符，请在语音合成页分段处理。");
      const output = await minimaxSynthesize({ text, ...settings, format: "mp3" }, controller.signal);
      if (task.current === controller && !controller.signal.aborted)
        setState({ id, busy: false, blob: speechBlob(output), error: "" });
    } catch (error) {
      if (task.current === controller && controller.signal.aborted && errorText(error).startsWith("停止音频请求失败"))
        setState({ id: "", busy: false, blob: null, error: errorText(error) });
      if (task.current === controller && !controller.signal.aborted)
        setState({ id, busy: false, blob: null, error: errorText(error) });
    }
  };
  return (
    <VoiceContext
      value={{
        ...state,
        ...settings,
        speak: (id, text) => void speak(id, text),
        stop,
        configure: (voice, speed) => {
          setSettings({ voice, speed });
          try {
            localStorage.setItem("lml-tool.chat-voice.v1", JSON.stringify({ voice, speed }));
          } catch {
            setState((current) => ({ ...current, error: "音色设置无法保存，本次仍可使用。" }));
          }
        },
      }}
    >
      {children}
    </VoiceContext>
  );
}
export function ChatSpeechAction({ id, text }: { id: string; text: string }) {
  const voice = useChatVoice();
  const active = voice.id === id;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        disabled={!text.trim()}
        onClick={() => (active ? voice.stop() : voice.speak(id, text))}
      >
        {active ? <Square className="size-3" /> : <Volume2 className="size-3" />}
        {active ? "停止播报" : "播报"}
      </Button>
      {active && (
        <div className="basis-full space-y-2">
          {voice.busy && (
            <p role="status" className="text-muted-foreground text-sm">
              正在合成语音…
            </p>
          )}
          {voice.error && (
            <p role="alert" className="text-destructive text-sm">
              {voice.error}
            </p>
          )}
          {voice.error && !voice.busy && (
            <Button type="button" variant="outline" size="sm" onClick={() => voice.speak(id, text)}>
              重试播报
            </Button>
          )}
          {voice.blob && (
            <>
              <SpeechPlayer blob={voice.blob} autoPlay compact />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void downloadBlob(voice.blob!, "MiniMax-回答.mp3")}
              >
                保存音频
              </Button>
            </>
          )}
        </div>
      )}
    </>
  );
}
export function ChatVoiceSettings({
  voice,
  speed,
  onChange,
  disabled,
}: {
  voice: string;
  speed: number;
  onChange: (voice: string, speed: number) => void;
  disabled: boolean;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const refresh = async () => {
    setLoading(true);
    setError("");
    try {
      setIds(await minimaxVoices());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => minimaxVoices())
      .then(
        (values) => {
          if (active) setIds(values);
        },
        (e) => {
          if (active) setError(errorText(e));
        },
      );
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="space-y-3" aria-label="回答播报设置">
      <h3 className="font-medium">回答播报</h3>
      <VoicePicker
        value={voice}
        onChange={(id) => onChange(id, speed)}
        ids={ids}
        loading={loading}
        error={error}
        refresh={() => void refresh()}
        disabled={disabled}
      />
      <label className="block space-y-1">
        <span>播报语速</span>
        <Input
          type="number"
          min={0.5}
          max={2}
          step={0.1}
          value={speed}
          disabled={disabled}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (value >= 0.5 && value <= 2) onChange(voice, value);
          }}
        />
      </label>
      <p className="text-muted-foreground text-xs">播报跳过代码块；录音转录和播报使用账户额度。</p>
    </section>
  );
}
export function ChatVoiceInput({
  disabled,
  onBusyChange,
}: {
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const aui = useAui();
  const voice = useChatVoice();
  const [phase, setPhase] = useState<"idle" | "permission" | "recording" | "transcribing">("idle");
  useEffect(() => {
    onBusyChange(phase !== "idle");
  }, [phase, onBusyChange]);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const [retained, setRetained] = useState<Blob | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const operation = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const release = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  useEffect(
    () => () => {
      operation.current?.abort();
      if (recorder.current?.state === "recording") recorder.current.stop();
      release();
    },
    [],
  );
  const cancel = () => {
    operation.current?.abort();
    if (recorder.current?.state === "recording") recorder.current.stop();
    release();
    setPhase("idle");
  };
  const transcribe = async (recording: Blob, controller: AbortController) => {
    const current = () => operation.current === controller && !controller.signal.aborted;
    setPhase("transcribing");
    setError("");
    try {
      const file = await recordingWave(recording);
      if (!current()) return;
      const text = (await minimaxTranscribe(file, "", "json", controller.signal)).trim();
      if (!current()) return;
      if (!text) throw new Error("没有识别到文字，可以重试转录或重新录音。");
      const draft = aui.composer().getState().text;
      const combined = draft ? `${draft}\n${text}` : text;
      if (combined.length > 100000) throw new Error("识别文字超出输入上限，请缩短草稿后重试。");
      aui.composer().setText(combined);
      setRetained(null);
    } catch (e) {
      if (current()) setError(errorText(e));
    } finally {
      if (current()) setPhase("idle");
    }
  };
  const start = async () => {
    voice.stop();
    const controller = new AbortController();
    operation.current = controller;
    setError("");
    setRetained(null);
    setPhase("permission");
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
        throw new Error("当前环境无法录音，请检查麦克风和应用权限。");
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (controller.signal.aborted) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      const capture = new MediaRecorder(media);
      recorder.current = capture;
      const chunks: Blob[] = [];
      let size = 0;
      capture.ondataavailable = (event) => {
        if (controller.signal.aborted) return;
        chunks.push(event.data);
        size += event.data.size;
        if (size > 20 * 1024 * 1024) {
          controller.abort();
          release();
          setError("录音超过大小限制，请缩短后重试。");
          setPhase("idle");
          capture.stop();
        }
      };
      capture.onerror = () => {
        if (controller.signal.aborted) return;
        controller.abort();
        release();
        setError("录音失败，请检查麦克风后重试。");
        setPhase("idle");
        if (capture.state === "recording") capture.stop();
      };
      media.getTracks().forEach((track) => {
        track.onended = () => {
          if (controller.signal.aborted || capture.state !== "recording") return;
          controller.abort();
          release();
          setError("麦克风已断开，请重新连接后录音。");
          setPhase("idle");
          if (capture.state === "recording") capture.stop();
        };
      });
      capture.onstop = () => {
        if (controller.signal.aborted) return;
        release();
        setPhase("transcribing");
        const recording = new Blob(chunks, { type: capture.mimeType });
        setRetained(recording);
        void transcribe(recording, controller);
      };
      capture.start(250);
      setSeconds(0);
      setPhase("recording");
      let elapsed = 0;
      timer.current = setInterval(() => {
        elapsed++;
        setSeconds(elapsed);
        if (elapsed >= 60 && capture.state === "recording") capture.stop();
      }, 1000);
    } catch (e) {
      if (!controller.signal.aborted) {
        release();
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError"
            ? "麦克风权限被拒绝，请在 Windows 隐私设置和应用权限中允许访问后重试。"
            : name === "NotFoundError"
              ? "没有找到麦克风，请连接设备后重试。"
              : name === "NotReadableError"
                ? "无法打开麦克风，请检查设备或其他应用的占用后重试。"
                : errorText(e),
        );
        setPhase("idle");
      }
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        {phase === "idle" ? (
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => void start()}>
            <Mic className="size-4" />
            语音输入
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => (phase === "recording" ? recorder.current?.stop() : cancel())}
            >
              <Square className="size-4" />
              {phase === "recording" ? "结束并转录" : "取消"}
            </Button>
            {phase === "recording" && (
              <Button type="button" size="sm" variant="ghost" onClick={cancel}>
                <X className="size-4" />
                取消录音
              </Button>
            )}
            <span role="status" className="text-muted-foreground text-xs">
              {phase === "recording"
                ? `录音 ${seconds} / 60 秒`
                : phase === "permission"
                  ? "等待麦克风权限…"
                  : "正在转录…"}
            </span>
          </>
        )}
      </div>
      {phase === "recording" && <p className="text-muted-foreground text-xs">结束后上传转录，识别文字可编辑后发送。</p>}
      {phase === "idle" && retained && (
        <div className="space-y-1">
          <p role="status" className="text-muted-foreground text-sm">
            录音已暂存，离开此会话或重新录音后清除。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => {
                const controller = new AbortController();
                operation.current = controller;
                void transcribe(retained, controller);
              }}
            >
              重试转录
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                void downloadBlob(
                  retained,
                  `MiniMax-录音.${retained.type.includes("mp4") ? "m4a" : retained.type.includes("ogg") ? "ogg" : "webm"}`,
                )
              }
            >
              保存录音
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setRetained(null);
                setError("");
              }}
            >
              丢弃录音
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {!voice.id && voice.error && (
        <p role="alert" className="text-destructive text-sm">
          {voice.error}
        </p>
      )}
    </div>
  );
}
