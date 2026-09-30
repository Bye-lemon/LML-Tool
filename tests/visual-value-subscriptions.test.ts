import { expect, it, vi } from "vitest";
import {
  resetVisualWorkspace,
  subscribeVisualValue,
  subscribeVisualWorkspace,
  visualValueSetter,
} from "@/lib/visual/workspace";
it("notifies only the changed field while keeping the workspace revision observable", () => {
  const changed = vi.fn();
  const unrelated = vi.fn();
  const workspace = vi.fn();
  const stop = [
    subscribeVisualValue("tool", "threshold", changed),
    subscribeVisualValue("tool", "source", unrelated),
    subscribeVisualWorkspace(workspace),
  ];
  const update = visualValueSetter("tool", "threshold", 0);
  update(10);
  expect(changed).toHaveBeenCalledOnce();
  expect(unrelated).not.toHaveBeenCalled();
  expect(workspace).toHaveBeenCalledOnce();
  update(10);
  expect(changed).toHaveBeenCalledOnce();
  resetVisualWorkspace();
  expect(unrelated).toHaveBeenCalledOnce();
  stop.forEach((unsubscribe) => unsubscribe());
  update(20);
  expect(changed).toHaveBeenCalledTimes(2);
});
