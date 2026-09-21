import { Progress } from "@/components/ui/progress";
import { useEffect, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { ListTodo } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { invokeCommand } from "@/lib/command-error";
import type { TaskKind, TaskSnapshot, TaskState, TaskDiagnosticsStatus } from "@/lib/generated/ipc-types";

const names: Record<TaskKind, string> = {
  agent_trace: "Codex Trace 分析",
  code_stats: "代码统计",
  vector_analysis: "向量分析",
  retrieval_analysis: "检索探索",
  tokenizer_benchmark: "分词器评估",
};
const states: Record<TaskState, string> = {
  queued: "等待计算资源",
  running: "正在运行",
  cancel_requested: "正在取消，等待当前步骤结束",
  cancelled: "已取消",
  succeeded: "已完成",
  failed: "失败",
};
const active = (task: TaskSnapshot) => ["queued", "running", "cancel_requested"].includes(task.state);

export function TaskCenter() {
  const [open, setOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<TaskDiagnosticsStatus | null>(null);
  const [tasks, setTasks] = useState<TaskSnapshot[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    void invokeCommand<TaskDiagnosticsStatus>("task_diagnostics_status")
      .then((value) => {
        if (active) setDiagnostics(value);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [open, retry]);
  useEffect(() => {
    let disposed = false;
    let subscription: number | undefined;
    const onUpdate = new Channel<TaskSnapshot[]>();
    onUpdate.onmessage = (value) => {
      if (!disposed) setTasks(value);
    };
    void invokeCommand<number>("task_subscribe", { onUpdate })
      .then((id) => {
        subscription = id;
        if (disposed) void invokeCommand("task_unsubscribe", { subscription: id }).catch(() => {});
        else setError("");
      })
      .catch((cause: Error) => {
        if (!disposed) setError(cause.message);
      });
    return () => {
      disposed = true;
      if (subscription !== undefined) void invokeCommand("task_unsubscribe", { subscription }).catch(() => {});
    };
  }, [retry]);
  const count = tasks.filter(active).length;
  const ordered = [...tasks].sort((a, b) => Number(active(b)) - Number(active(a)) || b.id - a.id);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="bare"
          type="button"
          className="focus-windows text-muted-foreground hover:bg-muted flex shrink-0 items-center gap-1 px-2 text-xs"
          aria-label={`后台计算任务${count ? `，${count} 项进行中` : ""}`}
          tooltip="后台计算任务"
        >
          <ListTodo className="size-4" />
          {count > 0 && <span>{count}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>后台计算任务</DialogTitle>
          <DialogDescription>
            显示本次启动的代码统计、向量分析和分词器评估。取消会等待当前不可中断的步骤结束。
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {error && (
            <div role="alert" className="text-destructive text-sm">
              {error}
              <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
                重新连接
              </Button>
            </div>
          )}
          {!ordered.length && <p className="text-muted-foreground text-sm">暂无计算任务。</p>}
          {diagnostics &&
            (!diagnostics.available || diagnostics.droppedEvents > 0 || diagnostics.writeFailures > 0) && (
              <p role="status" className="text-destructive text-sm">
                {diagnostics.error?.message ?? "任务诊断记录不完整。"}{" "}
                {diagnostics.droppedEvents > 0 && `有 ${diagnostics.droppedEvents} 条诊断事件未写入。`}
              </p>
            )}
          <ul className="space-y-3">
            {ordered.map((task) => (
              <li key={task.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">{names[task.kind]}</span>
                  <span className="text-muted-foreground text-xs">
                    {new Date(task.createdAtMs).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-sm" role={active(task) ? "status" : undefined}>
                  {states[task.state]}
                </p>
                {task.progress !== null && active(task) && (
                  <Progress
                    className="h-2 w-full"
                    value={task.progress}
                    max={1}
                    aria-label={`${names[task.kind]}进度`}
                  />
                )}
                {task.error && task.state === "failed" && (
                  <p className="text-destructive text-sm">{task.error.message}</p>
                )}
                {active(task) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={task.state === "cancel_requested"}
                    onClick={() => {
                      void invokeCommand<TaskSnapshot>("task_cancel", { id: task.id }).catch((cause: Error) =>
                        setError(cause.message),
                      );
                    }}
                  >
                    取消任务
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
