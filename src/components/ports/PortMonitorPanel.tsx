/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded history region is focusable for keyboard scrolling. */
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useEffect, useMemo, useState } from "react";
import { useSelector } from "@tanstack/react-store";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { createPortMonitor } from "@/lib/port-monitor";
import { capturePortMonitorSnapshot, type PortObservation } from "@/lib/port-monitor-api";

function owners(rows: PortObservation[]) {
  return (
    rows
      .map(
        (row) =>
          `${row.process_name || "身份未知"} (PID ${row.pid}${row.owner_id ? `，实例 ${row.owner_id}` : "，创建时间未知"})`,
      )
      .join("；") || "无"
  );
}

export function PortMonitorPanel() {
  const monitor = useMemo(() => createPortMonitor(capturePortMonitorSnapshot), []);
  const state = useSelector(monitor.store, (state) => state);
  const [interval, setIntervalValue] = useState("5000");
  useEffect(() => () => monitor.pause(), [monitor]);
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="port-monitor-interval">采样间隔</Label>
              <NativeSelect
                id="port-monitor-interval"
                value={interval}
                disabled={state.running}
                onChange={(event) => setIntervalValue(event.target.value)}
                className="bg-background block h-9 rounded-md border px-2 text-sm"
              >
                <NativeSelectOption value="5000">5 秒</NativeSelectOption>
                <NativeSelectOption value="15000">15 秒</NativeSelectOption>
                <NativeSelectOption value="30000">30 秒</NativeSelectOption>
              </NativeSelect>
            </div>
            <Button onClick={() => (state.running ? monitor.pause() : monitor.start(Number(interval)))}>
              {state.running ? "暂停监测" : "开始监测"}
            </Button>
            <Button variant="outline" disabled={state.events.length === 0} onClick={() => monitor.clear()}>
              清空记录
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">
            开始后建立基线，仅记录之后的 TCP/UDP
            监听新增、移除与归属变化；暂停后重新开始会重建基线。每次采样完成后等待所选间隔，不重叠扫描。
          </p>
          <p className="text-muted-foreground text-xs">
            离开此标签页自动停止，记录仅保留本页会话；间隔内出现又消失的监听可能无法捕获。仅比较监听状态，不结束任何进程。
          </p>
          <p role="status" className="text-sm">
            {state.running
              ? state.baselineReady
                ? state.sampling
                  ? "正在采样…"
                  : "监测中"
                : "正在建立基线…"
              : "监测已暂停"}
            {state.lastSample &&
              ` · 上次成功采样 ${new Date(state.lastSample).toLocaleTimeString("zh-CN")} · ${state.listenerCount} 条监听`}
          </p>
          {state.unknownIdentities > 0 && (
            <p className="text-warning text-sm">
              {state.unknownIdentities} 条监听暂时无法读取进程创建身份；不会把身份补全或读取失败当作归属变化。
            </p>
          )}
          {state.error && (
            <p role="alert" className="text-destructive text-sm">
              采样失败：{state.error}。保留上次基线，未生成端口消失事件。
            </p>
          )}
        </CardContent>
      </Card>
      <section className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">变化记录</h2>
          <span className="text-muted-foreground text-xs tabular-nums">{state.events.length} 条</span>
        </div>
        {state.discardedEvents > 0 && (
          <p className="text-muted-foreground text-xs">
            仅保留最近 200 条，已有 {state.discardedEvents} 条较早记录被省略。
          </p>
        )}
        {state.events.length === 0 ? (
          <p className="text-muted-foreground rounded-md border border-dashed p-6 text-sm">
            {state.baselineReady
              ? "自本次基线以来未检测到变化。"
              : "开始监测后记录后续变化；初始监听不会被标记为新增。"}
          </p>
        ) : (
          <div
            role="region"
            aria-label="端口变化记录，可键盘滚动"
            tabIndex={0}
            className="focus-windows max-h-[32rem] overflow-auto"
          >
            <ol className="space-y-2">
              {state.events.map((event) => (
                <li key={event.id} className="space-y-1 rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <p className="font-medium">
                      {event.kind === "added" ? "新增监听" : event.kind === "removed" ? "移除监听" : "归属变化"} ·{" "}
                      <span className="font-mono">{event.endpoint}</span>
                    </p>
                    <time className="text-muted-foreground text-xs">
                      {new Date(event.at).toLocaleTimeString("zh-CN")}
                    </time>
                  </div>
                  {event.before.length > 0 && <p className="break-all">此前：{owners(event.before)}</p>}
                  {event.after.length > 0 && <p className="break-all">现在：{owners(event.after)}</p>}
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>
    </div>
  );
}
