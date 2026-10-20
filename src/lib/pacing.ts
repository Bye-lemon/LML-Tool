import { Debouncer } from "@tanstack/pacer/debouncer";

/** Schedule effect-owned work; cancellation does not replace the caller's in-flight abort guard. */
export function scheduleDebounced(action: () => void, wait: number): () => void {
  const debouncer = new Debouncer(action, { wait: Math.max(0, wait) });
  debouncer.maybeExecute();
  return debouncer.cancel;
}
