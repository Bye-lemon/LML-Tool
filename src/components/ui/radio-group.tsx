import * as React from "react";
import { RadioGroup as UIRadioGroup, Radio, RadioIndicator } from "@ui-sdk/react/radio";
import { cn } from "@/lib/utils";

const RadioGroup = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIRadioGroup>>(
  ({ className, loop = false, onKeyDown, onKeyDownCapture, ...props }, ref) => (
    <UIRadioGroup
      ref={ref}
      loop={loop}
      className={cn("grid gap-2", className)}
      onKeyDownCapture={(event) => {
        onKeyDownCapture?.(event);
        if (event.defaultPrevented || !(event.ctrlKey || event.metaKey)) return;
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
        const current = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="radio"]');
        if (!current) return;
        const radios = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
        );
        const direction = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
        const next = radios[radios.indexOf(current) + direction];
        event.preventDefault();
        event.stopPropagation();
        next?.focus();
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || (event.key !== "Home" && event.key !== "End")) return;
        const radios = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
        );
        const target = event.key === "Home" ? radios[0] : radios.at(-1);
        if (!target) return;
        event.preventDefault();
        target.focus();
        if (!event.ctrlKey && !event.metaKey) target.click();
      }}
      {...props}
    />
  ),
);
RadioGroup.displayName = "RadioGroup";

const RadioGroupItem = React.forwardRef<HTMLButtonElement, React.ComponentProps<typeof Radio>>(
  ({ className, ...props }, ref) => (
    <Radio
      ref={ref}
      className={cn(
        "windows-radio border-input bg-control text-primary-foreground data-checked:bg-primary data-checked:border-primary focus-windows disabled:border-text-disabled disabled:text-text-disabled aspect-square h-4 w-4 rounded-full border focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100",
        className,
      )}
      {...props}
    >
      <RadioIndicator className="flex items-center justify-center">
        {/* .fluent-icon forces 1em sizing, so draw the dot as a shape instead of a glyph. */}
        <span aria-hidden="true" className="size-2 rounded-full bg-current" />
      </RadioIndicator>
    </Radio>
  ),
);
RadioGroupItem.displayName = "RadioGroupItem";

export { RadioGroup, RadioGroupItem };
