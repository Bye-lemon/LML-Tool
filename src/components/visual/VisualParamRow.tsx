import { useEffect, useState } from "react";
import { HelpCircle } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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

  useEffect(() => {
    setText(formatForStep(value, step));
  }, [value, step]);

  const commitText = () => {
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      setText(formatForStep(value, step));
      return;
    }
    const next = snapToStep(parsed, min, max, step);
    setText(formatForStep(next, step));
    if (next !== value) onChange(next);
  };

  return (
    <div className={cn("grid grid-cols-[minmax(5.5rem,7.5rem)_1fr_3.75rem] items-center gap-2", className)}>
      <span className={cn("text-muted-foreground inline-flex items-center gap-1 text-xs", labelClassName)}>
        <span className="truncate">{label}</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              className="text-muted-foreground hover:text-foreground inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
              aria-label={`${label}说明`}
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed whitespace-pre-wrap">
            {hint}
          </TooltipContent>
        </Tooltip>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(snapToStep(Number(e.target.value), min, max, step))}
        className="accent-primary h-1.5 w-full"
        aria-label={label}
      />
      <input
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
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="border-border bg-background h-7 w-full rounded border px-1 text-right text-xs tabular-nums"
        aria-label={`${label}数值`}
      />
    </div>
  );
}
