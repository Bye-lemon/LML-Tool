/** Yield to the browser so paint/input can run between heavy chunks. */

type SchedulerWithYield = {
  yield?: () => Promise<void>;
};

export function yieldToMain(): Promise<void> {
  const sched = (globalThis as unknown as { scheduler?: SchedulerWithYield }).scheduler;
  if (sched?.yield) return sched.yield();
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
      return;
    }
    setTimeout(resolve, 0);
  });
}

/** Run a sync function after yielding so the UI can show a spinner first. */
export async function runAfterPaint<T>(fn: () => T): Promise<T> {
  await yieldToMain();
  await yieldToMain();
  return fn();
}
