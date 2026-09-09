import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { cn } from "@/lib/utils";

const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, value, defaultValue, "aria-label": label, "aria-labelledby": labelledBy, ...props }, ref) => (
  <SliderPrimitive.Root
    ref={ref}
    value={value}
    defaultValue={defaultValue}
    className={cn(
      "relative flex min-h-5 w-full touch-none items-center select-none data-[disabled]:opacity-50",
      className,
    )}
    {...props}
  >
    <SliderPrimitive.Track className="windows-slider-track bg-muted relative h-1.5 w-full grow overflow-hidden rounded-full">
      <SliderPrimitive.Range className="windows-slider-range bg-primary absolute h-full" />
    </SliderPrimitive.Track>
    {(value ?? defaultValue ?? [0]).map((_, index) => (
      <SliderPrimitive.Thumb
        key={index}
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-disabled={props.disabled || undefined}
        className="windows-slider-thumb border-primary bg-background focus-windows block size-4 rounded-full border-2 shadow-sm outline-none data-[disabled]:pointer-events-none"
      />
    ))}
  </SliderPrimitive.Root>
));
Slider.displayName = SliderPrimitive.Root.displayName;

export { Slider };
