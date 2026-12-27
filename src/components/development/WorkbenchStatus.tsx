import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { badgeVariants } from "@/components/ui/badge";
import { CircleAlert, CircleCheck, CircleHelp } from "@/components/ui/fluent-icons";
import { HEALTH_LABEL, SOURCE_STATUS, managerLabel, type ResourceHealth } from "@/lib/development-workbench";
import { cn } from "@/lib/utils";
import type { WorkbenchTool } from "@/lib/generated/specta-bindings";

/**
 * Availability only. Every state keeps an icon and words so the column never
 * depends on colour; the shared Badge supplies the Fluent surface.
 */
export function HealthMark({ health }: { health: ResourceHealth }) {
  if (health === "ready") {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
        <CircleCheck className="size-3.5 shrink-0" aria-hidden="true" />
        可运行
      </span>
    );
  }
  const Icon = health === "issue" ? CircleAlert : health === "unknown" ? CircleHelp : null;
  // 状态标记会出现在筛选按钮里，用 span + 共享变体，避免把 div 放进 button。
  return (
    <span
      className={cn(
        badgeVariants({ variant: health === "issue" ? "warning" : health === "unknown" ? "outline" : "secondary" }),
        "gap-1.5",
      )}
    >
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
      {HEALTH_LABEL[health]}
    </span>
  );
}

/** Evidence strength for a source address; never reads as a fault. */
export function EvidenceMark({ status }: { status: string }) {
  return (
    <span className={`text-xs whitespace-nowrap ${status === "unknown" ? "text-warning" : "text-muted-foreground"}`}>
      {SOURCE_STATUS[status] ?? status}
    </span>
  );
}

export function ToolInstances({ tool }: { tool: WorkbenchTool }) {
  if (tool.instances.length === 0) {
    return <p className="text-muted-foreground text-sm">未在应用 PATH 或已知安装目录发现此工具；未扫描整块磁盘。</p>;
  }
  return (
    <div className="rounded-md border">
      {tool.instances.map((instance) => (
        <WorkbenchListRow
          key={instance.path}
          title={<span className="font-mono text-sm">{instance.version ?? "版本待确认"}</span>}
          description={instance.path}
          meta={
            <span className="text-muted-foreground text-xs">
              {managerLabel(instance.manager)}
              {instance.active ? " · 当前 PATH 命中" : ""}
            </span>
          }
          actions={
            <RawOutputDialog
              title={`${tool.label} 检测证据 · ${instance.path}`}
              label="检测证据"
              output={instance.evidence}
            />
          }
        />
      ))}
    </div>
  );
}
