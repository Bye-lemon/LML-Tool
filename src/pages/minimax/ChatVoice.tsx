import { createContext, useContext, useEffect, useRef, useState } from "react";
import { LoaderCircle, Mic, Square, Volume2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { minimaxSynthesize, minimaxTranscribe, minimaxVoices, speechBlob } from "@/lib/minimax";
import { recordingWave, spokenText } from "@/lib/voice-recording";
import { VoicePicker } from "./VoicePicker";
import { loadChatVoiceSettings, saveChatVoiceSettings } from "@/lib/minimax-preferences";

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
  const [settings, setSettings] = useState(loadChatVoiceSettings);
  const [state, setState] = useState<{ id: string; busy: boolean; blob: Blob | null; error: string }>({
    id: "",
    busy: false,
    blob: null,
    error: "",
  });
  const task = useRef<AbortController | null>(null);
  const cached = useRef<{ key: string; blob: Blob } | null>(null);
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
    const key = JSON.stringify([id, text, settings.voice, settings.speed]);
    setState({ id, busy: true, blob: null, error: "" });
    try {
      if (!text) throw new Error("这条回答没有可播报的正文。");
      if (Array.from(text).length > 10000) throw new Error("播报正文超过 10000 字符，请在语音合成页分段处理。");
      if (cached.current?.key === key) {
        setState({ id, busy: false, blob: cached.current.blob, error: "" });
        return;
      }
      const output = await minimaxSynthesize({ text, ...settings, format: "mp3" }, controller.signal);
      if (task.current === controller && !controller.signal.aborted) {
        const blob = speechBlob(output);
        cached.current = { key, blob };
        setState({ id, busy: false, blob, error: "" });
      }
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
          if (!saveChatVoiceSettings({ voice, speed })) {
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
  const [playError, setPlayError] = useState("");
  const active = voice.id === id;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8"
        tooltip={active && !voice.error ? "停止播报" : "播报"}
        disabled={!text.trim()}
        aria-busy={active && voice.busy}
        onClick={() => {
          setPlayError("");
          if (active && !voice.error) voice.stop();
          else voice.speak(id, text);
        }}
      >
        {active && !voice.error ? <Square className="size-3" /> : <Volume2 className="size-3" />}
      </Button>
      {active && voice.blob && (
        <ChatPlayback
          blob={voice.blob}
          stop={voice.stop}
          failed={() => {
            setPlayError("播放未启动，请再次点击播报。");
            voice.stop();
          }}
        />
      )}
      {((active && voice.error) || playError) && (
        <p role="alert" className="text-destructive basis-full text-sm">
          {(active && voice.error) || playError}
        </p>
      )}
    </>
  );
}
function ChatPlayback({ blob, stop, failed }: { blob: Blob; stop: () => void; failed: () => void }) {
  const audio = useRef<HTMLAudioElement>(null);
  // Callback identities change with provider state; only a different audio blob starts playback.
  const callbacks = useRef({ stop, failed });
  useEffect(() => {
    callbacks.current = { stop, failed };
  }, [stop, failed]);
  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    const url = URL.createObjectURL(blob);
    let active = true;
    element.src = url;
    void element.play().catch(() => {
      if (active) callbacks.current.failed();
    });
    return () => {
      active = false;
      element.pause();
      element.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  // The spoken answer is already displayed in full immediately above this action.
  return (
    // eslint-disable-next-line jsx-a11y/media-has-caption
    <audio hidden ref={audio} onEnded={() => callbacks.current.stop()} onError={() => callbacks.current.failed()} />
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
  readDraft,
  writeDraft,
}: {
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  readDraft: () => string;
  writeDraft: (text: string) => void;
}) {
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
      const draft = readDraft();
      const combined = draft ? `${draft}\n${text}` : text;
      if (combined.length > 100000) throw new Error("识别文字超出输入上限，请缩短草稿后重试。");
      writeDraft(combined);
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
    <div className="relative">
      <div className="flex items-center gap-1">
        {phase === "idle" ? (
          <Button
            type="button"
            size="icon"
            className="size-9"
            tooltip={retained ? "重试转录" : "语音输入"}
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              if (retained) {
                const controller = new AbortController();
                operation.current = controller;
                void transcribe(retained, controller);
              } else void start();
            }}
          >
            <Mic className="size-4" />
          </Button>
        ) : (
          <>
            <Button
              type="button"
              size="icon"
              className="size-9"
              tooltip={phase === "recording" ? "结束并转录" : "取消"}
              variant="outline"
              onClick={() => (phase === "recording" ? recorder.current?.stop() : cancel())}
            >
              {phase === "recording" ? (
                <Square className="size-4" />
              ) : (
                <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
              )}
            </Button>
            <span
              role="status"
              className={phase === "recording" ? "text-muted-foreground text-xs tabular-nums" : "sr-only"}
            >
              {phase === "recording" ? `${seconds} / 60 秒` : phase === "permission" ? "等待麦克风权限…" : "正在转录…"}
            </span>
          </>
        )}
        {phase === "idle" && retained && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8"
            tooltip="丢弃录音"
            onClick={() => {
              setRetained(null);
              setError("");
            }}
          >
            <X className="size-3" />
          </Button>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="text-destructive bg-background absolute right-0 bottom-full mb-2 w-64 rounded-md border p-2 text-sm"
        >
          {error}
        </p>
      )}
      {!voice.id && voice.error && (
        <p
          role="alert"
          className="text-destructive bg-background absolute right-0 bottom-full mb-2 w-64 rounded-md border p-2 text-sm"
        >
          {voice.error}
        </p>
      )}
    </div>
  );
}
