import * as React from "react";
import {
  Select as UISelect,
  SelectContent as UISelectContent,
  SelectGroup as UISelectGroup,
  SelectItem as UISelectItem,
  SelectItemIndicator as UISelectItemIndicator,
  SelectLabel as UISelectLabel,
  SelectScrollDownArrow,
  SelectScrollUpArrow,
  SelectSeparator as UISelectSeparator,
  SelectTrigger as UISelectTrigger,
  SelectValue as UISelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown, ChevronUp } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";
import type { SelectOptions } from "@ui-sdk/core/select";

const SelectGroup = UISelectGroup;

type SelectProps = Omit<SelectOptions<string, false>, "value" | "defaultValue" | "onValueChange"> & {
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (value: string, details?: unknown) => void;
  children?: React.ReactNode;
};

const SelectRoot = UISelect as unknown as React.ComponentType<SelectProps>;

function Select({ value, defaultValue, onValueChange, ...props }: SelectProps) {
  return (
    <SelectRoot
      {...props}
      value={value}
      defaultValue={defaultValue}
      onValueChange={(next, details) => onValueChange?.(next ?? "", details)}
    />
  );
}

const SelectValue = React.forwardRef<HTMLSpanElement, React.ComponentProps<typeof UISelectValue>>((props, ref) => (
  <UISelectValue ref={ref} {...props} />
));
SelectValue.displayName = "SelectValue";

const SelectTrigger = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentProps<typeof UISelectTrigger>, "children"> & { asChild?: boolean; children?: React.ReactNode }
>(({ className, asChild = false, children, ...props }, ref) => {
  const trigger = (
    <UISelectTrigger
      ref={ref}
      className={cn(
        "windows-select-trigger windows-input border-input placeholder:text-muted-foreground bg-control disabled:bg-control-disabled disabled:text-text-disabled focus-windows flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-sm whitespace-nowrap transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100 [&>span]:line-clamp-1",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
    </UISelectTrigger>
  );
  if (asChild && React.isValidElement(children)) {
    return (
      <UISelectTrigger
        {...props}
        ref={ref}
        render={children}
        className={cn("windows-select-trigger windows-input", className)}
      />
    );
  }
  return trigger;
});
SelectTrigger.displayName = "SelectTrigger";

const SelectContent = React.forwardRef<
  HTMLDivElement,
  Omit<React.ComponentProps<typeof UISelectContent>, "children"> & { children?: React.ReactNode; position?: string }
>(({ className, children, position: _position, sideOffset = 4, collisionPadding = 8, onClick, ...props }, ref) => (
  <UISelectContent
    ref={ref}
    sideOffset={sideOffset}
    collisionPadding={collisionPadding}
    onClick={(event) => {
      event.stopPropagation();
      onClick?.(event);
    }}
    className={cn(
      "windows-select-content windows-flyout bg-popover text-popover-foreground relative z-[60] max-h-[var(--available-height)] min-w-[8rem] overflow-hidden rounded-xl border shadow-[var(--shadow-popover)]",
      className,
    )}
    {...props}
  >
    <SelectScrollUpArrow className="flex h-8 items-center justify-center">
      <ChevronUp className="size-3.5" />
    </SelectScrollUpArrow>
    {children}
    <SelectScrollDownArrow className="flex h-8 items-center justify-center">
      <ChevronDown className="size-3.5" />
    </SelectScrollDownArrow>
  </UISelectContent>
));
SelectContent.displayName = "SelectContent";

const SelectItem = React.forwardRef<
  HTMLDivElement,
  Omit<React.ComponentProps<typeof UISelectItem>, "children"> & { children?: React.ReactNode }
>(({ className, children, ...props }, ref) => (
  <UISelectItem
    ref={ref}
    className={cn(
      "windows-select-item windows-menu-item data-disabled:text-text-disabled relative flex min-h-8 w-full cursor-default items-center rounded-md py-1.5 pr-8 pl-3 text-sm outline-none select-none data-disabled:pointer-events-none",
      className,
    )}
    {...props}
  >
    <span className="absolute right-2 flex h-3.5 w-3.5 items-center justify-center">
      <UISelectItemIndicator>
        <Check className="h-4 w-4" />
      </UISelectItemIndicator>
    </span>
    {children}
  </UISelectItem>
));
SelectItem.displayName = "SelectItem";

const SelectLabel = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UISelectLabel>>(
  ({ className, ...props }, ref) => (
    <UISelectLabel ref={ref} className={cn("px-2 py-1.5 text-sm font-semibold", className)} {...props} />
  ),
);
SelectLabel.displayName = "SelectLabel";

const SelectSeparator = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UISelectSeparator>>(
  ({ className, ...props }, ref) => (
    <UISelectSeparator ref={ref} className={cn("bg-muted -mx-1 my-1 h-px", className)} {...props} />
  ),
);
SelectSeparator.displayName = "SelectSeparator";

export { Select, SelectGroup, SelectValue, SelectTrigger, SelectContent, SelectItem, SelectLabel, SelectSeparator };
