import { Progress } from "@/components/ui/progress";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { Activity } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { Badge } from "@/components/ui/badge";
import { STATE_COPY } from "@/lib/state-copy";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  cancelActivity,
  getTaskDiagnosticsStatus,
  getTaskResourceReport,
  listActivities,
  subscribeActivities,
  unsubscribeActivities,
} from "@/lib/task-center-api";
import type {
  ActivitySnapshot,
  ActivitySource,
  ActivityState,
  TaskDiagnosticsStatus,
  TaskResourceReport,
  TaskResourceUsage,
} from "@/lib/generated/ipc-types";

type Filter = "all" | "active" | "finished" | "failed";
type RateSample = {
  cpu: number | null;
  read: number | null;
  write: number | null;
  childCpu: number | null;
  childRead: number | null;
  childWrite: number | null;
};

const sourceLabels: Record<ActivitySource, string> = {
  compute: "计算",
  image_gen: "生图",
  development: "开发环境",
  transfer: "下载",
  plugin: "插件",
  service: "服务",
  environment: "环境",
};
const stateLabels: Record<ActivityState, string> = {
  queued: "等待执行",
  running: "正在运行",
  cancel_requested: "正在取消，等待当前步骤结束",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
};
const terminalStates: ActivityState[] = ["succeeded", "failed", "cancelled", "interrupted"];
const isActive = (activity: ActivitySnapshot) => !terminalStates.includes(activity.state);
const emptyText: Record<Filter, string> = {
  all: "暂无后台活动。计算任务、生图请求、下载、插件安装与端口转发开始后会出现在这里。",
  active: "没有正在进行的活动。",
  finished: "还没有已结束的活动。",
  failed: "没有失败的活动。",
};

const bytes = (value: number | null) => (value == null ? "不可用" : `${(value / 1024 / 1024).toFixed(1)} MiB`);
const cpu = (value: number | null) => (value == null ? "不可用" : `${(value / 1000).toFixed(2)} 秒`);
const rate = (value: number | null) => (value == null ? "不可用" : `${bytes(value)}/s`);

