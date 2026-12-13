import { Button } from "@/components/ui/button";
import { useKonamiCode } from "@/hooks/useKonamiCode";
import { captureSwarmBlueprint } from "@/lib/swarm/blueprint";
import { SwarmEngine, type SwarmPhase } from "@/lib/swarm/engine";
import { cn } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const SPEEDS = [1, 2, 3] as const;

function SwarmStage({ onExit }: { onExit: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SwarmEngine | null>(null);
  const closeRef = useRef<() => void>(() => {});
  const closingRef = useRef(false);
  const [phase, setPhase] = useState<SwarmPhase>("intro");
  const [progress, setProgress] = useState(0);
  const [speed, setSpeed] = useState<number>(2);
  const [ready, setReady] = useState(false);
  const [closing, setClosing] = useState(false);

  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(onExit, 170);
  }, [onExit]);

  useEffect(() => {
    closeRef.current = close;
  }, [close]);

  useEffect(() => {
    const app = document.getElementById("app");
    const hadInert = app?.hasAttribute("inert") ?? false;
    const previousAriaHidden = app?.getAttribute("aria-hidden") ?? null;
    if (app) {
      app.setAttribute("inert", "");
      app.setAttribute("aria-hidden", "true");
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    const onResize = () => closeRef.current();
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    overlayRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      if (!app) return;
      if (!hadInert) app.removeAttribute("inert");
      if (previousAriaHidden === null) app.removeAttribute("aria-hidden");
      else app.setAttribute("aria-hidden", previousAriaHidden);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    let engine: SwarmEngine | null = null;
    void (async () => {
      try {
        const blueprint = await captureSwarmBlueprint();
        if (disposed) return;
        engine = new SwarmEngine({
          canvas,
          blueprint,
          speed: 2,
          onPhase: setPhase,
          onProgress: (done, total) => setProgress(total > 0 ? done / total : 1),
          onError: (error) => {
            console.error("Swarm 重绘中断", error);
            closeRef.current();
          },
        });
        engineRef.current = engine;
        engine.start();
        setReady(true);
      } catch (error) {
        console.error("Swarm 重绘初始化失败", error);
        if (!disposed) closeRef.current();
      }
    })();
    return () => {
      disposed = true;
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setSpeed(speed);
  }, [speed]);

  const replay = useCallback(() => {
    engineRef.current?.replay();
  }, []);

  const percent = Math.round(progress * 100);

  return createPortal(
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label="光标群重绘"
      tabIndex={-1}
      data-swarm-ignore=""
      className={cn(
        "fixed inset-0 z-[2147483000] transition-opacity duration-150 outline-none",
        closing ? "opacity-0" : "animate-fade-in",
      )}
      style={{ background: "var(--background)" }}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      {!ready && (
        <p className="text-muted-foreground absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-sm">
          正在召集光标…
        </p>
      )}
      <div className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--popover)]/95 p-1 pl-3 shadow-[var(--shadow-modal)] backdrop-blur-sm">
        <span className="text-muted-foreground mr-1 min-w-8 text-xs tabular-nums">
          {phase === "done" ? "已重绘" : percent + "%"}
        </span>
        <div role="group" aria-label="重建速度" className="flex items-center gap-0.5">
          {SPEEDS.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={speed === value ? "secondary" : "ghost"}
              className="h-7 min-w-9 px-2 text-xs"
              aria-pressed={speed === value}
              onClick={() => setSpeed(value)}
            >
              {value}×
            </Button>
          ))}
        </div>
        <span className="mx-1 h-4 w-px bg-[var(--border)]" aria-hidden="true" />
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2.5 text-xs" onClick={replay}>
          重播
        </Button>
        <Button type="button" size="sm" variant="secondary" className="h-7 px-2.5 text-xs" onClick={close}>
          退出
        </Button>
      </div>
      <p className="text-muted-foreground absolute right-4 bottom-6 text-xs" aria-hidden="true">
        Esc 退出
      </p>
      <p className="sr-only" role="status" aria-live="polite">
        {phase === "done" ? "界面重绘完成" : "正在用光标群重绘界面"}
      </p>
    </div>,
    document.body,
  );
}

/** Easter egg: enter the Konami code to rebuild the current screen with a cursor swarm. */
export function SwarmRebuild() {
  const [open, setOpen] = useState(false);

  useKonamiCode(() => setOpen(true), !open);

  if (!open) return null;
  return <SwarmStage onExit={() => setOpen(false)} />;
}
