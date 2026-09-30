import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { HelpTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface VisualParamRowProps {
  label: string;
  /** Meaning + what happens when increasing/decreasing. */
  hint: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  labelClassName?: string;
  onChange: (value: number) => void;
}

function clamp(n: number, min: number, max: number): number {
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function decimalsForStep(step: number): number {
  if (!Number.isFinite(step) || step >= 1) return 0;
  const s = String(step);
  const i = s.indexOf(".");
  return i < 0 ? 0 : s.length - i - 1;
}

function formatForStep(value: number, step: number): string {
  const d = decimalsForStep(step);
  return d > 0 ? value.toFixed(d) : String(Math.round(value));
}

function snapToStep(value: number, min: number, max: number, step: number): number {
  const clamped = clamp(value, min, max);
  if (!Number.isFinite(step) || step <= 0) return clamped;
  const steps = Math.round((clamped - min) / step);
  const snapped = min + steps * step;
  const d = decimalsForStep(step);
  const rounded = d > 0 ? Number(snapped.toFixed(d)) : Math.round(snapped);
  return clamp(rounded, min, max);
}

export function VisualParamRow({
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  disabled,
  className,
  labelClassName,
  onChange,
}: VisualParamRowProps) {
  const [text, setText] = useState(() => formatForStep(value, step));

  const [previousValue, setPreviousValue] = useState({ value, step });
  if (previousValue.value !== value || previousValue.step !== step) {
    setPreviousValue({ value, step });
    setText(formatForStep(value, step));
  }

  const commitText = () => {
    const parsed = Number(text);
    if (!text.trim() || !Number.isFinite(parsed)) {
      setText(formatForStep(value, step));
      return;
    }
    const next = snapToStep(parsed, min, max, step);
    setText(formatForStep(next, step));
    if (next !== value) onChange(next);
  };

  return (
    <div
      className={cn("grid min-w-0 grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_3.75rem] items-center gap-2", className)}
    >
      <span className={cn("text-muted-foreground inline-flex min-w-0 items-center gap-1 text-xs", labelClassName)}>
        <span className="truncate">{label}</span>
        <HelpTooltip label={`${label}说明`}>{hint}</HelpTooltip>
      </span>
      <Slider
        min={min}
        max={max}
        step={step}
        value={[value]}
        disabled={disabled}
        onValueChange={(e) => onChange(snapToStep(Number(e[0]), min, max, step))}
        className="accent-primary h-1.5 w-full"
        aria-label={label}
      />
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitText();
          }
        }}
        className="border-border bg-background h-8 w-full rounded border px-1 text-right text-xs tabular-nums"
        aria-label={`${label}数值`}
      />
    </div>
  );
}
