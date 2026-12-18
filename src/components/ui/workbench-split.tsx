import { Children, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable";
import { cn } from "@/lib/utils";

/** A two-pane workspace; persisted preferences never override available pane width. */
export function WorkbenchSplit({
  storageKey,
  label,
  defaultRatio = 38,
  defaultFirstWidth,
  minFirst = 256,
  minSecond = 360,
  className,
  onLayoutChange,
  children,
}: {
  storageKey: string;
  label: string;
  defaultRatio?: number;
  /** Initial first-pane width in pixels when the stored preference is absent. */
  defaultFirstWidth?: number;
  minFirst?: number;
  minSecond?: number;
  className?: string;
  /** Notifies callers when the panes stack or sit side by side. */
  onLayoutChange?: (layout: "horizontal" | "vertical") => void;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const id = useId();
  const key = `lml-tool-split:${storageKey}`;
  const [storedRatio, setStoredRatio] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return null;
      const value = Number(raw);
      return Number.isFinite(value) && value > 0 && value < 100 ? value : null;
    } catch {
      return null;
    }
  });
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setWidth(element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const available = Math.max(1, width - 16);
  const wide = width >= minFirst + minSecond + 80;
  const onLayoutChangeRef = useRef(onLayoutChange);
  useEffect(() => {
    onLayoutChangeRef.current = onLayoutChange;
  });
  useEffect(() => {
    onLayoutChangeRef.current?.(wide ? "horizontal" : "vertical");
  }, [wide]);
  const minimum = Math.ceil((minFirst / available) * 100);
  const maximum = Math.floor((1 - minSecond / available) * 100);
  const pixelRatio =
    defaultFirstWidth !== undefined && defaultFirstWidth > 0 && width > 0
      ? (defaultFirstWidth / available) * 100
      : null;
  const ratio = storedRatio ?? pixelRatio ?? defaultRatio;
  const actual = wide ? Math.max(minimum, Math.min(maximum, ratio)) : ratio;
  const update = (value: number) => {
    const next = Math.max(minimum, Math.min(maximum, value));
    setStoredRatio(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {
      /* Layout remains usable when storage is unavailable. */
    }
  };
  const reset = () => {
    setStoredRatio(null);
    try {
      localStorage.removeItem(key);
    } catch {
      /* Layout remains usable when storage is unavailable. */
    }
  };
  const panels = Children.toArray(children);
  const first = <div className="flex min-h-0 min-w-0 flex-col">{panels[0]}</div>;
  const second = <div className="flex min-h-0 min-w-0 flex-col">{panels[1]}</div>;
  return (
    <div
      ref={container}
      data-layout={wide ? "horizontal" : "vertical"}
      className={cn("group/workbench min-h-0 min-w-0", !wide && "grid gap-4", className)}
    >
      {wide ? (
        <Resizable
          orientation="horizontal"
          layout={[actual, 100 - actual]}
          onLayoutChange={(next) => update(next[0])}
          step={2}
          largeStep={10}
          className="h-full min-h-0 min-w-0"
        >
          <ResizablePanel id={`${id}-first`} minSize={`${minFirst}px`} maxSize={`${maximum}%`}>
            {first}
          </ResizablePanel>
          <ResizableHandle
            aria-label={label}
            title="拖动或使用左右方向键调整；Enter 或双击恢复默认比例"
            className="group focus-visible:outline-ring flex min-h-16 w-4 cursor-col-resize touch-none items-center justify-center self-stretch rounded focus-visible:outline-2"
            onDoubleClick={(event) => {
              event.preventDefault();
              reset();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              reset();
            }}
          >
            <span className="bg-border group-hover:bg-primary h-12 w-1 rounded-full" />
          </ResizableHandle>
          <ResizablePanel id={`${id}-second`} minSize={`${minSecond}px`}>
            {second}
          </ResizablePanel>
        </Resizable>
      ) : (
        <>
          {first}
          {second}
        </>
      )}
    </div>
  );
}
