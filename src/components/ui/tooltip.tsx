import * as React from "react";
import { CircleHelp } from "@/components/ui/fluent-icons";
import {
  Tooltip as UITooltip,
  TooltipContent as UITooltipContent,
  TooltipTrigger as UITooltipTrigger,
} from "@ui-sdk/react/tooltip";
import { cn } from "@/lib/utils";

type UITooltipProps = React.ComponentProps<typeof UITooltip>;
type UITooltipTriggerProps = React.ComponentProps<typeof UITooltipTrigger>;
type UITooltipContentProps = React.ComponentProps<typeof UITooltipContent>;

function TooltipProvider({ children }: { children: React.ReactNode; delayDuration?: number }) {
  return <>{children}</>;
}

function Tooltip({ delayDuration, ...props }: UITooltipProps & { delayDuration?: number }) {
  return <UITooltip {...props} delay={delayDuration ?? props.delay} />;
}

function TooltipTrigger({ asChild = false, children, ref, ...props }: UITooltipTriggerProps & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <UITooltipTrigger {...props} ref={ref} render={children} />;
  }
  return (
    <UITooltipTrigger {...props} ref={ref}>
      {children}
    </UITooltipTrigger>
  );
}

function TooltipContent({
  className,
  sideOffset = 4,
  container = typeof document === "undefined" ? undefined : document.body,
  ref,
  ...props
}: UITooltipContentProps) {
  return (
    <UITooltipContent
      ref={ref}
      sideOffset={sideOffset}
      container={container}
      className={cn(
        "windows-flyout bg-popover text-popover-foreground duration-ui z-[60] overflow-hidden rounded-md border px-3 py-1.5 text-xs shadow-[var(--shadow-raised)] transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

export function HelpTooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label={label}
          className="focus-windows text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors"
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="max-w-xs leading-relaxed text-pretty">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
