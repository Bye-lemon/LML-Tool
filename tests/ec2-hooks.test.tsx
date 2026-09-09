import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEc2Instances } from "@/hooks/useQueries";
import { useEc2RebootMutation, useEc2StartMutation, useEc2StopMutation } from "@/hooks/useMutations";
import { clearEc2Tracking, ec2Tracking, trackEc2Operation } from "@/lib/ec2-tracking";
import { queryKeys } from "@/lib/query-client";

const mocks = vi.hoisted(() => ({ list: vi.fn(), start: vi.fn(), stop: vi.fn(), reboot: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({
  listEc2Instances: mocks.list,
  startEc2Instance: mocks.start,
  stopEc2Instance: mocks.stop,
  rebootEc2Instance: mocks.reboot,
}));
vi.mock("@/lib/toolbox-storage", () => ({ recordRecentAction: vi.fn() }));
vi.mock("@/lib/config-events", () => ({ notifyConfigChanged: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }));

const row = { key: "mock", id: "mock-instance", alias: "Mock", type: "mock", state: "running", ip: "192.0.2.1" };
let client: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  clearEc2Tracking();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  clearEc2Tracking();
  vi.restoreAllMocks();
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

it("does not confirm from a pre-acceptance query, then confirms from a later fresh query", async () => {
  let now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  let finish!: (rows: (typeof row)[]) => void;
  mocks.list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  renderHook(() => useEc2Instances("tenant-a"), { wrapper });
  await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
  now = 2000;
  trackEc2Operation("tenant-a", row.id, "running");
  now = 3000;
  await act(async () => finish([row]));
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("waiting");
  now = 4000;
  mocks.list.mockResolvedValue([row]);
  await act(async () => {
    await client.refetchQueries({ queryKey: queryKeys.ec2.instances("tenant-a") });
  });
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("complete");
});

it("ignores a canceled native query that still returns a matching state", async () => {
  let now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  trackEc2Operation("tenant-a", row.id, "running", 500);
  let finish!: (rows: (typeof row)[]) => void;
  mocks.list.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  renderHook(() => useEc2Instances("tenant-a"), { wrapper });
  await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
  await act(async () => {
    await client.cancelQueries({ queryKey: queryKeys.ec2.instances("tenant-a") });
  });
  now = 2000;
  await act(async () => finish([row]));
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("waiting");
});

it("keeps an accepted operation unconfirmed when the list request fails", async () => {
  trackEc2Operation("tenant-a", row.id, "running");
  mocks.list.mockRejectedValue(new Error("mock AccessDenied"));
  const view = renderHook(() => useEc2Instances("tenant-a"), { wrapper });
  await waitFor(() => expect(view.result.current.isError).toBe(true));
  expect(ec2Tracking.snapshot()[0]?.phase).toBe("waiting");
});

it("registers tracking only after a successful start, not for optimistic cache state", async () => {
  client.setQueryData(queryKeys.ec2.instances("tenant-a"), [{ ...row, state: "stopped" }]);
  let finish!: (value: string) => void;
  mocks.start.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = renderHook(() => useEc2StartMutation(), { wrapper });
  let mutation!: Promise<unknown>;
  act(() => {
    mutation = view.result.current.mutateAsync({ tenantId: "tenant-a", instanceId: row.id });
  });
  await waitFor(() => expect(mocks.start).toHaveBeenCalledOnce());
  expect(ec2Tracking.snapshot()).toEqual([]);
  await act(async () => {
    finish("accepted");
    await mutation;
  });
  expect(ec2Tracking.snapshot()).toMatchObject([
    { tenantId: "tenant-a", instanceId: row.id, target: "running", phase: "waiting" },
  ]);
});

it("restores cached rows on a rejected stop without creating an accepted operation", async () => {
  client.setQueryData(queryKeys.ec2.instances("tenant-a"), [row]);
  mocks.stop.mockRejectedValue(new Error("mock stop denied"));
  const view = renderHook(() => useEc2StopMutation(), { wrapper });
  await act(async () => {
    await expect(
      view.result.current.mutateAsync({ tenantId: "tenant-a", instanceId: row.id, force: false }),
    ).rejects.toThrow("mock stop denied");
  });
  expect(client.getQueryData(queryKeys.ec2.instances("tenant-a"))).toEqual([row]);
  expect(ec2Tracking.snapshot()).toEqual([]);
});

it("never models a reboot as pending or reports its completion from running state", async () => {
  client.setQueryData(queryKeys.ec2.instances("tenant-a"), [row]);
  let finish!: (value: string) => void;
  mocks.reboot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = renderHook(() => useEc2RebootMutation(), { wrapper });
  let mutation!: Promise<unknown>;
  act(() => {
    mutation = view.result.current.mutateAsync({ tenantId: "tenant-a", instanceId: row.id });
  });
  await waitFor(() => expect(mocks.reboot).toHaveBeenCalledOnce());
  expect(client.getQueryData(queryKeys.ec2.instances("tenant-a"))).toEqual([row]);
  await act(async () => {
    finish("accepted");
    await mutation;
  });
  expect(ec2Tracking.snapshot()).toEqual([]);
});
