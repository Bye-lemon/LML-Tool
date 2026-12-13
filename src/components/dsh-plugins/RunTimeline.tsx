import { useEffect, useRef, useState } from "react";
import { CheckCircle2, RotateCcw, TriangleAlert, XCircle } from "@/components/ui/fluent-icons";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { PluginRun, PluginRunEvent } from "@/types/dsh-plugins";

export const PHASE_LABEL: Record<string, string> = {
  idle: "就绪",
  checking: "检查更新",
  plan: "预演",
  snapshot: "回滚快照",
  stop: "停止进程",
  manifest: "写入 package.json",
  install: "安装依赖",
  verify: "校验结果",
  rollback: "回退失败项",
  restart: "拉起进程",
  done: "完成",
  error: "出错",
};

interface RunTimelineProps {
  running: boolean;
  phase: string;
  events: PluginRunEvent[];
  result: PluginRun | null;
  onRollback: () => void;
  canRollback: boolean;
  onCancel?: () => void;
  cancelling?: boolean;
}

export function RunTimeline({
  running,
  phase,
  events,
  result,
  onRollback,
  canRollback,
  onCancel,
  cancelling = false,
}: RunTimelineProps) {
  const progress = events.reduce((max, event) => Math.max(max, event.progress), 0);
  const logRef = useRef<HTMLDivElement>(null);
  // 用户往上翻看历史时不再跟随，回到底部后恢复。
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    const node = logRef.current;
    if (!node || !follow) return;
    node.scrollTop = node.scrollHeight;
  }, [events, follow]);

  function onLogScroll() {
    const node = logRef.current;
    if (!node) return;
    const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
    setFollow(atBottom);
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5">
          {running ? (
            <Spinner size="xs" decorative />
          ) : result ? (
            result.ok ? (
              <CheckCircle2 className="text-success size-3.5" aria-hidden="true" />
            ) : result.cancelled ? (
              <TriangleAlert className="text-warning size-3.5" aria-hidden="true" />
            ) : (
              <XCircle className="text-destructive size-3.5" aria-hidden="true" />
            )
          ) : (
            <TriangleAlert className="text-muted-foreground size-3.5" aria-hidden="true" />
          )}
          <span className="font-medium" aria-live="polite">
            {PHASE_LABEL[phase] ?? phase}
            {result ? " · " + result.message : ""}
          </span>
        </span>
        {running && onCancel ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={cancelling}
            className="gap-1.5"
          >
            {cancelling ? "正在取消，等待当前步骤结束" : "取消安装"}
          </Button>
        ) : result?.snapshot && canRollback ? (
          <Button type="button" variant="outline" size="sm" onClick={onRollback} className="gap-1.5">
            <RotateCcw className="size-3.5" aria-hidden="true" />
            回滚到这次快照
          </Button>
        ) : null}
      </div>
      <Progress value={Math.round(progress * 100)} aria-label="安装进度" />
      {events.length > 0 ? (
        <div
          ref={logRef}
          onScroll={onLogScroll}
          className="border-border max-h-48 overflow-auto rounded-md border bg-[var(--surface-inset)] p-2"
        >
          <ol className="space-y-0.5 font-mono text-[11px] leading-relaxed">
            {events.slice(-200).map((event, index) => (
              <li
                key={String(index) + event.message}
                className={cn(
                  "break-all",
                  event.kind === "phase" ? "text-foreground font-semibold" : "text-muted-foreground",
                )}
              >
                {event.message}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
