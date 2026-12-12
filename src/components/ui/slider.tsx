import * as React from "react";
import { Slider as UISlider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/react/slider";
import { cn } from "@/lib/utils";

type SliderProps = Omit<React.ComponentProps<typeof UISlider>, "value" | "defaultValue" | "onValueChange"> & {
  value?: number[];
  defaultValue?: number[];
  onValueChange?: (value: number[], details: unknown) => void;
};

const Slider = React.forwardRef<HTMLDivElement, SliderProps>(
  (
    {
      className,
      value,
      defaultValue,
      onValueChange,
      disabled,
      min,
      max,
      "aria-label": label,
      "aria-labelledby": labelledBy,
      ...props
    },
    ref,
  ) => {
    const thumbs = React.useMemo(() => {
      const values = value ?? defaultValue ?? [0];
      return Array.isArray(values) ? values : [values];
    }, [value, defaultValue]);
    const rootRef = React.useRef<HTMLDivElement>(null);
    const setRoot = React.useCallback(
      (node: HTMLDivElement | null) => {
        rootRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      },
      [ref],
    );
    React.useEffect(() => {
      const root = rootRef.current;
      if (!root) return;
      const inputs = root.querySelectorAll<HTMLInputElement>('input[type="range"]');
      inputs.forEach((input, index) => {
        input.setAttribute("aria-valuenow", String(thumbs[index] ?? 0));
        input.setAttribute("aria-valuemin", String(min ?? 0));
        input.setAttribute("aria-valuemax", String(max ?? 100));
        if (disabled) input.setAttribute("aria-disabled", "true");
        else input.removeAttribute("aria-disabled");
      });
    }, [disabled, max, min, thumbs, value, defaultValue]);
    return (
      <UISlider
        ref={setRoot}
        min={min}
        max={max}
        value={value}
        defaultValue={defaultValue}
        onValueChange={onValueChange as never}
        disabled={disabled}
        aria-label={label}
        aria-labelledby={labelledBy}
        className={cn(
          "relative flex min-h-5 w-full touch-none items-center select-none data-disabled:opacity-100",
          className,
        )}
        {...props}
      >
        <SliderControl className="relative flex h-5 w-full grow items-center">
          <SliderTrack className="windows-slider-track bg-input relative h-1 w-full grow overflow-hidden rounded-full">
            <SliderIndicator className="windows-slider-range bg-primary absolute h-full" />
          </SliderTrack>
          {thumbs.map((_, index) => (
            <SliderThumb
              key={index}
              index={index}
              aria-valuenow={thumbs[index]}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-disabled={disabled || undefined}
              aria-label={label}
              aria-labelledby={labelledBy}
              className="windows-slider-thumb border-input bg-card focus-windows after:bg-primary data-disabled:after:bg-text-disabled relative block size-5 shrink-0 cursor-grab rounded-full border-2 shadow-[0_1px_2px_rgb(0_0_0_/_0.18)] outline-none after:absolute after:inset-[5px] after:rounded-full after:transition-colors hover:after:bg-[var(--primary-hover)] active:cursor-grabbing data-disabled:pointer-events-none"
            />
          ))}
        </SliderControl>
      </UISlider>
    );
  },
);
Slider.displayName = "Slider";

export { Slider };
