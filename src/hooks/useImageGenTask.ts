import { useEffect, useState, useSyncExternalStore } from "react";
import { imageGenTaskStore, isImageGenTaskRunning } from "@/lib/image-gen-task";

export function useImageGenTask() {
  const task = useSyncExternalStore(
    imageGenTaskStore.subscribe,
    imageGenTaskStore.getSnapshot,
    imageGenTaskStore.getSnapshot,
  );
  const [now, setNow] = useState(Date.now);
  const running = isImageGenTaskRunning(task);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const elapsedSeconds = task ? Math.max(0, Math.floor(((task.finishedAt ?? now) - task.startedAt) / 1000)) : 0;
  return { task, running, elapsedSeconds };
}
