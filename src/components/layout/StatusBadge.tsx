import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const STATE_VARIANT: Record<string, "success" | "warning" | "secondary" | "outline"> = {
  running: "success",
  stopped: "secondary",
  stopping: "warning",
  pending: "warning",
  terminated: "outline",
};

interface StatusBadgeProps {
  state: string;
  className?: string;
}

export function StatusBadge({ state, className }: StatusBadgeProps) {
  const normalized =
    String(state ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "") || "unknown";
  const variant = STATE_VARIANT[normalized] ?? "outline";

  return (
    <Badge variant={variant} className={cn("font-mono text-[11px] tracking-wide uppercase", className)}>
      {normalized}
    </Badge>
  );
}
