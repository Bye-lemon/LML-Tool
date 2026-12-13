import { RefreshCw } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useOperationLogsQuery } from "@/hooks/useSystemQueries";
import { STATE_COPY } from "@/lib/state-copy";

function statusVariant(status?: string | null) {
  if (status === "ok") return "success" as const;
  if (status === "error") return "destructive" as const;
  return "secondary" as const;
}

function statusLabel(status?: string | null) {
  if (status === "ok") return "成功";
  if (status === "error") return "失败";
  return "状态未知";
}

export default function ActivityLogSettings() {
  const { data, isLoading, isError, error, refetch, isFetching } = useOperationLogsQuery(150);

  if (isLoading) return <SettingsFormSkeleton />;
  if (isError) {
    return <QueryErrorState title="操作日志加载失败" error={error} onRetry={() => refetch()} />;
  }

  const logs = data ?? [];

  return (
    <div>
      <ToolPageHead
        headingLevel={2}
        title="操作日志"
        note={<span className="font-mono">~/.lml-tool/logs/operations.log</span>}
        actions={
          <Button type="button" variant="outline" size="sm" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={`mr-1.5 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            刷新
          </Button>
        }
      />

      <SettingsSection title="最近操作" note={`共 ${logs.length} 条 · 最多显示 150 条`}>
        {logs.length === 0 ? (
          <EmptyState
            className="py-6"
            illustration={<DrawerArt className="w-[160px]" />}
            title={STATE_COPY.empty.title}
            description="应用内的写操作和设置变更会记录在这里。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
          />
        ) : (
          <ul className="min-w-0 divide-y rounded-lg border">
            {logs.map((entry, i) => (
              <li
                key={`${entry.ts}-${entry.kind}-${i}`}
                className="flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start"
              >
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <p className="text-sm font-medium">{entry.summary}</p>
                  <p className="text-muted-foreground font-mono text-xs">{entry.kind}</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                  {entry.status && <Badge variant={statusVariant(entry.status)}>{statusLabel(entry.status)}</Badge>}
                  <time
                    dateTime={new Date(entry.ts * 1000).toISOString()}
                    className="text-muted-foreground text-xs tabular-nums"
                  >
                    {new Date(entry.ts * 1000).toLocaleString()}
                  </time>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
    </div>
  );
}
