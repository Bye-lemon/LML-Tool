import { useEffect, useId, useRef, useState } from "react";
import { Play, Pause, RotateCcw, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { waveformPeaks } from "@/lib/audio-waveform";

const clock = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
};

export function SpeechPlayer({
  blob,
  autoPlay = false,
  compact = false,
}: {
  blob: Blob;
  autoPlay?: boolean;
  compact?: boolean;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const clip = useId();
  const [decoded, setDecoded] = useState<{ source: Blob; peaks: number[]; error: string } | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playError, setPlayError] = useState("");
  const [volume, setVolume] = useState(1);
  const current = decoded?.source === blob ? decoded : null;
  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    const url = URL.createObjectURL(blob);
    player.src = url;
    if (autoPlay) void player.play().catch(() => setPlayError("自动播放未启动，请点击播放。"));
    let cancelled = false;
    let context: AudioContext | undefined;
    async function decode() {
      try {
        if (typeof AudioContext === "undefined") throw new Error("unavailable");
        context = new AudioContext();
        const buffer = await context.decodeAudioData(await blob.arrayBuffer());
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
        if (!cancelled) setDecoded({ source: blob, peaks: waveformPeaks(channels), error: "" });
      } catch {
        if (!cancelled) setDecoded({ source: blob, peaks: [], error: "此音频暂时无法绘制波形，仍可尝试播放或保存。" });
      } finally {
        if (context && context.state !== "closed") void context.close().catch(() => undefined);
      }
    }
    void decode();
    return () => {
      cancelled = true;
      player.pause();
      player.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [blob, autoPlay]);
  const seek = (value: number) => {
    if (!audio.current || !Number.isFinite(duration) || duration <= 0) return;
    audio.current.currentTime = Math.max(0, Math.min(duration, value));
    setTime(audio.current.currentTime);
  };
  const toggle = async () => {
    if (!audio.current) return;
    setPlayError("");
    if (playing) audio.current.pause();
    else {
      try {
        await audio.current.play();
      } catch {
        setPlayError("无法播放此音频，请保存后使用本地播放器打开。");
      }
    }
  };
  const progress = duration > 0 ? Math.min(1, time / duration) : 0;
  return (
    <div className="minimax-player space-y-4">
      {/* The full spoken script is supplied by the result panel; the API supplies no timed captions. */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={audio}
        aria-label="配音预览"
        aria-describedby={compact ? undefined : "minimax-spoken-text"}
        preload="metadata"
        onLoadedMetadata={() => {
          const value = audio.current?.duration ?? 0;
          setDuration(Number.isFinite(value) ? value : 0);
        }}
        onTimeUpdate={() => setTime(audio.current?.currentTime ?? 0)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setPlayError("无法播放此音频，请保存后使用本地播放器打开。")}
      />
      <div
        className={`minimax-waveform bg-muted/40 relative flex items-center overflow-hidden rounded-lg border ${compact ? "h-16" : "h-40"}`}
      >
        {current?.peaks.length ? (
          <svg
            className="h-full w-full"
            viewBox="0 0 800 160"
            preserveAspectRatio="none"
            aria-label="真实音频振幅波形"
            role="img"
          >
            <defs>
              <clipPath id={clip}>
                <rect width={800 * progress} height="160" />
              </clipPath>
            </defs>
            <line x1="0" y1="80" x2="800" y2="80" className="stroke-border" />
            {[false, true].map((active) => (
              <g
                key={String(active)}
                clipPath={active ? `url(#${clip})` : undefined}
                className={active ? "fill-primary" : "fill-muted-foreground/45"}
              >
                {current.peaks.map((peak, index) => (
                  <rect
                    key={index}
                    x={(index * 800) / current.peaks.length + 1}
                    y={80 - peak * 68}
                    width={Math.max(1, 800 / current.peaks.length - 2)}
                    height={Math.max(1, peak * 136)}
                    rx="1"
                  />
                ))}
              </g>
            ))}
            <line x1={800 * progress} x2={800 * progress} y1="12" y2="148" className="stroke-primary" strokeWidth="2" />
          </svg>
        ) : (
          <p role="status" className="text-muted-foreground w-full px-5 text-center text-sm">
            {current?.error || "正在解析音频波形…"}
          </p>
        )}
      </div>
      <Slider
        aria-label="播放位置"
        aria-valuetext={`${clock(time)} / ${clock(duration)}`}
        min={0}
        max={duration || 1}
        step={0.1}
        value={[time]}
        disabled={duration <= 0}
        onValueChange={([value]) => seek(value ?? 0)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void toggle()} aria-label={playing ? "暂停配音" : "播放配音"}>
          {playing ? <Pause aria-hidden="true" className="size-4" /> : <Play aria-hidden="true" className="size-4" />}
          {playing ? "暂停" : "播放"}
        </Button>
        <Button variant="ghost" onClick={() => seek(0)} disabled={duration <= 0}>
          <RotateCcw aria-hidden="true" className="size-4" />
          回到开头
        </Button>
        <span className="ml-auto text-sm tabular-nums" aria-live="off">
          {clock(time)} <span className="text-muted-foreground">/ {clock(duration)}</span>
        </span>
      </div>
      <div className="text-muted-foreground flex items-center gap-3 text-sm">
        <Volume2 aria-hidden="true" className="size-4" />
        <span>音量</span>
        <Slider
          className="max-w-36"
          aria-label="音量"
          min={0}
          max={1}
          step={0.05}
          value={[volume]}
          onValueChange={([value]) => {
            const next = value ?? 1;
            if (audio.current) audio.current.volume = next;
            setVolume(next);
          }}
        />
        <span className="tabular-nums">{Math.round(volume * 100)}%</span>
      </div>
      {playError && (
        <p role="alert" className="text-destructive text-sm">
          {playError}
        </p>
      )}
    </div>
  );
}
