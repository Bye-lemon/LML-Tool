import { Children, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

interface PageEnterProps {
  children: ReactNode;
  className?: string;
}

export function PageEnter({ children, className }: PageEnterProps) {
  return <div className={cn("animate-fade-in-up motion-reduce:animate-none", className)}>{children}</div>;
}

interface FadeInProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

export function FadeIn({ children, className, delay = 0 }: FadeInProps) {
  return (
    <div
      className={cn("animate-fade-in motion-reduce:animate-none", className)}
      style={{ animationDelay: `${delay}ms`, animationFillMode: "both" } as CSSProperties}
    >
      {children}
    </div>
  );
}

interface StaggerListProps {
  children: ReactNode;
  className?: string;
  itemClassName?: string;
  staggerMs?: number;
}

export function StaggerList({ children, className, itemClassName, staggerMs = 45 }: StaggerListProps) {
  return (
    <div className={className}>
      {Children.map(children, (child, index) => (
        <div
          key={index}
          className={cn("animate-fade-in-up motion-reduce:animate-none", itemClassName)}
          style={{ animationDelay: `${index * staggerMs}ms`, animationFillMode: "both" } as CSSProperties}
        >
          {child}
        </div>
      ))}
    </div>
  );
}

interface LoadingOverlayProps {
  show: boolean;
  label?: string;
  className?: string;
}

export function LoadingOverlay({ show, label = "加载中…", className }: LoadingOverlayProps) {
  if (!show) return null;

  return (
    <div
      className={cn(
        "bg-background/65 animate-fade-in absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] backdrop-blur-[1.5px] motion-reduce:animate-none",
        className,
      )}
      aria-hidden
    >
      <Spinner size="md" label={label} />
    </div>
  );
}
