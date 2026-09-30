import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HelpTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { count } from "@/lib/agent-trace/metrics";

export function TraceMetric({
  label,
  value,
  detail,
  help,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  help?: ReactNode;
}) {
  return (
    <div className="bg-card grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2">
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
        {label}
        {help && <HelpTooltip label={`${label}口径`}>{help}</HelpTooltip>}
      </div>
      <div className="font-mono text-base font-semibold tracking-tight tabular-nums">{value}</div>
      {detail && <div className="text-muted-foreground col-span-2 text-xs">{detail}</div>}
    </div>
  );
}
export function TracePanel({
  title,
  help,
  children,
  actions,
  className,
}: {
  title: string;
  help?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("bg-card min-w-0 rounded-lg border p-3", className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          {help && <HelpTooltip label={`${title}说明`}>{help}</HelpTooltip>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
export function TracePager({
  offset,
  total,
  size,
  onChange,
  busy,
}: {
  offset: number;
  total: number;
  size: number;
  onChange: (offset: number) => void;
  busy?: boolean;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus(busy);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs">
      <span className="text-muted-foreground" aria-live="polite">
        {total ? `${count(offset + 1)}–${count(Math.min(total, offset + size))} / ${count(total)}` : "0 条记录"}
      </span>
      <div className="flex gap-2">
        <Button
          ref={previousRef}
          aria-label="上一页"
          variant="outline"
          size="sm"
          disabled={busy || offset === 0}
          onClick={(e) => navigate("previous", e.currentTarget, () => onChange(Math.max(0, offset - size)))}
        >
          <ChevronLeft className="size-4" />
          上一页
        </Button>
        <Button
          ref={nextRef}
          aria-label="下一页"
          variant="outline"
          size="sm"
          disabled={busy || offset + size >= total}
          onClick={(e) => navigate("next", e.currentTarget, () => onChange(offset + size))}
        >
          下一页
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
export const chartTick = { fill: "var(--muted-foreground)", fontSize: 11 };
export const chartTooltip = {
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  fontSize: 12,
};
