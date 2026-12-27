import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-md border font-medium transition-colors", {
  variants: {
    variant: {
      default: "border-border bg-secondary text-secondary-foreground",
      secondary: "border-transparent bg-secondary text-secondary-foreground",
      outline: "text-foreground",
      info: "border-primary/30 bg-primary/10 text-primary",
      success: "border-success/30 bg-success-surface text-success",
      warning: "border-warning/30 bg-warning-surface text-warning",
      destructive: "border-destructive/30 bg-destructive-surface text-destructive",
    },
    size: {
      default: "px-2 py-0.5 text-xs leading-4",
      sm: "px-1.5 py-0.5 text-[11px] leading-3.5",
    },
  },
  defaultVariants: { variant: "default", size: "default" },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant, size }), className)} {...props} />;
}

export { Badge, badgeVariants };
