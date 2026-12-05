import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import type { FluentIconComponent } from "@/components/ui/fluent-icons";
import type { ReactNode } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE, ENTER_Y } from "@/lib/motion-tokens";

interface EmptyStateProps {
  icon?: FluentIconComponent;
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
  const reduceMotion = useWindowsReducedMotion();

  const content = (
    <>
      {Icon && (
        <div
          className={cn(
            "mb-2.5 flex h-11 w-11 items-center justify-center rounded-full",
            variant === "error" ? "bg-destructive/10 text-destructive" : "bg-muted text-foreground",
          )}
        >
          <Icon className="h-6 w-6" />
        </div>
      )}
      <p className={cn("text-sm font-medium", variant === "error" ? "text-destructive" : "text-foreground")}>{title}</p>
      {description && (
        <p className="text-muted-foreground [&_code]:bg-muted [&_strong]:text-foreground mt-1.5 max-w-md text-[13px] leading-5 [&_code]:rounded [&_code]:px-1">
          {description}
        </p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </>
  );

  if (reduceMotion) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center rounded-md border border-dashed px-6 py-10 text-center",
          variant === "error" ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted/20",
          className,
        )}
      >
        {content}
      </div>
    );
  }

  return (
    <motion.div
      className={cn(
        "flex flex-col items-center justify-center rounded-md border border-dashed px-6 py-10 text-center",
        variant === "error" ? "border-destructive/30 bg-destructive/5" : "border-border bg-muted/20",
        className,
      )}
      initial={{ opacity: 0, y: ENTER_Y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.ui, ease: EASE.expoOut }}
    >
      {content}
    </motion.div>
  );
}
