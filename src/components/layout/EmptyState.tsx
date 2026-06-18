import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  variant?: "default" | "error";
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
  variant = "default",
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "animate-fade-in-up flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-12 text-center motion-reduce:animate-none",
        variant === "error" ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted/20",
        className,
      )}
    >
      {Icon && (
        <div
          className={cn(
            "mb-3 flex h-12 w-12 items-center justify-center rounded-full",
            variant === "error" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary",
          )}
        >
          <Icon className="h-6 w-6" />
        </div>
      )}
      <p className={cn("text-sm font-medium", variant === "error" ? "text-destructive" : "text-foreground")}>{title}</p>
      {description && (
        <p className="text-muted-foreground [&_code]:bg-muted [&_strong]:text-foreground mt-1.5 max-w-md text-sm [&_code]:rounded [&_code]:px-1">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
