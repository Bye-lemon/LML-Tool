import { useEffect, useId } from "react";
import { setDesktopTask } from "@/lib/desktop-tasks";

/** Tasks share one taskbar indicator and clean it up when cancelled or unmounted. */
export function useDesktopTask(busy: boolean, progress?: number, error = false, paused = false) {
  const id = useId();
  useEffect(() => {
    setDesktopTask(
      id,
      busy ? { state: paused ? "paused" : "running", progress } : error ? { state: "error", progress: 100 } : null,
    );
    const timer = error && !busy ? setTimeout(() => setDesktopTask(id, null), 5000) : undefined;
    return () => {
      clearTimeout(timer);
    };
  }, [id, busy, progress, error, paused]);
  useEffect(() => () => setDesktopTask(id, null), [id]);
}
