import { Progress } from "@/components/ui/progress";
import { useEffect, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Activity } from "lucide-react";
import { NativeSelect } from "@/components/ui/native-select";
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
import type {
  TaskKind,
  TaskSnapshot,
  TaskState,
  TaskDiagnosticsStatus,
  TaskResourceReport,
} from "@/lib/generated/ipc-types";

const names: Record<TaskKind, string> = {
  agent_trace: "Agent Trace 分析",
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

const bytes = (value: number | null) => (value == null ? "不可用" : `${(value / 1024 / 1024).toFixed(1)} MiB`);
const cpu = (value: number | null) => (value == null ? "不可用" : `${(value / 1000).toFixed(2)} 秒`);
const rate = (value: number | null) => (value == null ? "不可用" : `${bytes(value)}/s`);

export function TaskCenter() {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [filter, setFilter] = useState("all");
  const [sampledAt, setSampledAt] = useState<number | null>(null);
  const [rates, setRates] = useState<{ cpu: number | null; read: number | null; write: number | null } | null>(null);
  useEffect(() => {
    const changed = () => {
      setVisible(document.visibilityState !== "hidden");
      setRates(null);
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  const [resources, setResources] = useState<TaskResourceReport | null>(null);
  const [resourceError, setResourceError] = useState("");
  useEffect(() => {
    if (!open || !visible) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let previous: { time: number; process: TaskResourceReport["process"] } | null = null;
    const sample = async () => {
      try {
        const value = await invokeCommand<TaskResourceReport>("task_resource_report");
        if (!disposed) {
          const now = performance.now();
          if (value && previous && now > previous.time) {
            const elapsed = (now - previous.time) / 1000;
            const delta = (current: number | null, before: number | null) =>
              current != null && before != null && current >= before ? (current - before) / elapsed : null;
            const cpuMs = delta(value.process.cpuMs, previous.process.cpuMs);
            setRates({
              cpu: cpuMs == null ? null : cpuMs / 10,
              read: delta(value.process.readBytes, previous.process.readBytes),
              write: delta(value.process.writeBytes, previous.process.writeBytes),
            });
          }
          previous = value ? { time: now, process: value.process } : null;
          setSampledAt(Date.now());
          setResources(value ?? null);
          setResourceError("");
        }
      } catch (error) {
        if (!disposed) {
          previous = null;
          setRates(null);
          setResourceError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (!disposed) timer = setTimeout(() => void sample(), 2000);
      }
    };
    void sample();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [open, visible]);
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
  const filtered = ordered.filter(
    (task) =>
      filter === "all" ||
      (filter === "active" ? active(task) : filter === "failed" ? task.state === "failed" : !active(task)),
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setRates(null);
          setSampledAt(Date.now());
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="bare"
          type="button"
          className="focus-windows text-muted-foreground hover:bg-muted flex shrink-0 items-center gap-1 px-2 text-xs"
          aria-label={`任务资源管理器${count ? `，${count} 项进行中` : ""}`}
          tooltip="任务资源管理器"
        >
          <Activity className="size-4" />
          <span>任务资源</span>
          {count > 0 && <span>{count}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>任务资源管理器</DialogTitle>
          <DialogDescription>仅显示本应用托管的计算任务。取消会等待当前不可中断的步骤结束。</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {resourceError && (
            <p role="status" className="text-destructive text-sm">
              资源用量读取失败：{resourceError}
            </p>
          )}
          {resources && (
            <section aria-label="应用资源用量" className="mb-3 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">应用资源用量</h3>
                <span className="text-muted-foreground text-xs">
                  {sampledAt && `采样于 ${new Date(sampledAt).toLocaleTimeString()}`}
                  {resourceError ? " · 数据已过期" : !visible ? " · 已暂停" : " · 每 2 秒更新"}
                </span>
              </div>
              <p className="text-muted-foreground mt-2 text-xs">
                Rust 应用进程，不含 WebView 和推理子进程。CPU 100% 表示占用一个逻辑核心，可超过 100%。
              </p>
              <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <dt>CPU 使用率</dt>
                  <dd>{rates?.cpu != null ? `${rates.cpu.toFixed(1)}%` : rates ? "不可用" : "等待采样"}</dd>
                </div>
                <div>
                  <dt>I/O 读 / 写速率</dt>
                  <dd>{rates ? `${rate(rates.read)} / ${rate(rates.write)}` : "等待采样"}</dd>
                </div>
                <div>
                  <dt>驻留内存</dt>
                  <dd>{bytes(resources.process.workingSetBytes)}</dd>
                </div>
                <div>
                  <dt>私有提交内存</dt>
                  <dd>{bytes(resources.process.privateBytes)}</dd>
                </div>
                <div>
                  <dt>累计 CPU</dt>
                  <dd>{cpu(resources.process.cpuMs)}</dd>
                </div>
                <div>
                  <dt>累计 I/O 读 / 写</dt>
                  <dd>
                    {bytes(resources.process.readBytes)} / {bytes(resources.process.writeBytes)}
                  </dd>
                </div>
              </dl>
            </section>
          )}
          {error && (
            <div role="alert" className="text-destructive text-sm">
              {error}
              <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
                重新连接
              </Button>
            </div>
          )}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              进行中 {count} · 已结束 {tasks.length - count} · 共 {tasks.length} 项
            </p>
            <NativeSelect aria-label="任务状态筛选" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">全部任务</option>
              <option value="active">进行中</option>
              <option value="finished">已结束</option>
              <option value="failed">失败</option>
            </NativeSelect>
          </div>
          {!filtered.length && (
            <p className="text-muted-foreground text-sm">
              {tasks.length ? "没有符合筛选条件的任务。" : "暂无计算任务。"}
            </p>
          )}
          {diagnostics &&
            (!diagnostics.available || diagnostics.droppedEvents > 0 || diagnostics.writeFailures > 0) && (
              <p role="status" className="text-destructive text-sm">
                {diagnostics.error?.message ?? "任务诊断记录不完整。"}{" "}
                {diagnostics.droppedEvents > 0 && `有 ${diagnostics.droppedEvents} 条诊断事件未写入。`}
              </p>
            )}
          <ul className="space-y-3">
            {filtered.map((task) => (
              <li key={task.id} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium">
                    {names[task.kind]} <span className="text-muted-foreground text-xs">#{task.id}</span>
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {new Date(task.createdAtMs).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-sm" role={active(task) ? "status" : undefined}>
                  {states[task.state]}
                </p>
                <p className="text-muted-foreground text-xs">
                  {task.startedAtMs != null
                    ? `执行时长 ${Math.max(0, ((task.finishedAtMs ?? sampledAt ?? task.startedAtMs) - task.startedAtMs) / 1000).toFixed(1)} 秒`
                    : "尚未开始执行"}
                </p>
                {task.progress !== null && active(task) && (
                  <Progress
                    className="h-2 w-full"
                    value={task.progress}
                    max={1}
                    aria-label={`${names[task.kind]}进度`}
                  />
                )}
                {resources?.tasks
                  .filter((usage) => usage.id === task.id)
                  .map((usage) => (
                    <p
                      key={usage.id}
                      className="text-muted-foreground text-xs"
                      title="仅统计调度线程，不含并行计算线程和子进程。"
                    >
                      调度线程 CPU：{cpu(usage.cpuMs)}
                      {usage.ecoQosUsed ? " · 已使用后台节能调度" : ""}
                    </p>
                  ))}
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
