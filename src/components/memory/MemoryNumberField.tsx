import { useEffect, useId, useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import {
  clampParam,
  groupDigits,
  parseParamNumber,
  positionOf,
  valueAtPosition,
  type MemoryParam,
} from "@/lib/model-memory-params";

/**
 * One numeric parameter: a logarithmic (or linear) slider plus a precise input
 * that read the same bounds. Empty input means "follow the default", which is
 * different from zero; out-of-range text is clamped with a visible reason.
 */
export function MemoryNumberField({
  param,
  value,
  onChange,
  disabled,
  hint,
}: {
  param: MemoryParam;
  /** Raw stored text; empty string follows the default. */
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const id = useId();
  const followingDefault = value.trim() === "";
  const numeric = followingDefault ? param.fallback : Number(value);
  const current = Number.isFinite(numeric) ? clampParam(param, numeric) : param.fallback;
  const [draft, setDraft] = useState(followingDefault ? "" : groupDigits(current));
  const [clamped, setClamped] = useState<{ to: number; bound: "min" | "max" } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const focused = useRef(false);

  useEffect(() => {
    if (focused.current) return;
    setDraft(followingDefault ? "" : groupDigits(current));
  }, [current, followingDefault]);

  function commit(raw: string) {
    if (raw.trim() === "") {
      setClamped(null);
      setInvalid(false);
      onChange("");
      setDraft("");
      return;
    }
    const amount = parseParamNumber(raw);
    if (amount === null) {
      setClamped(null);
      setInvalid(true);
      setDraft(followingDefault ? "" : groupDigits(current));
      return;
    }
    setInvalid(false);
    const next = clampParam(param, amount);
    const bound = amount < param.min ? "min" : amount > param.max ? "max" : null;
    onChange(String(next));
    setDraft(groupDigits(next));
    setClamped(bound ? { to: next, bound } : null);
  }

  return (
    <div className="space-y-1">
      <div className="flex items-end justify-between gap-2">
        <label htmlFor={id} className="text-muted-foreground pb-0.5 text-xs">
          {param.label}
        </label>
        <div className="flex items-baseline gap-1">
          {followingDefault && (
            <span className="border-border text-muted-foreground rounded border px-1 text-[10px] leading-4">默认</span>
          )}
          <Input
            id={id}
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={draft}
            placeholder={groupDigits(param.fallback)}
            onFocus={() => {
              focused.current = true;
            }}
            onChange={(event) => {
              setDraft(event.target.value);
              setClamped(null);
              setInvalid(false);
            }}
            onBlur={(event) => {
              focused.current = false;
              commit(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commit((event.target as HTMLInputElement).value);
              }
              if (event.key === "Escape") {
                setDraft(followingDefault ? "" : groupDigits(current));
                setClamped(null);
                setInvalid(false);
              }
              if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                const step = event.shiftKey ? param.step * 10 : param.step;
                const delta = event.key === "ArrowUp" ? step : -step;
                const next = clampParam(param, current + delta);
                onChange(String(next));
                setDraft(groupDigits(next));
              }
            }}
            className="border-border text-foreground focus:border-b-primary h-7 w-[76px] rounded-sm border-0 border-b bg-transparent px-1 text-right font-mono text-xs tabular-nums focus:border-b-2"
          />
          <span className="text-muted-foreground text-[10px]">{param.unit}</span>
        </div>
      </div>
      <Slider
        min={0}
        max={1000}
        step={1}
        value={[positionOf(param, current)]}
        disabled={disabled}
        aria-label={param.label}
        onValueChange={([position]) => {
          const next = valueAtPosition(param, position);
          onChange(String(next));
          setDraft(groupDigits(next));
          setClamped(null);
          setInvalid(false);
        }}
      />
      <div className="text-muted-foreground flex justify-between font-mono text-[9.5px] tabular-nums">
        <span>{groupDigits(param.min)}</span>
        <span>{groupDigits(param.max)}</span>
      </div>
      {clamped !== null && (
        <p className="text-warning text-[10.5px] leading-4">
          已限制为 {groupDigits(clamped.to)}（{clamped.bound === "min" ? "下限" : "上限"}）
        </p>
      )}
      {invalid && <p className="text-destructive text-[10.5px] leading-4">请输入数字；留空跟随默认值</p>}
      {hint && <p className="text-muted-foreground text-[10.5px] leading-4">{hint}</p>}
    </div>
  );
}
