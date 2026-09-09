import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MonospacePath({
  value,
  className,
  mode = "break",
  muted = true,
}: {
  value: string;
  className?: string;
  mode?: "truncate" | "break";
  muted?: boolean;
}) {
  if (!value?.trim()) return null;
  return (
    <code
      title={value}
      className={cn(
        "block max-w-full min-w-0 font-mono text-[11px] leading-relaxed",
        muted ? "text-muted-foreground" : "text-foreground",
        mode === "truncate" ? "truncate" : "break-all",
        className,
      )}
    >
      {value}
    </code>
  );
}

export function PathBox({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "border-border/50 bg-muted/25 ring-border/15 min-w-0 rounded-md border px-2.5 py-2 ring-1 ring-inset",
        className,
      )}
    >
      {children}
    </div>
  );
}
