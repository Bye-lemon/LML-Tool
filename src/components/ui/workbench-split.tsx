import { Children, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A two-pane workspace; persisted preferences never override available pane width. */
export function WorkbenchSplit({
  storageKey,
  label,
  defaultRatio = 38,
  minFirst = 256,
  minSecond = 360,
  className,
  children,
}: {
  storageKey: string;
  label: string;
  defaultRatio?: number;
  minFirst?: number;
  minSecond?: number;
  className?: string;
  children: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const id = useId();
  const key = `lml-tool-split:${storageKey}`;
  const [ratio, setRatio] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      const value = raw === null ? defaultRatio : Number(raw);
      return Number.isFinite(value) && value > 0 && value < 100 ? value : defaultRatio;
    } catch {
      return defaultRatio;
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
  const minimum = Math.ceil((minFirst / available) * 100);
  const maximum = Math.floor((1 - minSecond / available) * 100);
  const actual = wide ? Math.max(minimum, Math.min(maximum, ratio)) : ratio;
  const update = (value: number) => {
    const next = Math.max(minimum, Math.min(maximum, value));
    setRatio(next);
    try {
      localStorage.setItem(key, String(next));
    } catch {
      /* Layout remains usable when storage is unavailable. */
    }
  };
  const panels = Children.toArray(children);
  return (
    <div
      ref={container}
      data-layout={wide ? "horizontal" : "vertical"}
      className={cn("group/workbench grid min-h-0 min-w-0", !wide && "gap-4", className)}
      style={wide ? { gridTemplateColumns: `minmax(0,${actual}fr) 16px minmax(0,${100 - actual}fr)` } : undefined}
    >
      <div id={`${id}-first`} className="flex min-h-0 min-w-0 flex-col">
        {panels[0]}
      </div>
      {wide && (
        // WAI-ARIA window splitter is an interactive separator when aria-valuenow is present.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
          role="separator"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Interactive WAI-ARIA window splitter.
          tabIndex={0}
          aria-label={label}
          aria-orientation="vertical"
          aria-controls={`${id}-first`}
          aria-valuemin={minimum}
          aria-valuemax={maximum}
          aria-valuenow={Math.round(actual)}
          aria-valuetext={`左侧 ${Math.round(actual)}%`}
          title="拖动或使用左右方向键调整；Enter 或双击恢复默认比例"
          className="group focus-visible:outline-ring flex min-h-16 cursor-col-resize touch-none items-center justify-center self-stretch rounded focus-visible:outline-2"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const bounds = container.current!.getBoundingClientRect();
            update(((event.clientX - bounds.left - 8) / available) * 100);
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onDoubleClick={() => update(defaultRatio)}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
            const step = event.shiftKey ? 10 : 2;
            const value =
              event.key === "ArrowLeft"
                ? actual - step
                : event.key === "ArrowRight"
                  ? actual + step
                  : event.key === "Home"
                    ? minimum
                    : event.key === "End"
                      ? maximum
                      : event.key === "Enter"
                        ? defaultRatio
                        : null;
            if (value !== null) {
              event.preventDefault();
              update(value);
            }
          }}
        >
          <span className="bg-border group-hover:bg-primary h-12 w-1 rounded-full" />
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-col">{panels[1]}</div>
    </div>
  );
}
