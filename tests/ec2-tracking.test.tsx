import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearEc2Tracking,
  ec2RefetchInterval,
  ec2Tracking,
  EC2_TRACKING_TIMEOUT,
  trackEc2Operation,
  updateEc2Tracking,
} from "@/lib/ec2-tracking";
import { useEc2Tracking } from "@/hooks/useEc2Tracking";

beforeEach(() => clearEc2Tracking());
afterEach(() => {
  cleanup();
  clearEc2Tracking();
  vi.useRealTimers();
});

it("polls only tracked tenants and stops once a fresh read confirms the intended state", () => {
  trackEc2Operation("tenant-a", "instance", "running", 1000);
  expect(ec2RefetchInterval("tenant-a", 1001)).toBe(3000);
  expect(ec2RefetchInterval("tenant-b", 1001)).toBe(false);
  updateEc2Tracking("tenant-b", [{ id: "instance", state: "running" }], 2000);
  updateEc2Tracking("tenant-a", [{ id: "instance", state: "pending" }], 2000);
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("waiting");
  updateEc2Tracking("tenant-a", [{ id: "instance", state: "running" }], 3000, 2000);
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("complete");
  expect(ec2RefetchInterval("tenant-a", 3000)).toBe(false);
});

it("never completes an accepted operation from a response started before or alongside acceptance", () => {
  trackEc2Operation("tenant-a", "instance", "stopped", 1000);
  for (const requestStartedAt of [500, 1000]) {
    updateEc2Tracking("tenant-a", [{ id: "instance", state: "stopped" }], 2000, requestStartedAt);
    expect(ec2Tracking.snapshot()[0]?.phase).toBe("waiting");
  }
});

it("bounds polling even if every read fails or contains no target instance", () => {
  trackEc2Operation("tenant-a", "instance", "stopped", 1000);
  expect(ec2RefetchInterval("tenant-a", 1000 + EC2_TRACKING_TIMEOUT - 1)).toBe(3000);
  expect(ec2RefetchInterval("tenant-a", 1000 + EC2_TRACKING_TIMEOUT)).toBe(false);
  updateEc2Tracking("tenant-a", [], 1000 + EC2_TRACKING_TIMEOUT);
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("timeout");
  // A later manual refresh may verify the result, without restarting automatic polling.
  updateEc2Tracking("tenant-a", [{ id: "instance", state: "stopped" }], 130000);
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("complete");
  expect(ec2RefetchInterval("tenant-a", 130000)).toBe(false);
});

it("replaces only the same tenant and instance, and bounds retained operation entries", () => {
  trackEc2Operation("tenant-a", "same-id", "running", 1);
  trackEc2Operation("tenant-b", "same-id", "stopped", 2);
  trackEc2Operation("tenant-a", "same-id", "stopped", 3);
  expect(ec2Tracking.snapshot()).toHaveLength(2);
  expect(ec2Tracking.snapshot().find((op) => op.tenantId === "tenant-a")).toMatchObject({
    target: "stopped",
    startedAt: 3,
  });
  for (let i = 0; i < 60; i++) trackEc2Operation("tenant-a", `${i}`, "running", i);
  expect(ec2Tracking.snapshot()).toHaveLength(50);
});

it("expires visible operations with fake time and removes its timer on unmount", () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  trackEc2Operation("tenant-a", "instance", "running");
  const view = renderHook(() => useEc2Tracking("tenant-a"));
  expect(view.result.current[0]?.phase).toBe("waiting");
  act(() => vi.advanceTimersByTime(EC2_TRACKING_TIMEOUT));
  expect(view.result.current[0]?.phase).toBe("timeout");
  expect(vi.getTimerCount()).toBe(0);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("scopes displayed operations and timers when the selected tenant changes", () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  trackEc2Operation("tenant-a", "a", "running");
  trackEc2Operation("tenant-b", "b", "stopped");
  const view = renderHook(({ tenant }) => useEc2Tracking(tenant), { initialProps: { tenant: "tenant-a" } });
  expect(view.result.current.map((op) => op.instanceId)).toEqual(["a"]);
  view.rerender({ tenant: "tenant-b" });
  expect(view.result.current.map((op) => op.instanceId)).toEqual(["b"]);
  act(() => vi.advanceTimersByTime(EC2_TRACKING_TIMEOUT));
  expect(view.result.current[0]?.phase).toBe("timeout");
  view.rerender({ tenant: "tenant-a" });
  act(() => vi.advanceTimersByTime(1000));
  expect(view.result.current[0]?.phase).toBe("timeout");
  expect(ec2RefetchInterval("tenant-a")).toBe(false);
});
