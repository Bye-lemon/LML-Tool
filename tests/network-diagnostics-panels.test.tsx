import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NetworkDiagnosticsPanel } from "@/components/network/NetworkDiagnosticsPanel";
import { PortMonitorPanel } from "@/components/ports/PortMonitorPanel";
const mocks = vi.hoisted(() => ({ read: vi.fn(), probe: vi.fn(), capture: vi.fn(), copy: vi.fn() }));
vi.mock("@/lib/network-diagnostics-api", async (original) => ({
  ...(await original<typeof import("@/lib/network-diagnostics-api")>()),
  readNetworkDiagnostics: mocks.read,
  runNetworkProbe: mocks.probe,
}));
vi.mock("@/lib/port-monitor-api", () => ({ capturePortMonitorSnapshot: mocks.capture }));
vi.mock("@/lib/feedback", () => ({
  formatError: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  copyTextToClipboard: mocks.copy,
}));
const report = {
  captured_at: "2026-09-08T00:00:00Z",
  adapters: { data: [{ name: "mock adapter", status: "Up", description: "", addresses: ["127.0.0.1"] }], error: null },
  routes: { data: null, error: "route denied" },
  dns: { data: [], error: null },
  proxy: { data: { enabled: false, server: "", bypass: "", pac_url: "" }, error: null },
};
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
it("does not automatically read or probe; partial failures and last report remain visible", async () => {
  render(<NetworkDiagnosticsPanel />);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.probe).not.toHaveBeenCalled();
  mocks.read.mockResolvedValueOnce(report).mockRejectedValueOnce(new Error("snapshot denied"));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "读取诊断状态" })));
  expect(screen.getByText(/mock adapter/)).toBeTruthy();
  expect(screen.getByText(/route denied/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "读取诊断状态" })));
  expect(screen.getByText(/snapshot denied/)).toBeTruthy();
  expect(screen.getByText(/mock adapter/)).toBeTruthy();
  expect(mocks.probe).not.toHaveBeenCalled();
});
it("rejects URL input and submits DNS only on explicit action; displays probe failure", async () => {
  render(<NetworkDiagnosticsPanel />);
  fireEvent.change(formControl(screen.getByLabelText("目标 IP 或域名")), {
    target: { value: "https://invalid.test/path" },
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始探测" })));
  expect(mocks.probe).not.toHaveBeenCalled();
  fireEvent.change(formControl(screen.getByLabelText("目标 IP 或域名")), { target: { value: "valid.test" } });
  mocks.probe.mockRejectedValueOnce(new Error("mock DNS failure"));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始探测" })));
  expect(mocks.probe).toHaveBeenCalledWith({ kind: "dns", host: "valid.test", timeoutMs: 3000 });
  expect(screen.getByText(/mock DNS failure/)).toBeTruthy();
});
it("checks TCP parameters and guards duplicate pending submission", async () => {
  render(<NetworkDiagnosticsPanel />);
  fireEvent.change(formControl(screen.getByLabelText("探测类型")), { target: { value: "tcp" } });
  fireEvent.change(formControl(screen.getByLabelText("目标 IP 或域名")), { target: { value: "127.0.0.1" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始探测" })));
  expect(mocks.probe).not.toHaveBeenCalled();
  fireEvent.change(formControl(screen.getByLabelText("TCP 端口")), { target: { value: "443" } });
  mocks.probe.mockReturnValue(new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: "开始探测" }));
  fireEvent.submit(formControl(screen.getByLabelText("TCP 端口")).closest("form")!);
  expect(mocks.probe).toHaveBeenCalledTimes(1);
  expect(mocks.probe).toHaveBeenCalledWith({ kind: "tcp", host: "127.0.0.1", port: 443, timeoutMs: 3000 });
});
it("port monitor starts explicitly and stops sampling on pause and unmount", async () => {
  vi.useFakeTimers();
  mocks.capture.mockResolvedValue({ captured_at: "2026-09-08T00:00:00Z", listeners: [] });
  const view = render(<PortMonitorPanel />);
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(mocks.capture).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始监测" })));
  expect(mocks.capture).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(mocks.capture).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "暂停监测" }));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(mocks.capture).toHaveBeenCalledTimes(2);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始监测" })));
  view.unmount();
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(mocks.capture).toHaveBeenCalledTimes(3);
});

it("labels old results after inputs change and ignores responses after unmount", async () => {
  const view = render(<NetworkDiagnosticsPanel />);
  fireEvent.change(formControl(screen.getByLabelText("目标 IP 或域名")), { target: { value: "valid.test" } });
  mocks.probe.mockResolvedValueOnce({
    request: { kind: "dns", host: "valid.test", timeoutMs: 3000 },
    capturedAt: "2026-09-08T00:00:00Z",
    elapsedMs: 4,
    status: "success",
    addresses: ["192.0.2.1"],
    addressesTruncated: false,
    attempts: [],
    message: "mock resolved",
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始探测" })));
  fireEvent.change(formControl(screen.getByLabelText("目标 IP 或域名")), { target: { value: "other.test" } });
  expect(screen.getByText(/输入已改变，显示上次探测结果/)).toBeTruthy();
  let resolve!: (value: typeof report) => void;
  mocks.read.mockReturnValueOnce(
    new Promise<typeof report>((r) => {
      resolve = r;
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "读取诊断状态" }));
  view.unmount();
  await act(async () => resolve(report));
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(mocks.probe).toHaveBeenCalledTimes(1);
});
