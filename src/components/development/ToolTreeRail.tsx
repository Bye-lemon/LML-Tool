import { useState } from "react";
import { ChevronDown, ChevronRight, Search } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HealthMark } from "@/components/development/WorkbenchStatus";
import {
  WORKBENCH_GROUPS,
  componentChips,
  panelsOf,
  versionFromText,
  type WorkbenchGroupId,
} from "@/components/development/workbench-model";
import { toolHealth, toolVersion } from "@/lib/development-workbench";
import { STATE_COPY } from "@/lib/state-copy";
import { cn } from "@/lib/utils";
import type { WorkbenchTool } from "@/lib/generated/specta-bindings";

function matchesTool(tool: WorkbenchTool, tools: WorkbenchTool[], query: string) {
  if (!query) return true;
  return [
    tool.id,
    tool.label,
    ...tool.instances.flatMap((instance) => [instance.path, instance.version ?? "", instance.manager]),
    ...componentChips(tool, tools).flatMap((chip) => [chip.label, chip.version ?? ""]),
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

/** 工具页左侧可折叠分组树：与「软件源」Tab 同构，整行点击直达右侧工具详情，取消手风琴堆叠。 */
export function ToolTreeRail({
  tools,
  issueToolIds,
  selectedGroup,
  selectedToolId,
  search,
  onlyIssues,
  onSearchChange,
  onToggleIssues,
  onSelectTool,
}: {
  tools: WorkbenchTool[];
  issueToolIds: Set<string>;
  selectedGroup: WorkbenchGroupId;
  selectedToolId: string | undefined;
  search: string;
  onlyIssues: boolean;
  onSearchChange: (value: string) => void;
  onToggleIssues: () => void;
  onSelectTool: (groupId: WorkbenchGroupId, toolId: string) => void;
}) {
  const [expandedOverrides, setExpandedOverrides] = useState<Partial<Record<WorkbenchGroupId, boolean>>>({});
  const trimmed = search.trim().toLocaleLowerCase();

  const groups = WORKBENCH_GROUPS.map((group) => {
    const allInGroup = panelsOf(tools, group);
    const issueCount = allInGroup.filter((tool) => toolHealth(tool, issueToolIds.has(tool.id)) === "issue").length;
    const visible = allInGroup.filter(
      (tool) =>
        (!onlyIssues || toolHealth(tool, issueToolIds.has(tool.id)) === "issue") && matchesTool(tool, tools, trimmed),
    );
    return { group, total: allInGroup.length, issueCount, visible };
  }).filter((entry) => entry.total > 0 && (!trimmed && !onlyIssues ? true : entry.visible.length > 0));

  const totalIssues = WORKBENCH_GROUPS.reduce(
    (sum, group) =>
      sum + panelsOf(tools, group).filter((tool) => toolHealth(tool, issueToolIds.has(tool.id)) === "issue").length,
    0,
  );

  const isExpanded = (id: WorkbenchGroupId) => {
    if (trimmed || onlyIssues) return true;
    if (id in expandedOverrides) return Boolean(expandedOverrides[id]);
    return true;
  };

  const toggleGroup = (id: WorkbenchGroupId) => {
    setExpandedOverrides((prev) => ({ ...prev, [id]: !isExpanded(id) }));
  };

  return (
    <aside
      aria-label="工具分组树"
      className="border-border bg-card/70 flex max-h-[20rem] min-w-0 flex-col overflow-hidden rounded-lg border @min-[44rem]/dev:sticky @min-[44rem]/dev:top-3 @min-[44rem]/dev:max-h-[calc(100dvh-13rem)]"
    >
      <div className="border-border space-y-2 border-b p-2">
        <div className="relative flex items-center">
          <Search className="text-muted-foreground pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
          <Input
            className="h-8 w-full pl-8 text-xs"
            aria-label="搜索工具、版本或路径"
            placeholder="搜索工具、版本或路径"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>
        {totalIssues > 0 ? (
          <div
            role="group"
            aria-label="按可用性筛选"
            className="border-warning/40 bg-warning-surface/30 flex items-center justify-between gap-2 rounded-md border px-2 py-1"
          >
            <span className="flex min-w-0 items-center gap-1.5 text-xs">
              <HealthMark health="issue" />
              <span className="truncate">{totalIssues} 个</span>
            </span>
            <Button
              size="sm"
              variant={onlyIssues ? "secondary" : "outline"}
              aria-pressed={onlyIssues}
              className="h-6 px-2 text-[11px]"
              onClick={onToggleIssues}
            >
              {onlyIssues ? "看全部" : "只看需要处理"}
            </Button>
          </div>
        ) : null}
      </div>

      <nav aria-label="工具分组" className="flex min-h-[4rem] flex-1 flex-col gap-1 overflow-y-auto p-1.5">
        {groups.length === 0 ? (
          <p className="text-muted-foreground px-3 py-5 text-center text-xs">
            {trimmed || onlyIssues ? STATE_COPY["no-results"].title : STATE_COPY.empty.title}
          </p>
        ) : (
          groups.map(({ group, total, issueCount, visible }) => {
            const expanded = isExpanded(group.id);
            const activeGroup = group.id === selectedGroup;
            return (
              <div key={group.id} role="region" aria-label={`${group.label} 工具`} className="min-w-0">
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
                    {!expanded && issueCount > 0 ? (
                      <span
                        aria-hidden="true"
                        className="bg-warning h-1.5 w-1.5 shrink-0 rounded-full"
                        title={`${issueCount} 个需要处理`}
                      />
                    ) : null}
                    <span className="truncate">{group.label}</span>
                  </span>
                  <span className="text-muted-foreground shrink-0 text-[11px] font-normal tabular-nums">{total}</span>
                </Button>

                {expanded ? (
                  <div className="border-border mt-0.5 ml-2.5 flex flex-col gap-0.5 border-l pl-2">
                    {visible.map((tool) => {
                      const active = tool.id === selectedToolId;
                      const isIssue = toolHealth(tool, issueToolIds.has(tool.id)) === "issue";
                      const version = versionFromText(toolVersion(tool));
                      const sub = version ?? (tool.status === "missing" ? "未安装" : "已发现");
                      return (
                        <Button
                          key={tool.id}
                          variant="ghost"
                          size="bare"
                          aria-pressed={active}
                          aria-label={tool.label}
                          className={cn(
                            "relative flex w-full min-w-0 flex-col items-stretch gap-0.5 rounded-md border px-2 py-1.5 pl-2.5 text-left font-normal whitespace-normal transition-colors",
                            active
                              ? "bg-selected border-primary/40 text-foreground hover:bg-selected"
                              : "text-foreground hover:bg-accent/70 border-transparent",
                          )}
                          onClick={() => onSelectTool(group.id, tool.id)}
                        >
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="bg-primary absolute top-1.5 bottom-1.5 left-0.5 w-[3px] rounded-full"
                            />
                          ) : null}
                          <div className="flex min-w-0 items-center justify-between gap-1.5">
                            <span className="flex min-w-0 items-center gap-1.5">
                              {isIssue ? (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="bg-warning h-1.5 w-1.5 shrink-0 rounded-full"
                                    title="需要处理"
                                  />
                                  <span className="sr-only">（需处理）</span>
                                </>
                              ) : null}
                              <span className="truncate text-[12.5px] font-medium">{tool.label}</span>
                            </span>
                            <span className="text-muted-foreground shrink-0 font-mono text-[11px] tabular-nums">
                              {sub}
                            </span>
                          </div>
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
