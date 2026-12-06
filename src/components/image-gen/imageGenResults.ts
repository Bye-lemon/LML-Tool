import type { QueuedImageTask } from "@/lib/image-gen-queue";

/**
 * Tasks whose results the workbench has not adopted yet: one that left a pending
 * state, or one that finished before its first history poll after submission.
 * Ordered by finish time so the newest task ends up on the workbench.
 */
export function newlyCompletedTasks(
  tasks: readonly QueuedImageTask[],
  previousStates: ReadonlyMap<string, QueuedImageTask["state"]>,
  submittedIds: ReadonlySet<string>,
): QueuedImageTask[] {
  return tasks
    .filter((task) => {
      if (task.state !== "succeeded" || !task.results.length) return false;
      const previous = previousStates.get(task.id);
      if (previous === "queued" || previous === "running") return true;
      return previous === undefined && submittedIds.has(task.id);
    })
    .sort((left, right) => (left.finished_at ?? left.created_at) - (right.finished_at ?? right.created_at));
}
