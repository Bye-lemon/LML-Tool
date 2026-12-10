import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { CircleAlert, CircleCheck, CircleHelp } from "@/components/ui/fluent-icons";
import { HEALTH_LABEL, SOURCE_STATUS, managerLabel, type ResourceHealth } from "@/lib/development-workbench";
import type { WorkbenchTool } from "@/lib/generated/ipc-types";

const HEALTH_TONE: Record<ResourceHealth, string> = {
  issue: "text-warning",
  unknown: "text-muted-foreground",
  missing: "text-muted-foreground",
  ready: "text-muted-foreground/70",
};

/**
 * Availability only. Healthy rows carry an icon without a label so 13 passing
 * tools stay quiet and the one row needing a decision keeps the colour.
 */
export function HealthMark({ health }: { health: ResourceHealth }) {
  if (health === "ready") {
    return (
      <span className="text-muted-foreground/70 inline-flex items-center" title="可运行">
        <CircleCheck className="size-3.5" aria-hidden="true" />
        <span className="sr-only">可运行</span>
      </span>
    );
  }
  if (health === "missing") {
    return <span className="text-muted-foreground text-xs">未安装</span>;
  }
  const Icon = health === "issue" ? CircleAlert : CircleHelp;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs whitespace-nowrap ${HEALTH_TONE[health]}`}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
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
  return (
    <div className="space-y-2">
      {tool.instances.length === 0 && (
        <p className="text-muted-foreground text-sm">未在应用 PATH 或已知安装目录发现此工具；未扫描整块磁盘。</p>
      )}
      {tool.instances.map((instance) => (
        <div key={instance.path} className="bg-muted/20 space-y-1.5 rounded-md border p-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono">{instance.version ?? "版本待确认"}</span>
            <span className="text-muted-foreground">{managerLabel(instance.manager)}</span>
            {instance.active && <span className="text-primary">当前 PATH 命中</span>}
          </div>
          <p className="font-mono text-xs break-all">{instance.path}</p>
          <RawOutputDialog
            title={`${tool.label} 检测证据 · ${instance.path}`}
            label="检测证据"
            output={instance.evidence}
          />
        </div>
      ))}
    </div>
  );
}
