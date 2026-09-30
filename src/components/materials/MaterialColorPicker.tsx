import { useEffect, useId, useRef, useState } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type Hsv = { h: number; s: number; v: number };
const clamp = (value: number) => Math.max(0, Math.min(1, value));
function toHsv(hex: string): Hsv {
  const rgb = [1, 3, 5].map((p) => parseInt(hex.slice(p, p + 2), 16) / 255);
  const [r, g, b] = rgb;
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const delta = max - min;
  const hue = !delta ? 0 : max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { h: (hue * 60 + 360) % 360, s: max ? delta / max : 0, v: max };
}
function toHex({ h, s, v }: Hsv): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const rgb =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return `#${rgb
    .map((n) =>
      Math.round((n + m) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
const presets = ["#0067c0", "#e81123", "#ffb900", "#107c10", "#8764b8", "#202020", "#ffffff", "#808080"];
/** Fluent flyout. Preview updates are distinct from committed palette updates. */
export function MaterialColorPicker({
  value,
  onPreview,
  onCommit,
  disabled,
}: {
  value: string;
  onPreview: (color: string) => void;
  onCommit: (color: string) => void;
  disabled?: boolean;
}) {
  const [hsv, setHsv] = useState(() => toHsv(value));
  const [lastValue, setLastValue] = useState(value);
  const [draft, setDraft] = useState(value.toUpperCase());
  const [error, setError] = useState("");
  const errorId = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  const latest = useRef(value);
  const dragging = useRef<number | null>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  if (lastValue !== value) {
    setLastValue(value);
    setHsv(toHsv(value));
    setDraft(value.toUpperCase());
  }
  function update(next: Hsv, commit = false) {
    const color = toHex(next);
    latest.current = color;
    setHsv(next);
    setLastValue(color);
    setDraft(color.toUpperCase());
    setError("");
    onPreview(color);
    if (commit) onCommit(color);
  }
  function point(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    update({
      ...hsv,
      s: clamp((event.clientX - box.left) / box.width),
      v: 1 - clamp((event.clientY - box.top) / box.height),
    });
  }
  function finish() {
    dragging.current = null;
    onCommit(latest.current);
  }
  function applyHex() {
    if (!/^#?[0-9a-f]{6}$/i.test(draft.trim())) {
      setError("请输入 6 位十六进制颜色，例如 #0067C0。");
      return;
    }
    update(toHsv(`#${draft.trim().replace(/^#/, "")}`), true);
  }
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-9 w-full justify-between px-2.5"
          disabled={disabled}
          aria-label="图标颜色"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="size-4 shrink-0 rounded-sm border border-black/20" style={{ backgroundColor: value }} />
            <span className="font-mono text-xs">{value.toUpperCase()}</span>
          </span>
          <ChevronDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 rounded-lg" aria-label="选择图标颜色">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">颜色</span>
          <span className="text-muted-foreground font-mono text-xs">{value.toUpperCase()}</span>
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label="饱和度与亮度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(hsv.s * 100)}
          aria-valuetext={`饱和度 ${Math.round(hsv.s * 100)}%，亮度 ${Math.round(hsv.v * 100)}%`}
          className="focus-windows relative h-40 touch-none overflow-hidden rounded-md border outline-none"
          style={{
            backgroundColor: toHex({ h: hsv.h, s: 1, v: 1 }),
            backgroundImage: "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)",
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.focus();
            dragging.current = e.pointerId;
            e.currentTarget.setPointerCapture(e.pointerId);
            point(e);
          }}
          onPointerMove={(e) => {
            if (dragging.current === e.pointerId) point(e);
          }}
          onPointerUp={(e) => {
            if (dragging.current !== e.pointerId) return;
            point(e);
            e.currentTarget.releasePointerCapture(e.pointerId);
            finish();
          }}
          onPointerCancel={finish}
          onLostPointerCapture={() => {
            if (dragging.current !== null) finish();
          }}
          onKeyDown={(e) => {
            const shift = e.shiftKey ? 0.1 : 0.01;
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
              e.preventDefault();
              update(
                {
                  ...hsv,
                  s:
                    e.key === "ArrowLeft"
                      ? clamp(hsv.s - shift)
                      : e.key === "ArrowRight"
                        ? clamp(hsv.s + shift)
                        : e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? 1
                            : hsv.s,
                  v: e.key === "ArrowUp" ? clamp(hsv.v + shift) : e.key === "ArrowDown" ? clamp(hsv.v - shift) : hsv.v,
                },
                true,
              );
            }
          }}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#000]"
            style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
          />
        </div>
        <SliderPrimitive.Root
          value={[hsv.h]}
          min={0}
          max={359}
          step={1}
          className="relative flex min-h-6 touch-none items-center select-none"
          onValueChange={([h]) => update({ ...hsv, h })}
          onValueCommit={() => onCommit(latest.current)}
        >
          <SliderPrimitive.Track
            className="relative h-3 grow rounded-full border"
            style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
          />
          <SliderPrimitive.Thumb
            aria-label="色相"
            className="windows-slider-thumb focus-windows relative block size-5 rounded-full border border-white bg-white shadow-sm outline-none after:absolute after:inset-1 after:rounded-full"
            style={{ backgroundColor: toHex({ h: hsv.h, s: 1, v: 1 }) }}
          />
        </SliderPrimitive.Root>
        <div className="grid grid-cols-4 gap-2" aria-label="常用颜色">
          {presets.map((color) => (
            <button
              type="button"
              key={color}
              aria-label={`选择颜色 ${color.toUpperCase()}`}
              aria-pressed={value.toLowerCase() === color}
              className="focus-windows bg-control hover:bg-control-hover flex h-8 items-center justify-center rounded-md border"
              style={{
                outline: value.toLowerCase() === color ? "2px solid var(--primary)" : undefined,
                outlineOffset: "1px",
              }}
              onClick={() => update(toHsv(color), true)}
            >
              <span
                aria-hidden
                className="h-4 w-8 rounded-sm border border-black/20"
                style={{ backgroundColor: color }}
              />
            </button>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1 space-y-1">
            <span className="block text-xs">十六进制颜色</span>
            <Input
              aria-label="十六进制颜色"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              className="font-mono"
              value={draft}
              maxLength={7}
              onChange={(e) => {
                setDraft(e.target.value);
                setError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyHex();
                }
              }}
            />
          </label>
          <Button variant="outline" onClick={applyHex}>
            应用
          </Button>
        </div>
        {error && (
          <p ref={errorRef} id={errorId} role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
