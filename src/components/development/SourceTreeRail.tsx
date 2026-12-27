import { useState } from "react";
import { ChevronDown, ChevronRight, Search } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EvidenceMark } from "@/components/development/WorkbenchStatus";
import { WORKBENCH_GROUPS, type WorkbenchGroupId } from "@/components/development/workbench-model";
import { STATE_COPY } from "@/lib/state-copy";
import { cn } from "@/lib/utils";
import type { WorkbenchSource_Serialize as WorkbenchSource } from "@/lib/generated/specta-bindings";

/** 软件源左侧可折叠分组树：整行点击直接选中，消除三栏拥挤与重复「编辑」按钮。 */
export function SourceTreeRail({
  sources,
  selectedGroup,
  selectedSourceId,
  search,
  onSearchChange,
  onSelectSource,
}: {
  sources: WorkbenchSource[];
  selectedGroup: WorkbenchGroupId;
  selectedSourceId: string | undefined;
  search: string;
  onSearchChange: (value: string) => void;
  onSelectSource: (groupId: WorkbenchGroupId, sourceId: string) => void;
}) {
  const [expandedOverrides, setExpandedOverrides] = useState<Partial<Record<WorkbenchGroupId, boolean>>>({});
  const trimmed = search.trim().toLocaleLowerCase();

  const groups = WORKBENCH_GROUPS.map((group) => {
    const allInGroup = sources.filter((source) => group.ecosystems.includes(source.ecosystem));
    const visible = trimmed
      ? allInGroup.filter((source) =>
          [source.id, source.label, source.value ?? "", source.origin, group.label].some((value) =>
            value.toLocaleLowerCase().includes(trimmed),
          ),
        )
      : allInGroup;
    return { group, total: allInGroup.length, visible };
  }).filter((entry) => entry.total > 0 && (!trimmed || entry.visible.length > 0));

  const isExpanded = (id: WorkbenchGroupId) => {
    if (trimmed) return true;
    if (id in expandedOverrides) return Boolean(expandedOverrides[id]);
    return sources.length <= 12 || id === selectedGroup;
  };

  const toggleGroup = (id: WorkbenchGroupId) => {
    setExpandedOverrides((prev) => ({ ...prev, [id]: !isExpanded(id) }));
  };

  return (
    <aside
      aria-label="软件源分组树"
      className="border-border bg-card/70 flex max-h-[18rem] min-w-0 flex-col overflow-hidden rounded-lg border @min-[44rem]/dev:sticky @min-[44rem]/dev:top-3 @min-[44rem]/dev:max-h-[calc(100dvh-13rem)]"
    >
      <div className="border-border border-b p-2">
        <div className="relative flex items-center">
          <Search className="text-muted-foreground pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
          <Input
            className="h-8 w-full pl-8 text-xs"
            aria-label="搜索软件源"
            placeholder="搜索软件源…"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>
      </div>

      <nav aria-label="软件源分组" className="flex min-h-[4rem] flex-1 flex-col gap-1 overflow-y-auto p-1.5">
        {groups.length === 0 ? (
          <p className="text-muted-foreground px-3 py-5 text-center text-xs">
            {trimmed ? STATE_COPY["no-results"].title : STATE_COPY.empty.title}
          </p>
        ) : (
          groups.map(({ group, total, visible }) => {
            const expanded = isExpanded(group.id);
            const activeGroup = group.id === selectedGroup;
            return (
              <div key={group.id} role="region" aria-label={`${group.label} 软件源`} className="min-w-0">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={expanded}
                  className={cn(
                    "w-full justify-between px-1.5 text-xs font-semibold",
                    activeGroup ? "bg-muted/60 text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => toggleGroup(group.id)}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">{group.label}</span>
                  </span>
                  <span className="text-muted-foreground shrink-0 text-[11px] font-normal tabular-nums">{total}</span>
                </Button>

                {expanded ? (
                  <div className="border-border mt-0.5 ml-2.5 flex flex-col gap-0.5 border-l pl-2">
                    {visible.map((source) => {
                      const active = source.id === selectedSourceId;
                      return (
                        <Button
                          key={source.id}
                          variant="ghost"
                          size="bare"
                          aria-pressed={active}
                          aria-label={`配置 ${source.label}`}
                          className={cn(
                            "relative flex w-full min-w-0 flex-col items-stretch gap-0.5 rounded-md border px-2 py-1.5 pl-2.5 text-left font-normal whitespace-normal transition-colors",
                            active
                              ? "bg-selected border-primary/40 text-foreground hover:bg-selected"
                              : "text-foreground hover:bg-accent/70 border-transparent",
                          )}
                          onClick={() => onSelectSource(group.id, source.id)}
                        >
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="bg-primary absolute top-1.5 bottom-1.5 left-0.5 w-[3px] rounded-full"
                            />
                          ) : null}
                          <div className="flex min-w-0 items-center justify-between gap-1.5">
                            <span className="truncate text-[12.5px] font-medium">{source.label}</span>
                            <EvidenceMark status={source.status} />
                          </div>
                          <span className="text-muted-foreground truncate font-mono text-[11px]">
                            {source.value ?? "地址待确认"}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </nav>
    </aside>
  );
}
