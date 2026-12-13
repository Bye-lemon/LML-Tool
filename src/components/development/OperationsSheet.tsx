import { useState } from "react";
import { Download } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { useDevelopmentOperations } from "@/hooks/useDevelopmentWorkbench";
import {
  downloadDevelopmentReport,
  isDevelopmentOperationActive,
  OPERATION_LABELS,
  OPERATION_STATES,
} from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";

export function OperationsSheet({ onClose }: { onClose: () => void }) {
  const query = useDevelopmentOperations();
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState<Set<string>>(() => new Set());
  async function cancel(id: string) {
    setError("");
    setCancelling((current) => new Set(current).add(id));
    try {
      await api.cancelDevelopmentOperation(id);
      await query.refetch();
    } catch (error) {
      setError(String(error));
    } finally {
      setCancelling((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
  }
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-6 sm:max-w-[38rem]">
        <SheetHeader>
          <SheetTitle>操作记录</SheetTitle>
          <SheetDescription className="text-xs">
            保留本次应用会话最近 30 次操作。离开页面不停止后台命令。
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          <Button
            variant="outline"
            size="sm"
            disabled={!query.data?.length}
            onClick={() => downloadDevelopmentReport(`development-operations-${Date.now()}.json`, query.data)}
          >
            <Download className="h-4 w-4" />
            导出记录
          </Button>
          {query.error && (
            <QueryErrorState title="操作记录读取失败" error={query.error} onRetry={() => void query.refetch()} />
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {!query.data?.length && !query.error && (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[120px]" />}
              title={STATE_COPY.empty.title}
              description="导出、安装或更新命令结束后会记录在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          )}
          {query.data?.map((operation) => (
            <details
              key={operation.id}
              className="rounded-md border p-3"
              open={isDevelopmentOperationActive(operation) ? true : undefined}
            >
              <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">
                  {operation.tool} · {OPERATION_LABELS[operation.operation]}
                </span>
                <Badge
                  variant={
                    operation.state === "succeeded"
                      ? "success"
                      : operation.state === "failed"
                        ? "destructive"
                        : "outline"
                  }
                >
                  {OPERATION_STATES[operation.state] ?? operation.state}
                </Badge>
                <span className="text-muted-foreground ml-auto text-xs">
                  {new Date(operation.startedAtMs).toLocaleString()}
                </span>
              </summary>
              <div className="mt-3 space-y-3">
                <pre className="font-mono text-xs break-all whitespace-pre-wrap">{operation.command}</pre>
                <pre
                  className="bg-muted/40 max-h-72 overflow-auto rounded-md p-3 font-mono text-xs break-all whitespace-pre-wrap"
                  aria-label={`${operation.tool} 执行日志`}
                >
                  {operation.logs || "等待命令输出…"}
                </pre>
                {operation.verification && (
                  <pre className="max-h-64 overflow-auto text-sm break-all whitespace-pre-wrap">
                    {operation.verification}
                  </pre>
                )}
                {operation.exitCode !== null && (
                  <p className="text-muted-foreground text-xs">退出码：{operation.exitCode}</p>
                )}
                {cancelling.has(operation.id) && (
                  <p className="text-muted-foreground text-xs" role="status" aria-live="polite">
                    正在请求停止 {operation.tool} 命令…
                  </p>
                )}
                {operation.state === "running" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={cancelling.has(operation.id)}
                    aria-busy={cancelling.has(operation.id)}
                    onClick={() => void cancel(operation.id)}
                  >
                    {cancelling.has(operation.id) ? "正在请求停止…" : "停止本次命令"}
                  </Button>
                )}
                {isDevelopmentOperationActive(operation) && (
                  <p className="text-warning text-xs">停止仅终止本次命令的进程树，不撤销已发生的安装或文件变更。</p>
                )}
              </div>
            </details>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
