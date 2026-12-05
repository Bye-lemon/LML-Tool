import * as React from "react";
import { Label as UILabel } from "@ui-sdk/react/label";
import { cn } from "@/lib/utils";

const Label = React.forwardRef<HTMLLabelElement, React.ComponentProps<typeof UILabel>>(
  ({ className, ...props }, ref) => (
    <UILabel
      ref={ref}
      className={cn(
        "text-foreground text-sm leading-none font-medium peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        className,
      )}
      {...props}
    />
  ),
);
Label.displayName = "Label";

export { Label };
