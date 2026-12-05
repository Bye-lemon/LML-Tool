import * as React from "react";
import { Checkbox as UICheckbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Check } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

const Checkbox = React.forwardRef<HTMLButtonElement, React.ComponentProps<typeof UICheckbox>>(
  ({ className, ...props }, ref) => (
    <UICheckbox
      ref={ref}
      className={cn(
        "windows-checkbox peer border-input bg-control data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground focus-windows disabled:border-text-disabled disabled:bg-control-disabled disabled:text-text-disabled h-5 w-5 shrink-0 rounded-sm border transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100",
        className,
      )}
      {...props}
    >
      <CheckboxIndicator className="flex items-center justify-center text-current">
        <Check className="h-3.5 w-3.5" />
      </CheckboxIndicator>
    </UICheckbox>
  ),
);
Checkbox.displayName = "Checkbox";

export { Checkbox };
