import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import type { FluentIconComponent } from "@/components/ui/fluent-icons";
import type { ReactNode } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE, ENTER_Y } from "@/lib/motion-tokens";

interface EmptyStateProps {
  /** Optional illustration that carries the state's visual lead; it supplies its own width. */
  illustration?: ReactNode;
  icon?: FluentIconComponent;
  title: string;
  description?: ReactNode;
  /** A line that speaks to this state, shown under the description; kept short so it never becomes a second paragraph. */
  quote?: string;
  /** Who said it, without a leading dash: 老子《道德经》. */
  quoteBy?: string;
  action?: ReactNode;
  className?: string;
  variant?: "default" | "error";
}

export function EmptyState({
  illustration,
  icon: Icon,
  title,
  description,
  quote,
  quoteBy,
  action,
  className,
  variant = "default",
}: EmptyStateProps) {
  const reduceMotion = useWindowsReducedMotion();

  const content = (
    <>
      {illustration && <div className="mb-2.5">{illustration}</div>}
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
      {quote && (
        <figure className="mt-2.5 max-w-md">
          <blockquote className="text-muted-foreground text-[13px] leading-5">{quote}</blockquote>
          {quoteBy && (
            <figcaption className="text-muted-foreground/70 mt-0.5 text-[11px] leading-4">—— {quoteBy}</figcaption>
          )}
        </figure>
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
