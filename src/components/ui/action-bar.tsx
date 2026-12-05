import * as React from "react";
import { Toolbar, ToolbarButton, ToolbarGroup } from "@ui-sdk/react/toolbar";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ActionBarProps = React.ComponentProps<typeof Toolbar> & {
  inline?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onEscapeKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
};

const ActionBar = React.forwardRef<HTMLDivElement, ActionBarProps>(
  ({ open = true, inline: _inline, onOpenChange, onEscapeKeyDown, onKeyDown, ...props }, ref) => {
    if (!open) return null;
    return (
      <Toolbar
        ref={ref}
        {...props}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key !== "Escape" || event.defaultPrevented) return;
          onEscapeKeyDown?.(event);
          if (!event.defaultPrevented) onOpenChange?.(false);
        }}
      />
    );
  },
);
ActionBar.displayName = "ActionBar";

const ActionBarGroup = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof ToolbarGroup>>(
  ({ className, ...props }, ref) => (
    <ToolbarGroup ref={ref} className={cn("flex flex-wrap items-center gap-1.5", className)} {...props} />
  ),
);
ActionBarGroup.displayName = "ActionBarGroup";

const ActionBarItem = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentProps<typeof ToolbarButton>, "className"> & {
    className?: string;
    variant?: "default" | "ghost" | "outline";
    onSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  }
>(({ className, variant = "default", onSelect, onClick, ...props }, ref) => (
  <ToolbarButton
    ref={ref}
    {...props}
    className={cn(buttonVariants({ variant: variant === "ghost" ? "ghost" : variant, size: "sm" }), className)}
    onClick={(event) => {
      onClick?.(event);
      onSelect?.(event);
    }}
  />
));
ActionBarItem.displayName = "ActionBarItem";

const ActionBarSelection = React.forwardRef<HTMLSpanElement, React.ComponentPropsWithoutRef<"span">>(
  ({ className, ...props }, ref) => (
    <span ref={ref} className={cn("text-muted-foreground text-xs", className)} {...props} />
  ),
);
ActionBarSelection.displayName = "ActionBarSelection";

export { ActionBar, ActionBarGroup, ActionBarItem, ActionBarSelection };
