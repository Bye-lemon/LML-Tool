import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WORKBENCH_GROUPS, type WorkbenchGroupId } from "@/components/development/workbench-model";
import { cn } from "@/lib/utils";

/** 左侧统一 Master 卡片导航：基础环境、JavaScript、Python、Rust、Go。 */
export function EcosystemRail({
  label,
  counts,
  issueCounts,
  selected,
  header,
  onSelect,
}: {
  label: string;
  counts: Record<WorkbenchGroupId, number>;
  issueCounts?: Partial<Record<WorkbenchGroupId, number>>;
  selected: WorkbenchGroupId;
  header?: ReactNode;
  onSelect: (id: WorkbenchGroupId) => void;
}) {
  return (
    <aside className="border-border bg-card/70 flex min-w-0 flex-col overflow-hidden rounded-lg border @min-[44rem]/dev:sticky @min-[44rem]/dev:top-3 @min-[44rem]/dev:max-h-[calc(100dvh-13rem)]">
      {header ? <div className="border-border border-b p-2">{header}</div> : null}
      <nav aria-label={label} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
        {WORKBENCH_GROUPS.map((group) => {
          const active = group.id === selected;
          const issues = issueCounts?.[group.id] ?? 0;
          return (
            <Button
              key={group.id}
              variant="ghost"
              size="sm"
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative justify-between border px-2.5 pl-3 font-normal",
                active
                  ? "bg-selected border-primary/40 text-foreground hover:bg-selected font-semibold"
                  : "hover:bg-accent/70 border-transparent",
              )}
              onClick={() => onSelect(group.id)}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="bg-primary absolute top-1.5 bottom-1.5 left-0.5 w-[3px] rounded-full"
                />
              ) : null}
              <span className="flex min-w-0 items-center gap-1.5">
                {issues > 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="bg-warning h-1.5 w-1.5 shrink-0 rounded-full"
                      title={`${issues} 个需要处理`}
                    />
                    <span className="sr-only">（{issues} 个需要处理）</span>
                  </>
                ) : null}
                <span className="truncate">{group.label}</span>
              </span>
              <Badge
                variant={active ? "default" : "secondary"}
                className="shrink-0 px-1.5 py-0 text-[11px] tabular-nums"
              >
                {counts[group.id] ?? 0}
              </Badge>
            </Button>
          );
        })}
      </nav>
    </aside>
  );
}
