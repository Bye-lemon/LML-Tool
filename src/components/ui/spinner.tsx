import { cn } from "@/lib/utils";

const sizeMap = {
  xs: { box: "h-3 w-3", border: "border-[1.5px]", inner: "border-[1.5px]" },
  sm: { box: "h-4 w-4", border: "border-2", inner: "border-[1.5px]" },
  md: { box: "h-5 w-5", border: "border-2", inner: "border-2" },
  lg: { box: "h-7 w-7", border: "border-[2.5px]", inner: "border-2" },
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
      <span className={cn("relative inline-flex shrink-0", s.box)}>
        <span
          className={cn(
            "border-foreground/20 border-t-foreground absolute inset-0 animate-spin rounded-full",
            s.border,
          )}
        />
        <span
          className={cn(
            "border-b-foreground/40 absolute inset-[18%] animate-spin rounded-full border-transparent [animation-direction:reverse] [animation-duration:1.35s]",
            s.inner,
          )}
        />
      </span>
      {label ? (
        <span className={cn("text-muted-foreground animate-pulse-soft text-sm", labelClassName)}>{label}</span>
      ) : (
        <span className="sr-only">加载中</span>
      )}
    </span>
  );
}
