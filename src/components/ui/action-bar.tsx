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

function ActionBar({
  open = true,
  inline: _inline,
  onOpenChange,
  onEscapeKeyDown,
  onKeyDown,
  ref,
  ...props
}: ActionBarProps) {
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
}

function ActionBarGroup({ className, ref, ...props }: React.ComponentProps<typeof ToolbarGroup>) {
  return <ToolbarGroup ref={ref} className={cn("flex flex-wrap items-center gap-1.5", className)} {...props} />;
}

function ActionBarItem({
  className,
  variant = "default",
  onSelect,
  onClick,
  ref,
  ...props
}: Omit<React.ComponentProps<typeof ToolbarButton>, "className"> & {
  className?: string;
  variant?: "default" | "ghost" | "outline";
  onSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <ToolbarButton
      ref={ref}
      {...props}
      className={cn(buttonVariants({ variant: variant === "ghost" ? "ghost" : variant, size: "sm" }), className)}
      onClick={(event) => {
        onClick?.(event);
        onSelect?.(event);
      }}
    />
  );
}

function ActionBarSelection({ className, ref, ...props }: React.ComponentProps<"span">) {
  return <span ref={ref} className={cn("text-muted-foreground text-xs", className)} {...props} />;
}

export { ActionBar, ActionBarGroup, ActionBarItem, ActionBarSelection };
