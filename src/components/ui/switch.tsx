import * as React from "react";
import * as SwitchPrimitives from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      "windows-switch peer data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=unchecked]:bg-control data-[state=unchecked]:border-input focus-windows disabled:border-text-disabled disabled:bg-control-disabled inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-full border border-transparent px-[3px] transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100",
      className,
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        "windows-switch-thumb bg-foreground data-[state=checked]:bg-primary-foreground pointer-events-none block h-3 w-3 rounded-full ring-0 transition-transform duration-200 data-[state=checked]:translate-x-5 data-[state=unchecked]:translate-x-0 motion-reduce:transition-none",
      )}
      style={{ transitionTimingFunction: "var(--ease-expo-out)" }}
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
