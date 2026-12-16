import { Button } from "@/components/ui/button";
import { WORKBENCH_GROUPS, type WorkbenchGroupId } from "@/components/development/workbench-model";
import { cn } from "@/lib/utils";

/** 左侧固定分组导航：基础环境、JavaScript、Python、Rust、Go。 */
export function EcosystemRail({
  label,
  counts,
  selected,
  onSelect,
}: {
  label: string;
  counts: Record<WorkbenchGroupId, number>;
  selected: WorkbenchGroupId;
  onSelect: (id: WorkbenchGroupId) => void;
}) {
  return (
    <nav aria-label={label} className="flex w-44 shrink-0 flex-col gap-0.5 self-start">
      <p className="text-muted-foreground px-2.5 pb-1 text-xs">分组</p>
      {WORKBENCH_GROUPS.map((group) => {
        const active = group.id === selected;
        return (
          <Button
            key={group.id}
            variant={active ? "secondary" : "ghost"}
            size="sm"
            aria-current={active ? "page" : undefined}
            className={cn(
              "justify-between px-2.5 font-normal",
              active && "border-border bg-control hover:bg-control-hover font-semibold",
            )}
            onClick={() => onSelect(group.id)}
          >
            <span>{group.label}</span>
            <span className={cn("text-xs tabular-nums", active ? "text-foreground" : "text-muted-foreground")}>
              {counts[group.id] ?? 0}
            </span>
          </Button>
        );
      })}
    </nav>
  );
}
