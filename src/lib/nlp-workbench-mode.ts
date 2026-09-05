import { useCallback, useSyncExternalStore } from "react";
export type WorkbenchMode = "sample" | "dataset";
const modes = new Map<string, WorkbenchMode>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useWorkbenchMode(scope: string, initial: WorkbenchMode = "sample") {
  const get = useCallback(() => modes.get(scope) ?? initial, [scope, initial]);
  const mode = useSyncExternalStore(subscribe, get, get);
  const setMode = useCallback(
    (value: WorkbenchMode) => {
      modes.set(scope, value);
      listeners.forEach((listener) => listener());
    },
    [scope],
  );
  return [mode, setMode] as const;
}
