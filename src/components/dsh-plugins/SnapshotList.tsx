import { RotateCcw } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import type { RollbackCheckpoint } from "@/types/dsh-plugins";

interface SnapshotListProps {
  snapshots: RollbackCheckpoint[];
  disabled?: boolean;
  onRollback: (snapshot: RollbackCheckpoint) => void;
  /** 列表整体滚动时的容器高度（模态框里用）。 */
  className?: string;
}

function formatTime(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

/** 安装前自动留下的回滚点，每条都能一键恢复。 */
export function SnapshotList({ snapshots, disabled, onRollback, className }: SnapshotListProps) {
  if (snapshots.length === 0) {
    return (
      <EmptyState
        className="py-6"
        illustration={<DrawerArt className="w-[160px]" />}
        title={STATE_COPY.empty.title}
        description="安装插件前会自动留下回滚点。"
        quote={STATE_COPY.empty.quote}
        quoteBy={STATE_COPY.empty.quoteBy}
      />
    );
  }
  return (
    <ul className={className ?? "space-y-1"}>
      {snapshots.map((snapshot) => (
        <li
          key={snapshot.id}
          className="border-border/60 flex items-center justify-between gap-3 border-b py-2 last:border-b-0"
        >
          <div className="min-w-0">
            <p className="font-mono text-xs break-all">{snapshot.id}</p>
            <p className="text-muted-foreground text-xs">
              {snapshot.reason}
              {snapshot.at ? " · " + formatTime(snapshot.at) : ""}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onRollback(snapshot)}
            className="shrink-0 gap-1.5"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            回滚
          </Button>
        </li>
      ))}
    </ul>
  );
}
