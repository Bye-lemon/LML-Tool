import * as React from "react";
import { Progress as UIProgress, ProgressIndicator, ProgressTrack } from "@ui-sdk/react/progress";
import { cn } from "@/lib/utils";

const Progress = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UIProgress>>(
  ({ className, value, max = 100, ...props }, ref) => {
    const maximum = Number.isFinite(max) && max > 0 ? max : 100;
    const current = typeof value === "number" && Number.isFinite(value) ? Math.min(maximum, Math.max(0, value)) : null;
    return (
      <UIProgress
        ref={ref}
        value={current}
        max={maximum}
        className={cn("windows-progress bg-muted relative h-1 w-full overflow-hidden rounded-full", className)}
        {...props}
      >
        <ProgressTrack className="h-full w-full">
          <ProgressIndicator
            className={cn(
              "bg-primary duration-ui h-full transition-[width] ease-out",
              current === null && "w-1/3 animate-pulse motion-reduce:animate-none",
            )}
          />
        </ProgressTrack>
      </UIProgress>
    );
  },
);
Progress.displayName = "Progress";

export { Progress };
