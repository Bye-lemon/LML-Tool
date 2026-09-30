import * as React from "react";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { Circle } from "lucide-react";
import { cn } from "@/lib/utils";

function nextRadioItem(
  event: React.KeyboardEvent<HTMLDivElement>,
  items: HTMLButtonElement[],
  current: HTMLButtonElement,
) {
  if (event.key === "Home") return items[0];
  if (event.key === "End") return items.at(-1);

  const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
  const sign = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
  const currentRect = current.getBoundingClientRect();
  const hasLayout = currentRect.width > 0 || currentRect.height > 0;

  if (hasLayout) {
    const currentX = currentRect.left + currentRect.width / 2;
    const currentY = currentRect.top + currentRect.height / 2;
    const candidates = items.flatMap((item) => {
      if (item === current) return [];
      const rect = item.getBoundingClientRect();
      const deltaX = rect.left + rect.width / 2 - currentX;
      const deltaY = rect.top + rect.height / 2 - currentY;
      const primary = (horizontal ? deltaX : deltaY) * sign;
      if (primary <= 0) return [];
      const secondary = Math.abs(horizontal ? deltaY : deltaX);
      return [{ item, score: primary + secondary * 1.5 }];
    });
    candidates.sort((a, b) => a.score - b.score);
    return candidates[0]?.item;
  }

  const currentIndex = items.indexOf(current);
  return items[currentIndex + sign];
}

const RadioGroup = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>
>(({ className, onKeyDownCapture, ...props }, ref) => {
  return (
    <RadioGroupPrimitive.Root
      className={cn("grid gap-2", className)}
      {...props}
      onKeyDownCapture={(event) => {
        onKeyDownCapture?.(event);
        if (event.defaultPrevented || event.altKey) return;
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;

        const current = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="radio"]');
        if (!current) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')).filter(
          (item) => !item.disabled && item.getAttribute("aria-disabled") !== "true",
        );
        const next = nextRadioItem(event, items, current);

        event.preventDefault();
        event.stopPropagation();
        if (!next || next === current) return;

        next.focus();
        if (!event.ctrlKey && !event.metaKey) next.click();
      }}
      ref={ref}
    />
  );
});
RadioGroup.displayName = RadioGroupPrimitive.Root.displayName;

const RadioGroupItem = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>
>(({ className, ...props }, ref) => {
  return (
    <RadioGroupPrimitive.Item
      ref={ref}
      className={cn(
        "windows-radio border-input bg-control text-primary-foreground data-[state=checked]:bg-primary data-[state=checked]:border-primary focus-windows disabled:border-text-disabled disabled:text-text-disabled aspect-square h-4 w-4 rounded-full border focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100",
        className,
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator className="flex items-center justify-center">
        <Circle className="h-2 w-2 fill-current text-current" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
});
RadioGroupItem.displayName = RadioGroupPrimitive.Item.displayName;

export { RadioGroup, RadioGroupItem };
