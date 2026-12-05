import * as React from "react";
import { Separator as UISeparator } from "@ui-sdk/react/separator";
import { cn } from "@/lib/utils";

type SeparatorProps = Omit<React.ComponentProps<typeof UISeparator>, "className" | "orientation" | "decorative"> & {
  className?: string;
  orientation?: "horizontal" | "vertical";
  decorative?: boolean;
};

const Separator = React.forwardRef<HTMLDivElement, SeparatorProps>(
  ({ className, orientation = "horizontal", decorative = true, ...props }, ref) => (
    <UISeparator
      ref={ref}
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "bg-border shrink-0",
        orientation === "horizontal" ? "h-[1px] w-full" : "h-full w-[1px]",
        className,
      )}
      {...props}
    />
  ),
);
Separator.displayName = "Separator";

export { Separator };
