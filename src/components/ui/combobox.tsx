import * as React from "react";
import { Check, ChevronDown } from "@/components/ui/fluent-icons";
import {
  Combobox as UICombobox,
  ComboboxContent as UIComboboxContent,
  ComboboxEmpty as UIComboboxEmpty,
  ComboboxGroup as UIComboboxGroup,
  ComboboxGroupLabel as UIComboboxGroupLabel,
  ComboboxInput as UIComboboxInput,
  ComboboxItem as UIComboboxItem,
  ComboboxItemIndicator as UIComboboxItemIndicator,
  ComboboxLabel as UIComboboxLabel,
  ComboboxList as UIComboboxList,
  ComboboxTrigger as UIComboboxTrigger,
} from "@ui-sdk/react/combobox";
import { cn } from "@/lib/utils";
import type { ComboboxProps } from "@ui-sdk/react/combobox";

function Combobox({ className, ...props }: ComboboxProps<string, false> & { className?: string }) {
  if (!className) return <UICombobox {...props} />;
  return (
    <div className={className}>
      <UICombobox {...props} />
    </div>
  );
}

const ComboboxLabel = React.forwardRef<HTMLLabelElement, React.ComponentProps<typeof UIComboboxLabel>>(
  ({ className, ...props }, ref) => (
    <UIComboboxLabel ref={ref} className={cn("text-foreground text-sm font-medium", className)} {...props} />
  ),
);
ComboboxLabel.displayName = "ComboboxLabel";

/** 布局包装层；输入与列表行为由 SDK 提供。 */
const ComboboxAnchor = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("relative flex min-w-0 items-center", className)} {...props} />
  ),
);
ComboboxAnchor.displayName = "ComboboxAnchor";

const ComboboxInput = React.forwardRef<HTMLInputElement, React.ComponentProps<typeof UIComboboxInput>>(
  ({ className, ...props }, ref) => (
    <UIComboboxInput
      ref={ref}
      className={cn("windows-input h-9 w-full min-w-0 rounded-md border px-2.5 pr-16 text-sm", className)}
      {...props}
    />
  ),
);
ComboboxInput.displayName = "ComboboxInput";

const ComboboxTrigger = React.forwardRef<HTMLButtonElement, React.ComponentProps<typeof UIComboboxTrigger>>(
  ({ className, children, ...props }, ref) => (
    <UIComboboxTrigger
      ref={ref}
      className={cn(
        "focus-windows text-muted-foreground hover:bg-muted hover:text-foreground absolute right-1 inline-flex size-7 items-center justify-center rounded-md transition-colors",
        className,
      )}
      {...props}
    >
      {children ?? <ChevronDown className="size-4" aria-hidden="true" />}
    </UIComboboxTrigger>
  ),
);
ComboboxTrigger.displayName = "ComboboxTrigger";

const ComboboxContent = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIComboboxContent>>(
  ({ className, ...props }, ref) => (
    <UIComboboxContent
      ref={ref}
      className={cn(
        "windows-flyout bg-popover text-popover-foreground z-[60] max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-y-auto rounded-xl border p-1 shadow-[var(--shadow-popover)]",
        className,
      )}
      {...props}
    />
  ),
);
ComboboxContent.displayName = "ComboboxContent";

const ComboboxList = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIComboboxList>>(
  ({ className, ...props }, ref) => <UIComboboxList ref={ref} className={className} {...props} />,
);
ComboboxList.displayName = "ComboboxList";

const ComboboxGroup = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIComboboxGroup>>(
  ({ className, ...props }, ref) => <UIComboboxGroup ref={ref} className={cn("py-1", className)} {...props} />,
);
ComboboxGroup.displayName = "ComboboxGroup";

const ComboboxGroupLabel = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIComboboxGroupLabel>>(
  ({ className, ...props }, ref) => (
    <UIComboboxGroupLabel
      ref={ref}
      className={cn("text-muted-foreground px-2 py-1.5 text-xs font-medium", className)}
      {...props}
    />
  ),
);
ComboboxGroupLabel.displayName = "ComboboxGroupLabel";

const ComboboxEmpty = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIComboboxEmpty>>(
  ({ className, ...props }, ref) => (
    <UIComboboxEmpty
      ref={ref}
      className={cn("text-muted-foreground px-2 text-center text-sm data-empty:py-6", className)}
      {...props}
    />
  ),
);
ComboboxEmpty.displayName = "ComboboxEmpty";

const ComboboxItem = React.forwardRef<
  HTMLDivElement,
  Omit<React.ComponentProps<typeof UIComboboxItem>, "children"> & { children?: React.ReactNode }
>(({ className, children, ...props }, ref) => (
  <UIComboboxItem
    ref={ref}
    className={cn(
      "windows-menu-item data-highlighted:bg-accent data-highlighted:text-accent-foreground relative flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-selected:bg-[var(--selected)]",
      className,
    )}
    {...props}
  >
    <span className="min-w-0 flex-1">{children as React.ReactNode}</span>
    <UIComboboxItemIndicator className="text-primary flex size-4 shrink-0 items-center justify-center">
      <Check className="size-4" aria-hidden="true" />
    </UIComboboxItemIndicator>
  </UIComboboxItem>
));
ComboboxItem.displayName = "ComboboxItem";

export {
  Combobox,
  ComboboxLabel,
  ComboboxAnchor,
  ComboboxInput,
  ComboboxTrigger,
  ComboboxContent,
  ComboboxList,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxItem,
};
