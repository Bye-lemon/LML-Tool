import { useState } from "react";
import { Copy, Images, RefreshCw, RotateCcw, Trash2, X } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { ImageGenTaskDetails } from "./ImageGenTaskDetails";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { imageTaskLabels, type QueuedImageTask } from "@/lib/image-gen-queue";
export function ImageGenHistory({
  tasks,
  error,
  busy,
  onRefresh,
  onCancel,
  onReuse,
  onRetry,
  onEditInput,
  onResults,
  onDelete,
  selectedTaskId,
}: {
  tasks: QueuedImageTask[];
  error: string | null;
  busy: boolean;
  onRefresh: () => void;
  onCancel: (task: QueuedImageTask) => void;
  onReuse: (task: QueuedImageTask) => void;
  onRetry: (task: QueuedImageTask) => void;
  onEditInput?: (path: string) => Promise<boolean>;
  onResults: (task: QueuedImageTask) => void;
  onDelete: (task: QueuedImageTask) => void;
  selectedTaskId?: string | null;
}) {
  const [confirmRetry, setConfirmRetry] = useState<string | null>(null);
  const [limit, setLimit] = useState(20);
  const runningCount = tasks.filter((task) => task.state === "running").length;
  const queuedCount = tasks.filter((task) => task.state === "queued").length;
  return (
    <section
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden rounded-md border p-3"
      aria-label="生图队列与历史"
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">队列与历史</h2>
        <span className="text-muted-foreground mr-auto text-xs tabular-nums">{tasks.length}</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={onRefresh}
          aria-label="刷新历史"
          tooltip="刷新历史"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>
      {(runningCount > 0 || queuedCount > 0) && (
        <p role="status" className="text-muted-foreground shrink-0 text-xs tabular-nums">
          执行中 {runningCount} · 等待中 {queuedCount}
        </p>
      )}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!tasks.length && (
          <EmptyState
            className="py-6"
            illustration={<DrawerArt className="w-[120px]" />}
            title={STATE_COPY.empty.title}
            description="提交过的生图任务会留在这里。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
          />
        )}
        <div className="space-y-2">
          {tasks.slice(0, limit).map((task) => (
            <article
              className={cn(
                "space-y-2 rounded-xl border p-3 text-sm",
                selectedTaskId === task.id && "border-primary bg-accent/40",
              )}
              key={task.id}
              aria-label={`${new Date(task.created_at).toLocaleString("zh-CN")} 的生图任务`}
            >
              <div className="flex items-center justify-between gap-2">
                <time
                  className="text-muted-foreground text-xs tabular-nums"
                  dateTime={new Date(task.created_at).toISOString()}
                >
                  {new Date(task.created_at).toLocaleString("zh-CN", {
                    month: "2-digit",
                    day: "2-digit",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
                <span
                  role="status"
                  className={cn(
                    "bg-muted rounded-md px-2 py-0.5 text-xs",
                    (task.state === "failed" || task.state === "interrupted") && "text-destructive",
                  )}
                >
                  {imageTaskLabels[task.state]}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                {task.results.length > 0 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 min-w-0 justify-start px-1"
                    disabled={busy}
                    onClick={() => onResults(task)}
                    aria-label="查看结果"
                  >
                    <Images className="mr-2 h-4 w-4" />
                    {task.results.length} 张图片
                  </Button>
                ) : (
                  <span className="text-muted-foreground text-xs">
                    {task.request.mode === "generate" ? "生成" : "修改"}
                  </span>
                )}
                <div className="flex shrink-0 items-center gap-0.5">
                  <ImageGenTaskDetails task={task} busy={busy} onEditInput={onEditInput} />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={busy}
                    onClick={() => onReuse(task)}
                    aria-label="复用参数"
                    tooltip="复用参数"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  {task.state === "queued" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={busy}
                      onClick={() => onCancel(task)}
                      aria-label="取消排队"
                      tooltip="取消排队"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                  {(task.state === "failed" || task.state === "interrupted") && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled={busy}
                      onClick={() => setConfirmRetry(task.id)}
                      aria-label="重试"
                      tooltip="重试"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  )}
                  {task.state !== "queued" && task.state !== "running" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground hover:text-destructive h-8 w-8"
                      disabled={busy}
                      onClick={() => onDelete(task)}
                      aria-label="删除历史"
                      tooltip="删除历史"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>
              {task.error && (
                <p role="alert" className="text-destructive max-h-24 overflow-y-auto text-xs break-words">
                  {task.error}
                </p>
              )}
              {confirmRetry === task.id && (
                <div className="space-y-2">
                  <p>重试会重新向服务提交，可能重复生成或计费。请先核实上一请求。</p>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setConfirmRetry(null);
                      onRetry(task);
                    }}
                  >
                    确认重新提交
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmRetry(null)}>
                    返回
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
        {tasks.length > limit && (
          <Button variant="outline" size="sm" onClick={() => setLimit((v) => v + 20)}>
            显示更多
          </Button>
        )}
      </div>
    </section>
  );
}
