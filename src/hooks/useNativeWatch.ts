import { useEffect, useEffectEvent, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { invokeCommand } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools";
import type { NativeChange } from "@/lib/generated/ipc-types";

export type NativeWatchScope = "system" | "trace" | "image-history";

/** Pause UI-only subscriptions when hidden. A ready event requests a fresh
 * snapshot so changes while unsubscribed are not lost. Polling is the fallback. */
export function useNativeWatch(
  scope: NativeWatchScope,
  enabled: boolean,
  onChange: (scope: string) => void,
  sourceKey = "",
) {
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [status, setStatus] = useState({ ready: false, error: "" });
  const [retry, setRetry] = useState(0);
  const [request, setRequest] = useState({ scope, enabled, visible, retry, sourceKey });
  if (
    request.scope !== scope ||
    request.enabled !== enabled ||
    request.visible !== visible ||
    request.retry !== retry ||
    request.sourceKey !== sourceKey
  ) {
    setRequest({ scope, enabled, visible, retry, sourceKey });
    setStatus({ ready: false, error: "" });
  }
  const notifyChange = useEffectEvent((changedScope: string) => onChange(changedScope));
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  useEffect(() => {
    if (!enabled || !visible || !isTauriRuntime()) return;
    let disposed = false;
    let subscription: number | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const unavailable = (message: string) => {
      setStatus({ ready: false, error: message });
      retryTimer ??= setTimeout(() => {
        if (!disposed) setRetry((n) => n + 1);
      }, 30_000);
    };
    const channel = new Channel<NativeChange>();
    channel.onmessage = (event) => {
      if (disposed) return;
      if (event.kind === "ready") {
        setStatus({ ready: true, error: "" });
        notifyChange(scope);
      } else if (event.kind === "changed") {
        notifyChange(event.scope);
      } else if (event.kind === "unavailable") {
        unavailable(event.message ?? "Windows 变更通知不可用");
      }
    };
    void invokeCommand<number>("native_watch_subscribe", { scope, onChange: channel })
      .then((id) => {
        if (disposed) void invokeCommand("native_watch_unsubscribe", { subscription: id }).catch(() => {});
        else subscription = id;
      })
      .catch((error: unknown) => {
        if (!disposed) unavailable(error instanceof Error ? error.message : String(error));
      });
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      if (subscription !== undefined) void invokeCommand("native_watch_unsubscribe", { subscription }).catch(() => {});
    };
  }, [scope, enabled, visible, retry, sourceKey]);
  return { ...status, visible };
}
