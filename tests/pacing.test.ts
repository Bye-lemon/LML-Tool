import { afterEach, describe, expect, it, vi } from "vitest";
import { scheduleDebounced } from "@/lib/pacing";

afterEach(() => vi.useRealTimers());

describe("effect-owned Pacer scheduling", () => {
  it("cancels stale work and runs the latest request after its own quiet period", () => {
    vi.useFakeTimers();
    const compute = vi.fn();
    const cancel = scheduleDebounced(() => compute("old"), 120);
    vi.advanceTimersByTime(100);
    cancel();
    scheduleDebounced(() => compute("latest"), 120);
    vi.advanceTimersByTime(119);
    expect(compute).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(compute.mock.calls).toEqual([["latest"]]);
  });

  it("allows cleanup before the initial execution and repeated cleanup", () => {
    vi.useFakeTimers();
    const compute = vi.fn();
    const cancel = scheduleDebounced(compute, 0);
    cancel();
    cancel();
    vi.runAllTimers();
    expect(compute).not.toHaveBeenCalled();
  });
});
