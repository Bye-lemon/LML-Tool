import { Button } from "@/components/ui/button";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import type { WorkbenchSource } from "@/lib/generated/specta-bindings";

/** 工具详情里“与该工具生态相关的软件源”统一列表，概览与软件源分页共用。 */
export function RelatedSourcesList({
  sources,
  onOpenSource,
  actionLabel = "打开",
}: {
  sources: WorkbenchSource[];
  onOpenSource: (id: string) => void;
  actionLabel?: string;
}) {
  if (!sources.length) {
    return <p className="text-muted-foreground text-sm">没有与该工具生态关联的软件源。</p>;
  }
  return (
    <div className="rounded-md border">
      {sources.map((source) => (
        <WorkbenchListRow
          key={source.id}
          title={source.label}
          description={source.value ?? "地址待确认"}
          meta={<span className="text-muted-foreground text-xs">{source.origin}</span>}
          actions={
            <Button variant="outline" size="sm" onClick={() => onOpenSource(source.id)}>
              {actionLabel}
            </Button>
          }
        />
      ))}
    </div>
  );
}