function ActivityRow({
  activity,
  clock,
  usage,
  onCancel,
}: {
  activity: ActivitySnapshot;
  clock: number | null;
  usage?: TaskResourceUsage;
  onCancel: (id: string) => void;
}) {
  const active = isActive(activity);
  const started = activity.startedAtMs;
  const end = activity.finishedAtMs ?? clock ?? started;
  const seconds = started == null || end == null ? null : Math.max(0, (end - started) / 1000);
  return (
    <li className="border-border/70 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 items-center gap-2">
            <Badge variant="secondary" className="shrink-0">
              {sourceLabels[activity.source]}
            </Badge>
            <span className="truncate font-medium">{activity.title}</span>
            {activity.detail && (
              <span className="text-muted-foreground truncate text-xs tabular-nums">{activity.detail}</span>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            {stateLabels[activity.state]}
            {seconds == null
              ? ""
              : activity.finishedAtMs == null
                ? ` · 已执行 ${seconds.toFixed(1)} 秒`
                : ` · 用时 ${seconds.toFixed(1)} 秒 · ${new Date(activity.finishedAtMs).toLocaleTimeString()}`}
          </p>
        </div>
        {activity.action && (
          <Button size="sm" variant="outline" onClick={() => onCancel(activity.id)}>
            {activity.action}
          </Button>
        )}
      </div>
      {active && activity.progress != null && (
        <Progress
          className="mt-2 h-1.5 w-full"
          value={activity.progress}
          max={1}
          aria-label={`${activity.title}进度`}
        />
      )}
      {usage && (
        <p className="text-muted-foreground mt-1 text-xs" title="仅统计调度线程，不含并行计算线程和子进程。">
          调度线程 CPU：{cpu(usage.cpuMs)}
          {usage.ecoQosUsed ? " · 已使用后台节能调度" : ""}
        </p>
      )}
      {activity.error && <p className="text-destructive mt-1 text-sm">{activity.error.message}</p>}
    </li>
  );
}

export function TaskCenter() {
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [filter, setFilter] = useState<Filter>("all");
  const [sampledAt, setSampledAt] = useState<number | null>(null);
  const [rates, setRates] = useState<RateSample | null>(null);
  const [activities, setActivities] = useState<ActivitySnapshot[]>([]);
  const [resources, setResources] = useState<TaskResourceReport | null>(null);
  const [resourceError, setResourceError] = useState("");
  const [diagnostics, setDiagnostics] = useState<TaskDiagnosticsStatus | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  // A push and a poll can be in flight at once; only the newest answer may win,
  // otherwise a stale poll could briefly resurrect an already-cancelled row.
  const version = useRef(0);
  // Providers without a push hook (development workbench, some transfers) only
  // change between samples, so refresh the whole list while the panel is open.
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    const refresh = async () => {
      const issued = ++version.current;
      try {
        const value = await listActivities();
        if (!disposed && version.current === issued) setActivities(value);
      } catch {
        // The subscription reports the connection error; keep the last list.
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [open]);
  useEffect(() => {
    const changed = () => {
      setVisible(document.visibilityState !== "hidden");
      setRates(null);
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  useEffect(() => {
    if (!open || !visible) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let previous: {
      time: number;
      process: TaskResourceReport["process"];
      children: TaskResourceReport["children"];
    } | null = null;
    const sample = async () => {
      try {
        const value = await getTaskResourceReport();
        if (!disposed) {
          const now = performance.now();
          if (value && previous && now > previous.time) {
            const elapsed = (now - previous.time) / 1000;
            const delta = (current: number | null, before: number | null) =>
              current != null && before != null && current >= before ? (current - before) / elapsed : null;
            const cpuMs = delta(value.process.cpuMs, previous.process.cpuMs);
            const childCpuMs = delta(value.children.cpuMs, previous.children.cpuMs);
            setRates({
              cpu: cpuMs == null ? null : cpuMs / 10,
              read: delta(value.process.readBytes, previous.process.readBytes),
              write: delta(value.process.writeBytes, previous.process.writeBytes),
              childCpu: childCpuMs == null ? null : childCpuMs / 10,
              childRead: delta(value.children.readBytes, previous.children.readBytes),
              childWrite: delta(value.children.writeBytes, previous.children.writeBytes),
            });
          }
          previous = value ? { time: now, process: value.process, children: value.children } : null;
          setSampledAt(Date.now());
          setResources(value ?? null);
          setResourceError("");
        }
      } catch (cause) {
        if (!disposed) {
          previous = null;
          setRates(null);
          setResourceError(cause instanceof Error ? cause.message : String(cause));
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
  useEffect(() => {
    if (!open) return;
    let active = true;
    void getTaskDiagnosticsStatus()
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
    void subscribeActivities((value) => {
      if (disposed) return;
      version.current += 1;
      setActivities(value);
    })
      .then((id) => {
        subscription = id;
        if (disposed) void unsubscribeActivities(id).catch(() => {});
        else setError("");
      })
      .catch((cause: Error) => {
        if (!disposed) setError(cause.message);
      });
    return () => {
      disposed = true;
      if (subscription !== undefined) void unsubscribeActivities(subscription).catch(() => {});
    };
  }, [retry]);
  // 端口转发是长驻服务，状态变化不走活动推送；跟着它自己的事件刷新一次。
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("port-forward-changed", () => {
      void listActivities()
        .then((value) => {
          if (disposed) return;
          version.current += 1;
          setActivities(value);
        })
        .catch(() => {});
    })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const activeActivities = activities.filter(isActive);
  const finishedActivities = activities.filter((activity) => !isActive(activity));
  const failedActivities = finishedActivities.filter((activity) => activity.state === "failed");
  // 长驻服务一直在跑，让徽标永远挂个数字反而盖掉了「有活正在干」这个信号；
  // 它们照样列在面板里，只是不计入标题栏的计数。面板内的合计仍按全部活动统计，
  // 否则会和「进行中」分区标题的项数对不上。
  const count = activeActivities.filter((activity) => activity.source !== "service").length;
  const sections =
    filter === "all"
      ? [
          { key: "active", title: "进行中", items: activeActivities },
          { key: "finished", title: "已结束", items: finishedActivities },
        ]
      : [
          {
            key: filter,
            title: filter === "active" ? "进行中" : filter === "failed" ? "失败" : "已结束",
            items: filter === "active" ? activeActivities : filter === "failed" ? failedActivities : finishedActivities,
          },
        ];
  const cancel = (id: string) => {
    void cancelActivity(id).catch((cause: Error) => setError(cause.message));
  };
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
          {count > 0 && <span className="tabular-nums">{count}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>任务资源管理器</DialogTitle>
          <DialogDescription>取消只是请求，实际停在下一次检查点；长驻服务停止后整行消失，不留历史。</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {resourceError && (
            <p role="status" className="text-destructive text-sm">
              资源用量读取失败：{resourceError}
            </p>
          )}
          {resources && (
            <section aria-label="应用资源用量" className="mb-4 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">应用资源用量</h3>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {sampledAt && `采样于 ${new Date(sampledAt).toLocaleTimeString()}`}
                  {resourceError ? " · 数据已过期" : !visible ? " · 已暂停" : " · 每 2 秒更新"}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground text-xs">CPU 使用率</dt>
                  <dd className="tabular-nums">
                    {rates?.cpu != null ? `${rates.cpu.toFixed(1)}%` : rates ? "不可用" : "等待采样"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">驻留内存</dt>
                  <dd className="tabular-nums">{bytes(resources.process.workingSetBytes)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">I/O 读 / 写速率</dt>
                  <dd className="tabular-nums">{rates ? `${rate(rates.read)} / ${rate(rates.write)}` : "等待采样"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">累计 CPU</dt>
                  <dd className="tabular-nums">{cpu(resources.process.cpuMs)}</dd>
                </div>
              </dl>
              <dl className="border-border/70 mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-2 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground text-xs">子进程</dt>
                  <dd className="tabular-nums">{resources.children.count} 个</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">子进程 CPU</dt>
                  <dd className="tabular-nums">
                    {rates?.childCpu != null ? `${rates.childCpu.toFixed(1)}%` : rates ? "不可用" : "等待采样"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">子进程内存</dt>
                  <dd className="tabular-nums">{bytes(resources.children.privateBytes)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">子进程 I/O 速率</dt>
                  <dd className="tabular-nums">
                    {rates ? `${rate(rates.childRead)} / ${rate(rates.childWrite)}` : "等待采样"}
                  </dd>
                </div>
              </dl>
              <p className="text-muted-foreground mt-2 text-xs">
                宿主进程与它派生的子进程分开统计，不含 WebView
                进程。子进程内存取各自私有提交之和，工作集相加会重复计算共享页。CPU 100% 表示占用一个逻辑核心，可超过
                100%。
              </p>
            </section>
          )}
          {error && (
            <div role="alert" className="text-destructive mb-3 flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">{error}</span>
              <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
                重新连接
              </Button>
            </div>
          )}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm tabular-nums">
              进行中 {activeActivities.length} · 已结束 {finishedActivities.length} · 失败 {failedActivities.length}
            </p>
            <ToggleGroup
              type="single"
              value={filter}
              onValueChange={(value) => value && setFilter(value as Filter)}
              aria-label="任务状态筛选"
              size="sm"
            >
              <ToggleGroupItem value="all">全部</ToggleGroupItem>
              <ToggleGroupItem value="active">进行中</ToggleGroupItem>
              <ToggleGroupItem value="finished">已结束</ToggleGroupItem>
              <ToggleGroupItem value="failed">失败</ToggleGroupItem>
            </ToggleGroup>
          </div>
          {diagnostics &&
            (!diagnostics.available || diagnostics.droppedEvents > 0 || diagnostics.writeFailures > 0) && (
              <p role="status" className="text-destructive mb-3 text-sm">
                {diagnostics.error?.message ?? "任务诊断记录不完整。"}{" "}
                {diagnostics.droppedEvents > 0 && `有 ${diagnostics.droppedEvents} 条诊断事件未写入。`}
              </p>
            )}
          {sections.every((section) => !section.items.length) && (
            <>
              {filter === "all" ? (
                <EmptyState
                  className="py-6"
                  illustration={<DrawerArt className="w-[112px]" />}
                  title={STATE_COPY.empty.title}
                  description={emptyText.all}
                  quote={STATE_COPY.empty.quote}
                  quoteBy={STATE_COPY.empty.quoteBy}
                />
              ) : (
                <p className="text-muted-foreground text-sm">{emptyText[filter]}</p>
              )}
            </>
          )}
          {sections
            .filter((section) => section.items.length > 0)
            .map((section) => (
              <section key={section.key} className="mb-4 last:mb-0" aria-label={section.title}>
                <h3 className="text-muted-foreground mb-2 text-xs font-medium tabular-nums">
                  {section.title} · {section.items.length}
                </h3>
                <ul className="space-y-2">
                  {section.items.map((activity) => (
                    <ActivityRow
                      key={activity.id}
                      activity={activity}
                      clock={sampledAt}
                      usage={resources?.tasks.find((task) => activity.id === `compute:${task.id}`)}
                      onCancel={cancel}
                    />
                  ))}
                </ul>
              </section>
            ))}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
