import { useCallback, useEffect, useRef } from "react";

/** Each new intent supersedes the previous one; cleanup also invalidates late results. */
export function useLatestTask() {
  const active = useRef<AbortController | null>(null);
  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = null;
  }, []);
  const begin = useCallback(() => {
    cancel();
    const controller = new AbortController();
    active.current = controller;
    return controller.signal;
  }, [cancel]);
  useEffect(() => cancel, [cancel]);
  return { begin, cancel };
}
