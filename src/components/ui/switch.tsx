import * as React from "react";
import { Switch as UISwitch, SwitchThumb } from "@ui-sdk/react/switch";
import { cn } from "@/lib/utils";

const Switch = React.forwardRef<HTMLButtonElement, React.ComponentProps<typeof UISwitch>>(
  ({ className, ...props }, ref) => (
    <UISwitch
      className={cn(
        "windows-switch peer data-checked:bg-primary data-checked:border-primary data-unchecked:bg-control data-unchecked:border-input focus-windows disabled:border-text-disabled disabled:bg-control-disabled inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-full border border-transparent px-[3px] transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100",
        className,
      )}
      {...props}
      ref={ref}
    >
      <SwitchThumb
        className={cn(
          "windows-switch-thumb bg-foreground data-checked:bg-primary-foreground duration-ui pointer-events-none block h-3 w-3 rounded-full ring-0 transition-transform data-checked:translate-x-5 data-unchecked:translate-x-0 motion-reduce:transition-none",
        )}
        style={{ transitionTimingFunction: "var(--ease-expo-out)" }}
      />
    </UISwitch>
  ),
);
Switch.displayName = "Switch";

export { Switch };
