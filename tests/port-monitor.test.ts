import { afterEach, expect, it, vi } from "vitest";
import { comparePortSnapshots, createPortMonitor } from "@/lib/port-monitor";
import type { PortObservation, PortMonitorSnapshot } from "@/lib/port-monitor-api";
const row = (port = 80, owner_id: string | null = "7:1"): PortObservation => ({
  protocol: "TCP",
  address: "127.0.0.1",
  port,
  pid: 7,
  process_name: "worker",
  owner_id,
  executable_path: null,
});
const snap = (...listeners: PortObservation[]): PortMonitorSnapshot => ({
  captured_at: "2026-09-08T00:00:00Z",
  listeners,
});
afterEach(() => vi.useRealTimers());
it("establishes baseline then distinguishes added removed and reused process identities", () => {
  const base = comparePortSnapshots(null, snap(row()));
  expect(base.events).toEqual([]);
  expect(comparePortSnapshots(base.next, snap(row(81))).events.map((x) => x.kind)).toEqual(["removed", "added"]);
  expect(comparePortSnapshots(base.next, snap(row(80, "7:2"))).events[0]?.kind).toBe("owner_changed");
});
it("ignores order duplicates metadata and identity enrichment, retaining verified identity through gaps", () => {
  const base = comparePortSnapshots(null, snap(row(), row(81)));
  expect(comparePortSnapshots(base.next, snap({ ...row(81), process_name: "new name" }, row(), row())).events).toEqual(
    [],
  );
  const gap = comparePortSnapshots(base.next, snap(row(80, null), row(81)));
  expect(gap.events).toEqual([]);
  expect(comparePortSnapshots(gap.next, snap(row(80, "7:2"), row(81))).events).toHaveLength(1);
  const unknown = comparePortSnapshots(null, snap(row(80, null)));
  expect(comparePortSnapshots(unknown.next, snap(row())).events).toEqual([]);
});
it("requires start, retains baseline on errors and bounds history", async () => {
  vi.useFakeTimers();
  const capture = vi
    .fn()
    .mockResolvedValueOnce(snap(row()))
    .mockRejectedValueOnce(new Error("denied"))
    .mockResolvedValueOnce(snap())
    .mockResolvedValueOnce(snap(row(), row(81), row(82)));
  const monitor = createPortMonitor(capture, 2);
  expect(capture).not.toHaveBeenCalled();
  monitor.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(monitor.getSnapshot().events).toEqual([]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(monitor.getSnapshot().error).toBe("denied");
  expect(monitor.getSnapshot().events).toEqual([]);
  await vi.advanceTimersByTimeAsync(5000);
  expect(monitor.getSnapshot().events[0]?.kind).toBe("removed");
  await vi.advanceTimersByTimeAsync(5000);
  expect(monitor.getSnapshot().events).toHaveLength(2);
  expect(monitor.getSnapshot().discardedEvents).toBe(2);
  monitor.clear();
  expect(monitor.getSnapshot().events).toEqual([]);
  monitor.pause();
  await vi.advanceTimersByTimeAsync(60000);
  expect(capture).toHaveBeenCalledTimes(4);
});
it("ignores late response and never overlaps capture across restart", async () => {
  vi.useFakeTimers();
  let resolve!: (value: PortMonitorSnapshot) => void;
  const capture = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<PortMonitorSnapshot>((r) => {
          resolve = r;
        }),
    )
    .mockResolvedValue(snap(row(81)));
  const monitor = createPortMonitor(capture);
  monitor.start();
  monitor.pause();
  monitor.start();
  await vi.advanceTimersByTimeAsync(15000);
  expect(capture).toHaveBeenCalledTimes(1);
  resolve(snap(row()));
  await vi.advanceTimersByTimeAsync(0);
  expect(monitor.getSnapshot().baselineReady).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(capture).toHaveBeenCalledTimes(2);
  expect(monitor.getSnapshot().events).toEqual([]);
  monitor.pause();
});
