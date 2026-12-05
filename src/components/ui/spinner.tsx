import { LoaderCircle } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

const sizeMap = {
  xs: "size-3",
  sm: "size-4",
  md: "size-5",
  lg: "size-7",
} as const;

interface SpinnerProps {
  size?: keyof typeof sizeMap;
  label?: string;
  className?: string;
  labelClassName?: string;
  decorative?: boolean;
}

export function Spinner({ size = "md", label, className, labelClassName, decorative = false }: SpinnerProps) {
  const s = sizeMap[size];

  return (
    <span
      className={cn("inline-flex items-center gap-2.5", className)}
      role={decorative ? undefined : "status"}
      aria-live={decorative ? undefined : "polite"}
      aria-hidden={decorative || undefined}
    >
      <LoaderCircle aria-hidden="true" className={cn("shrink-0 animate-spin", s)} />
      {label ? (
        <span className={cn("text-muted-foreground animate-pulse-soft text-sm", labelClassName)}>{label}</span>
      ) : (
        <span className="sr-only">加载中</span>
      )}
    </span>
  );
}
