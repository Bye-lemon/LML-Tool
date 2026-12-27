import * as React from "react";
import { Label as UILabel } from "@ui-sdk/react/label";
import { cn } from "@/lib/utils";

function Label({ className, ref, ...props }: React.ComponentProps<typeof UILabel>) {
  return (
    <UILabel
      ref={ref}
      className={cn(
        "text-foreground text-sm leading-none font-medium peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
