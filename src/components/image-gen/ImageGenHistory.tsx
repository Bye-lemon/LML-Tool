import { useState } from "react";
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
  onResults,
}: {
  tasks: QueuedImageTask[];
  error: string | null;
  busy: boolean;
  onRefresh: () => void;
  onCancel: (task: QueuedImageTask) => void;
  onReuse: (task: QueuedImageTask) => void;
  onRetry: (task: QueuedImageTask) => void;
  onResults: (task: QueuedImageTask) => void;
}) {
  const [confirmRetry, setConfirmRetry] = useState<string | null>(null);
  const [limit, setLimit] = useState(20);
  return (
    <section className="space-y-3 rounded-md border p-3" aria-label="生图队列与历史">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">队列与历史</h2>
        <Button variant="outline" size="sm" onClick={onRefresh}>
          刷新
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        并发 1 · 最多 20 个未完成任务。排队任务可取消；已提交请求无法保证服务端停止。重启后不会自动重发。
      </p>
      <p className="text-muted-foreground text-xs">
        提示词、输入图片、蒙版和结果保存在本机历史目录（最多 1000 条、2 GB）；执行时使用所选服务的当前配置。
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!tasks.length && <p className="text-muted-foreground text-sm">暂无任务</p>}
      <div className="max-h-80 space-y-2 overflow-auto">
        {tasks.slice(0, limit).map((task) => (
          <article className="space-y-2 rounded border p-3 text-sm" key={task.id}>
            <p role="status">
              {imageTaskLabels[task.state]} · {task.request.request.service_id} ·{" "}
              {new Date(task.created_at).toLocaleString("zh-CN")} ·{" "}
              {Math.max(
                0,
                Math.floor(((task.finished_at ?? Date.now()) - (task.started_at ?? task.created_at)) / 1000),
              )}{" "}
              秒
            </p>
            <p className="line-clamp-2 break-words">{task.request.request.prompt}</p>
            {task.error && (
              <p role="alert" className="text-destructive break-words">
                {task.error}
              </p>
            )}
            <details>
              <summary className="cursor-pointer">参数与结果路径</summary>
              <p className="mt-1 break-words">
                {task.request.mode === "generate" ? "生成" : "修改"} · {task.request.request.quality} ·{" "}
                {task.request.request.aspect_ratio} · {task.request.request.count} 张 ·{" "}
                {task.request.request.background ?? "auto"} · {task.request.request.output_format ?? "png"}
              </p>
              {task.results.map((result) => (
                <p key={result.path} className="break-all">
                  {result.path}
                </p>
              ))}
            </details>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => onReuse(task)}>
                复用参数
              </Button>
              {task.state === "queued" && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => onCancel(task)}>
                  取消排队
                </Button>
              )}
              {task.state === "succeeded" && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => onResults(task)}>
                  查看结果
                </Button>
              )}
              {(task.state === "failed" || task.state === "interrupted") && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirmRetry(task.id)}>
                  重试
                </Button>
              )}
            </div>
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
    </section>
  );
}
