import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NetworkDiagnosticsPanel } from "@/components/network/NetworkDiagnosticsPanel";
import { PortMonitorPanel } from "@/components/ports/PortMonitorPanel";
import { formatDiagnostics } from "@/lib/network-diagnostics-api";
import type {
  NetworkDiagnostics,
  NetworkProbeResult,
  NetworkRoute,
  PingReply,
  PingReport,
} from "@/lib/network-diagnostics-api";

const mocks = vi.hoisted(() => ({ read: vi.fn(), probe: vi.fn(), flush: vi.fn(), capture: vi.fn(), copy: vi.fn() }));
vi.mock("@/lib/network-diagnostics-api", async (original) => ({
  ...(await original<typeof import("@/lib/network-diagnostics-api")>()),
  readNetworkDiagnostics: mocks.read,
  runNetworkProbe: mocks.probe,
  flushDnsCache: mocks.flush,
}));
vi.mock("@/lib/port-monitor-api", () => ({ capturePortMonitorSnapshot: mocks.capture }));
vi.mock("@/lib/feedback", () => ({
  formatError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  queryErrorDescription: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  copyTextToClipboard: mocks.copy,
}));

const clock = (iso: string) => {
  const date = new Date(iso);
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
};

function makeRoute(overrides: Partial<NetworkRoute> & Pick<NetworkRoute, "destination">): NetworkRoute {
  return {
    interface: "以太网",
    next_hop: "10.12.4.1",
    metric: 25,
    family: "ipv4",
    on_link: false,
    is_default: false,
    ...overrides,
  };
}

const ROUTES: NetworkRoute[] = [
  makeRoute({ destination: "0.0.0.0/0", next_hop: "10.12.4.1", metric: 25, is_default: true }),
  makeRoute({ destination: "0.0.0.0/0", interface: "WLAN", next_hop: "192.168.31.1", metric: 50, is_default: true }),
  makeRoute({ destination: "::/0", next_hop: "fe80::1", metric: 50, family: "ipv6", is_default: true }),
  makeRoute({ destination: "10.12.4.0/24", next_hop: "0.0.0.0", metric: 281, on_link: true }),
  makeRoute({ destination: "10.12.4.21/32", next_hop: "0.0.0.0", metric: 281, on_link: true }),
  makeRoute({
    destination: "127.0.0.0/8",
    interface: "Loopback Pseudo-Interface 1",
    next_hop: "",
    metric: 331,
    on_link: true,
  }),
  makeRoute({
    destination: "127.0.0.1/32",
    interface: "Loopback Pseudo-Interface 1",
    next_hop: "",
    metric: 331,
    on_link: true,
  }),
  makeRoute({ destination: "224.0.0.0/4", interface: "WLAN", next_hop: "192.168.31.1", metric: 75 }),
  makeRoute({ destination: "192.168.31.0/24", interface: "WLAN", next_hop: "0.0.0.0", metric: 75, on_link: true }),
  makeRoute({ destination: "192.168.31.255/32", interface: "WLAN", next_hop: "0.0.0.0", metric: 75, on_link: true }),
  makeRoute({ destination: "fe80::/64", next_hop: "fe80::1", metric: 266, family: "ipv6" }),
  makeRoute({ destination: "ff00::/8", interface: "WLAN", next_hop: "fe80::2", metric: 266, family: "ipv6" }),
];

const REPORT_TIME = "2026-09-08T06:07:08.000Z";
const PROBE_TIME = "2026-09-08T06:08:09.000Z";
const ICMP_TIME = "2026-09-08T06:09:10.000Z";

const fullReport: NetworkDiagnostics = {
  captured_at: REPORT_TIME,
  adapters: {
    data: [
      {
        name: "WLAN",
        status: "Up",
        description: "Intel(R) Wi-Fi 6E AX211 160MHz",
        addresses: ["192.168.31.24/24", "fe80::1234/64"],
      },
      {
        name: "以太网",
        status: "Up",
        description: "Realtek PCIe 2.5GbE Family Controller",
        addresses: ["10.12.4.21/24"],
      },
      {
        name: "vEthernet (WSL)",
        status: "Up",
        description: "Hyper-V Virtual Ethernet Adapter",
        addresses: ["172.24.160.1/20"],
      },
      {
        name: "蓝牙网络连接",
        status: "Down",
        description: "Bluetooth Device (Personal Area Network)",
        addresses: [],
      },
    ],
    error: null,
  },
  routes: { data: ROUTES, error: null },
  dns: {
    data: [
      { interface: "WLAN", servers: ["192.168.31.1", "223.5.5.5"] },
      { interface: "以太网", servers: ["10.12.4.1", "10.12.4.2"] },
    ],
    error: null,
  },
  proxy: {
    data: { enabled: false, server: "", bypass: "", pac_url: "", use_setup_script: false, auto_detect: false },
    error: null,
  },
};

function reportWith(overrides: Partial<NetworkDiagnostics>): NetworkDiagnostics {
  return { ...fullReport, ...overrides };
}

function repliesFor(values: Array<number | null>, offset = 0): PingReply[] {
  return values.map((rttMs, index) => ({
    seq: offset + index + 1,
    rttMs,
    status: rttMs == null ? "timeout" : "success",
    error: null,
  }));
}

function icmpSuccessFor(host: string, timeoutMs = 3000): NetworkProbeResult {
  const replies = repliesFor([20, 21, 19, 23]);
  const report: PingReport = {
    sent: 4,
    received: 4,
    minMs: 19,
    avgMs: 20.75,
    maxMs: 23,
    targets: [{ address: host, sent: 4, received: 4, minMs: 19, avgMs: 20.75, maxMs: 23, replies }],
  };
  return {
    request: { kind: "icmp", host, timeoutMs },
    capturedAt: ICMP_TIME,
    elapsedMs: 1012,
    status: "success",
    addresses: [host],
    addressesTruncated: false,
    attempts: [],
    message: "4 个回显请求全部收到应答",
    icmp: report,
  };
}

function icmpMultiTargetFor(host: string): NetworkProbeResult {
  const first = repliesFor([10, 12, 11, 13]);
  const second = repliesFor([30, null, 32, 31]);
  const report: PingReport = {
    sent: 8,
    received: 7,
    minMs: 10,
    avgMs: 19.86,
    maxMs: 32,
    targets: [
      { address: "192.0.2.1", sent: 4, received: 4, minMs: 10, avgMs: 11.5, maxMs: 13, replies: first },
      { address: "192.0.2.2", sent: 4, received: 3, minMs: 30, avgMs: 31, maxMs: 32, replies: second },
    ],
  };
  return {
    request: { kind: "icmp", host, timeoutMs: 3000 },
    capturedAt: ICMP_TIME,
    elapsedMs: 1500,
    status: "success",
    addresses: ["192.0.2.1", "192.0.2.2"],
    addressesTruncated: false,
    attempts: [],
    message: "部分回显收到应答",
    icmp: report,
  };
}

function icmpNoAnswerFor(host: string, timeoutMs = 3000): NetworkProbeResult {
  const replies = repliesFor([null, null, null, null]);
  const report: PingReport = {
    sent: 4,
    received: 0,
    minMs: null,
    avgMs: null,
    maxMs: null,
    targets: [{ address: host, sent: 4, received: 0, minMs: null, avgMs: null, maxMs: null, replies }],
  };
  return {
    request: { kind: "icmp", host, timeoutMs },
    capturedAt: ICMP_TIME,
    elapsedMs: 3000,
    status: "timeout",
    addresses: [host],
    addressesTruncated: false,
    attempts: [],
    message: "4 个回显请求均未收到应答",
    icmp: report,
  };
}

function dnsSuccessFor(host: string, timeoutMs = 3000): NetworkProbeResult {
  return {
    request: { kind: "dns", host, timeoutMs },
    capturedAt: PROBE_TIME,
    elapsedMs: 4,
    status: "success",
    addresses: ["192.0.2.1", "192.0.2.2"],
    addressesTruncated: false,
    attempts: [],
    message: "已解析指定域名；这不代表应用服务可用",
  };
}

function dnsFailureFor(host: string, timeoutMs = 3000): NetworkProbeResult {
  return {
    request: { kind: "dns", host, timeoutMs },
    capturedAt: PROBE_TIME,
    elapsedMs: 8,
    status: "failed",
    addresses: [],
    addressesTruncated: false,
    attempts: [],
    message: "DNS 解析失败：mock name missing",
  };
}

function tcpSuccessFor(host: string, port: number, timeoutMs = 3000): NetworkProbeResult {
  return {
    request: { kind: "tcp", host, port, timeoutMs },
    capturedAt: PROBE_TIME,
    elapsedMs: 12,
    status: "success",
    addresses: [host],
    addressesTruncated: false,
    attempts: [{ address: `${host}:${port}`, error: null }],
    message: "TCP 连接成功；未发送应用数据",
  };
}

function tcpFailureFor(host: string, port: number, timeoutMs = 3000): NetworkProbeResult {
  return {
    request: { kind: "tcp", host, port, timeoutMs },
    capturedAt: PROBE_TIME,
    elapsedMs: 3000,
    status: "failed",
    addresses: [host],
    addressesTruncated: false,
    attempts: [
      { address: `${host}:${port}`, error: "connection refused" },
      { address: `${host}:${port + 1}`, error: "连接超时" },
    ],
    message: "指定目标的 TCP 连接均未成功",
  };
}

async function loadReport(report: NetworkDiagnostics = fullReport, expected = "已读取") {
  mocks.read.mockResolvedValueOnce(report);
  const view = render(<NetworkDiagnosticsPanel />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "读取诊断状态" }));
  });
  expect(within(screen.getByRole("region", { name: "诊断概览" })).getByRole("status")).toHaveTextContent(expected);
  return view;
}

function selectKind(name: "ICMP Ping" | "DNS 解析" | "TCP 连接") {
  fireEvent.click(screen.getByRole("radio", { name }));
}

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("NetworkDiagnosticsPanel initial and read states", () => {
  it("首次进入保持未读取，不自动读取或探测，使用骨架和等待探测空态", () => {
    const view = render(<NetworkDiagnosticsPanel />);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(mocks.flush).not.toHaveBeenCalled();
    const overview = screen.getByRole("region", { name: "诊断概览" });
    expect(within(overview).getByRole("status")).toHaveTextContent("未读取");
    expect(within(overview).getAllByText("—")).toHaveLength(4);
    expect(within(overview).getByRole("button", { name: "读取诊断状态" })).toBeEnabled();
    expect(within(overview).queryByRole("button", { name: "复制诊断结果" })).toBeNull();
    expect(within(overview).queryByRole("button", { name: "重新读取" })).toBeNull();
    expect(screen.queryByRole("button", { name: "刷新 DNS 缓存…" })).toBeNull();
    expect(view.container.querySelectorAll("[data-skeleton]").length).toBeGreaterThan(10);
    for (const name of ["网卡与地址", "DNS 与缓存", "当前用户代理", "默认路由"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByText("手动代理")).toBeInTheDocument();
    expect(screen.getByText("PAC 脚本")).toBeInTheDocument();
    expect(screen.getByText("自动检测")).toBeInTheDocument();
    expect(screen.getByText("绕过规则")).toBeInTheDocument();
    expect(screen.queryByText("状态未知")).toBeNull();
    expect(screen.getByText("等待探测")).toBeInTheDocument();
    const host = screen.getByLabelText("目标 IP 或域名") as HTMLInputElement;
    expect(host).toHaveValue("");
    expect(host).toHaveAttribute("placeholder", "例如 223.5.5.5 或 example.com");
    expect(screen.getByLabelText("总超时")).toHaveValue("3000");
    expect(screen.getByText("含域名解析")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始 Ping" })).toBeEnabled();
  });

  it("读取中禁用操作并显示进度，成功后显示概览、网卡、DNS、代理与默认路由，且重复点击只读取一次", async () => {
    let resolveRead!: (value: NetworkDiagnostics) => void;
    mocks.read.mockReturnValueOnce(
      new Promise<NetworkDiagnostics>((resolve) => {
        resolveRead = resolve;
      }),
    );
    const view = render(<NetworkDiagnosticsPanel />);
    const overview = screen.getByRole("region", { name: "诊断概览" });
    const start = within(overview).getByRole("button", { name: "读取诊断状态" });
    fireEvent.click(start);
    fireEvent.click(start);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(within(overview).getByRole("status")).toHaveTextContent("读取中…");
    expect(within(overview).getByRole("button", { name: "读取中…" })).toBeDisabled();
    expect(within(overview).queryByRole("button", { name: "读取诊断状态" })).toBeNull();
    expect(within(overview).queryByRole("button", { name: "复制诊断结果" })).toBeNull();
    expect(screen.queryByRole("button", { name: "刷新 DNS 缓存…" })).toBeNull();
    expect(view.container.querySelectorAll("[data-skeleton]").length).toBeGreaterThan(0);
    expect(screen.getByText("等待探测")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始 Ping" })).toBeEnabled();
    await act(async () => resolveRead(fullReport));
    expect(within(overview).getByRole("status")).toHaveTextContent("已读取");
    expect(within(overview).getByRole("status")).toHaveTextContent(clock(REPORT_TIME));
    expect(within(overview).getByText("3 / 4 已连接")).toBeInTheDocument();
    expect(within(overview).getByText("3 条")).toBeInTheDocument();
    expect(within(overview).getByText("2 组")).toBeInTheDocument();
    expect(within(overview).getByText("未启用")).toBeInTheDocument();
    expect(within(overview).getByRole("button", { name: "复制诊断结果" })).toBeEnabled();
    expect(within(overview).getByRole("button", { name: "重新读取" })).toBeEnabled();
    const adapters = screen.getByRole("region", { name: "网卡与地址" });
    expect(within(adapters).getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
    expect(within(adapters).getByText("192.168.31.24/24")).toBeInTheDocument();
    expect(within(adapters).getByText("fe80::1234/64")).toBeInTheDocument();
    expect(within(adapters).getAllByText("已连接")).toHaveLength(3);
    expect(within(adapters).getByText("蓝牙网络连接")).toBeInTheDocument();
    expect(within(adapters).getByText("未连接")).toBeInTheDocument();
    expect(within(adapters).getByText("无地址")).toBeInTheDocument();
    const dns = screen.getByRole("region", { name: "DNS 与缓存" });
    expect(within(dns).getByText("192.168.31.1 · 223.5.5.5")).toBeInTheDocument();
    expect(within(dns).getByText("10.12.4.1 · 10.12.4.2")).toBeInTheDocument();
    expect(within(dns).getByRole("button", { name: "刷新 DNS 缓存…" })).toBeEnabled();
    const proxy = screen.getByRole("region", { name: "当前用户代理" });
    expect(within(proxy).getByText("未启用")).toBeInTheDocument();
    expect(within(proxy).getAllByText("已关闭")).toHaveLength(3);
    expect(within(proxy).getByText("无")).toBeInTheDocument();
    const routes = screen.getByRole("region", { name: "默认路由" });
    expect(within(routes).getByText("3 条")).toBeInTheDocument();
    expect(within(routes).getAllByText("0.0.0.0/0")).toHaveLength(2);
    expect(within(routes).getByText("::/0")).toBeInTheDocument();
    expect(within(routes).getByText("fe80::1")).toBeInTheDocument();
    expect(within(routes).getByText("跃点 25")).toBeInTheDocument();
    expect(within(routes).getByText("共 12 条有效路由")).toBeInTheDocument();
    expect(within(routes).getByRole("button", { name: "查看完整路由表" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("有效路由")).toBeNull();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(mocks.flush).not.toHaveBeenCalled();
  });

  it("首次读取失败显示错误空态与重试，重试成功后恢复", async () => {
    mocks.read.mockRejectedValueOnce(new Error("首次读取失败"));
    const view = render(<NetworkDiagnosticsPanel />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "读取诊断状态" }));
    });
    const overview = screen.getByRole("region", { name: "诊断概览" });
    expect(within(overview).getByRole("status")).toHaveTextContent("读取失败");
    expect(
      within(overview)
        .getAllByText("—")
        .every((node) => node.className.includes("text-warning")),
    ).toBe(true);
    expect(screen.getByText("诊断状态读取失败")).toBeInTheDocument();
    expect(screen.getByText("首次读取失败")).toBeInTheDocument();
    expect(screen.queryByText("状态未知")).toBeNull();
    expect(view.container.querySelector("[data-skeleton]")).toBeNull();
    expect(screen.queryByRole("button", { name: "刷新 DNS 缓存…" })).toBeNull();
    expect(screen.getByText("等待探测")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始 Ping" })).toBeEnabled();
    mocks.read.mockResolvedValueOnce(fullReport);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    });
    expect(within(overview).getByRole("status")).toHaveTextContent("已读取");
    expect(screen.queryByText("首次读取失败")).toBeNull();
    expect(screen.getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
  });

  it("整体读取失败保留旧报告并在概览下方就地报错", async () => {
    await loadReport();
    mocks.read.mockRejectedValueOnce(new Error("snapshot denied"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("读取失败：");
    expect(alert).toHaveTextContent("snapshot denied");
    expect(alert).toHaveTextContent("已保留上次读取结果");
    const overview = screen.getByRole("region", { name: "诊断概览" });
    expect(within(overview).getByRole("status")).toHaveTextContent("已读取");
    expect(screen.getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
    expect(within(overview).getByText("3 / 4 已连接")).toBeInTheDocument();
    expect(screen.queryByText("诊断状态读取失败")).toBeNull();
    expect(within(overview).getByRole("button", { name: "复制诊断结果" })).toBeEnabled();
    expect(within(overview).getByRole("button", { name: "重新读取" })).toBeEnabled();
  });

  it("有旧报告时重新读取显示进度并禁用复制，成功后替换旧数据", async () => {
    await loadReport();
    let resolveRead!: (value: NetworkDiagnostics) => void;
    mocks.read.mockReturnValueOnce(
      new Promise<NetworkDiagnostics>((resolve) => {
        resolveRead = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    const overview = screen.getByRole("region", { name: "诊断概览" });
    expect(within(overview).getByRole("status")).toHaveTextContent("读取中…");
    expect(within(overview).getByRole("button", { name: "读取中…" })).toBeDisabled();
    expect(within(overview).getByRole("button", { name: "复制诊断结果" })).toBeDisabled();
    expect(screen.getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
    expect(screen.getByText("共 12 条有效路由")).toBeInTheDocument();
    const updated: NetworkDiagnostics = {
      ...fullReport,
      adapters: {
        data: [
          { name: "WLAN 新", status: "Up", description: "Updated adapter", addresses: ["192.168.50.2/24"] },
          { name: "以太网", status: "Down", description: "Realtek", addresses: [] },
        ],
        error: null,
      },
    };
    await act(async () => resolveRead(updated));
    expect(within(overview).getByRole("status")).toHaveTextContent("已读取");
    expect(within(overview).getByText("1 / 2 已连接")).toBeInTheDocument();
    expect(screen.getByText("WLAN 新")).toBeInTheDocument();
    expect(screen.queryByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeNull();
  });
});

describe("NetworkDiagnosticsPanel partial failures", () => {
  it("单个分段失败只在对应卡片报错，概览显示失败项与 warning 值，其它数据和探测仍可用", async () => {
    const partial = reportWith({ proxy: { data: null, error: "proxy service unavailable" } });
    await loadReport(partial, "部分信息读取失败");
    const overview = screen.getByRole("region", { name: "诊断概览" });
    expect(within(overview).getByRole("status")).toHaveTextContent("部分信息读取失败");
    expect(within(overview).getByRole("status")).toHaveTextContent("1 项失败");
    const proxyMetric = within(overview).getByText("用户代理").parentElement;
    expect(proxyMetric).toHaveTextContent("—");
    expect(within(overview).getByText("—")).toHaveClass("text-warning");
    expect(within(overview).getByText("3 / 4 已连接")).toBeInTheDocument();
    expect(within(overview).getByText("3 条")).toBeInTheDocument();
    expect(within(overview).getByText("2 组")).toBeInTheDocument();
    expect(within(overview).getByRole("button", { name: "复制诊断结果" })).toBeEnabled();
    const proxy = screen.getByRole("region", { name: "当前用户代理" });
    expect(within(proxy).getByRole("alert")).toHaveTextContent("读取失败：");
    expect(within(proxy).getByRole("alert")).toHaveTextContent("proxy service unavailable");
    expect(within(proxy).queryByText("手动代理")).toBeNull();
    expect(screen.getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
    expect(screen.getByText("192.168.31.1 · 223.5.5.5")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "默认路由" })).toBeInTheDocument();
    selectKind("DNS 解析");
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "valid.test" } });
    mocks.probe.mockResolvedValueOnce(dnsSuccessFor("valid.test"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    expect(screen.getByText("已解析")).toBeInTheDocument();
  });

  it("路由段失败时不显示路由内容并保留错误，恢复读取后重新可用", async () => {
    await loadReport(reportWith({ routes: { data: null, error: "route denied" } }), "部分信息读取失败");
    const overview = screen.getByRole("region", { name: "诊断概览" });
    expect(within(overview).getByRole("status")).toHaveTextContent("部分信息读取失败");
    expect(within(overview).getByRole("status")).toHaveTextContent("1 项失败");
    expect(within(overview).getByText("默认路由").parentElement).toHaveTextContent("—");
    expect(within(overview).getByText("—")).toHaveClass("text-warning");
    const routes = screen.getByRole("region", { name: "默认路由" });
    expect(within(routes).getByRole("alert")).toHaveTextContent("route denied");
    expect(within(routes).queryByRole("button", { name: "查看完整路由表" })).toBeNull();
    expect(within(routes).queryByText("共 12 条有效路由")).toBeNull();
    expect(within(routes).queryByText("0.0.0.0/0")).toBeNull();
    expect(screen.getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
    expect(screen.getByText("192.168.31.1 · 223.5.5.5")).toBeInTheDocument();
    mocks.read.mockResolvedValueOnce(fullReport);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    });
    expect(within(overview).getByRole("status")).toHaveTextContent("已读取");
    expect(within(routes).queryByText("route denied")).toBeNull();
    expect(within(routes).getByRole("button", { name: "查看完整路由表" })).toBeEnabled();
    expect(within(routes).getAllByText("0.0.0.0/0")).toHaveLength(2);
  });
});

describe("target probes", () => {
  it("ICMP 请求不携带 port，应答结果展示平均往返、丢包率与四次回显柱", async () => {
    render(<NetworkDiagnosticsPanel />);
    const probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(screen.getByRole("radio", { name: "ICMP Ping" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "DNS 解析" })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByLabelText("TCP 端口")).toBeNull();
    expect(within(probe).getByText("含域名解析")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: " 223.5.5.5 " } });
    expect(screen.getByLabelText("目标 IP 或域名")).toHaveValue(" 223.5.5.5 ");
    mocks.probe.mockResolvedValueOnce(icmpSuccessFor("223.5.5.5"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(mocks.probe.mock.calls[0][0]).toEqual({ kind: "icmp", host: "223.5.5.5", timeoutMs: 3000 });
    expect(Object.keys(mocks.probe.mock.calls[0][0])).not.toContain("port");
    expect(within(probe).getByText("可达")).toBeInTheDocument();
    expect(within(probe).getByText("223.5.5.5")).toBeInTheDocument();
    expect(within(probe).getByText(`ICMP · 4 次回显 · ${clock(ICMP_TIME)}`)).toBeInTheDocument();
    expect(within(probe).getByText("21 ms")).toBeInTheDocument();
    expect(within(probe).getByText("平均往返时间")).toBeInTheDocument();
    expect(within(probe).getByText("0%")).toBeInTheDocument();
    expect(within(probe).getByText("最小往返")).toBeInTheDocument();
    expect(within(probe).getByText("19 ms")).toBeInTheDocument();
    expect(within(probe).getByText("最大往返")).toBeInTheDocument();
    expect(within(probe).getByText("23 ms")).toBeInTheDocument();
    const bars = Array.from(probe.querySelectorAll<HTMLElement>("[data-echo-bar]"));
    expect(bars).toHaveLength(4);
    expect(bars.map((bar) => bar.style.height)).toEqual(["87%", "91%", "83%", "100%"]);
    expect(bars.every((bar) => bar.className.includes("bg-primary"))).toBe(true);
    expect(probe.querySelectorAll("[data-echo-placeholder]")).toHaveLength(0);
  });

  it("ICMP 多目标时紧凑列出每个地址的应答数与平均延迟", async () => {
    render(<NetworkDiagnosticsPanel />);
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "multi.test" } });
    mocks.probe.mockResolvedValueOnce(icmpMultiTargetFor("multi.test"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    });
    const probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("可达")).toBeInTheDocument();
    expect(within(probe).getByText(`ICMP · 8 次回显 · ${clock(ICMP_TIME)}`)).toBeInTheDocument();
    expect(within(probe).getByText("20 ms")).toBeInTheDocument();
    expect(within(probe).getByText("12.5%")).toBeInTheDocument();
    expect(within(probe).getByText("10 ms")).toBeInTheDocument();
    expect(within(probe).getByText("32 ms")).toBeInTheDocument();
    expect(within(probe).getByText("192.0.2.1")).toBeInTheDocument();
    expect(within(probe).getByText("192.0.2.2")).toBeInTheDocument();
    expect(within(probe).getByText("4/4 · 平均 12 ms")).toBeInTheDocument();
    expect(within(probe).getByText("3/4 · 平均 31 ms")).toBeInTheDocument();
    expect(probe.querySelectorAll("[data-echo-bar]")).toHaveLength(7);
  });

  it("ICMP 无应答显示 warning 丢包率与四个空心回显位，改用 TCP 保留 host 并标注过期", async () => {
    render(<NetworkDiagnosticsPanel />);
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "203.0.113.42" } });
    mocks.probe.mockResolvedValueOnce(icmpNoAnswerFor("203.0.113.42"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    });
    const probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("无应答")).toBeInTheDocument();
    expect(within(probe).queryByText("可达")).toBeNull();
    const loss = within(probe).getByText("100 %");
    expect(loss).toHaveClass("text-warning");
    expect(within(probe).getByText("丢包率")).toBeInTheDocument();
    expect(probe.querySelectorAll("[data-echo-placeholder]")).toHaveLength(4);
    expect(probe.querySelectorAll("[data-echo-bar]")).toHaveLength(0);
    expect(within(probe).getByText("已发送")).toBeInTheDocument();
    expect(within(probe).getByText("4 次")).toBeInTheDocument();
    expect(within(probe).getByText("已应答")).toBeInTheDocument();
    expect(within(probe).getByText("0 次")).toBeInTheDocument();
    expect(within(probe).getByText("平均往返")).toBeInTheDocument();
    expect(within(probe).getByText("—")).toBeInTheDocument();
    fireEvent.click(within(probe).getByRole("button", { name: "改用 TCP 连接" }));
    expect(screen.getByRole("radio", { name: "TCP 连接" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("TCP 端口")).toBeInTheDocument();
    expect(screen.getByLabelText("目标 IP 或域名")).toHaveValue("203.0.113.42");
    expect(screen.getByRole("button", { name: "开始连接" })).toBeEnabled();
    expect(within(probe).getByText("输入已更改 · 显示上次结果")).toBeInTheDocument();
    expect(within(probe).getByText("无应答")).toBeInTheDocument();
    expect(screen.queryByText("含域名解析")).toBeNull();
    expect(mocks.probe).toHaveBeenCalledTimes(1);
  });

  it("ICMP 执行失败显示探测失败与原因，不伪装成无应答", async () => {
    render(<NetworkDiagnosticsPanel />);
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "203.0.113.42" } });
    const failure = icmpNoAnswerFor("203.0.113.42");
    failure.status = "failed";
    failure.message = "未收到 ICMP 回显回复；全部回显请求均失败";
    failure.icmp = {
      sent: 4,
      received: 0,
      minMs: null,
      avgMs: null,
      maxMs: null,
      targets: [
        {
          address: "203.0.113.42",
          sent: 4,
          received: 0,
          minMs: null,
          avgMs: null,
          maxMs: null,
          replies: [1, 2, 3, 4].map((seq) => ({
            seq,
            rttMs: null,
            status: "failed",
            error: "ICMP 请求被拒绝（访问被拒绝，错误码 5）",
          })),
        },
      ],
    };
    mocks.probe.mockResolvedValueOnce(failure);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    });
    const probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("探测失败")).toHaveClass("text-destructive");
    expect(within(probe).queryByText("无应答")).toBeNull();
    expect(within(probe).queryByText("100 %")).toBeNull();
    expect(within(probe).getByText("未收到 ICMP 回显回复；全部回显请求均失败")).toBeInTheDocument();
    expect(within(probe).getAllByText("ICMP 请求被拒绝（访问被拒绝，错误码 5）")).toHaveLength(1);
  });

  it("ICMP 预算耗尽未发送任何回显时显示未发送和空读数，不声称丢包 100%", async () => {
    render(<NetworkDiagnosticsPanel />);
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "203.0.113.42" } });
    const exhausted = icmpNoAnswerFor("203.0.113.42");
    exhausted.message = "探测达到总超时，未发送 ICMP 回显请求";
    exhausted.icmp = {
      sent: 0,
      received: 0,
      minMs: null,
      avgMs: null,
      maxMs: null,
      targets: [{ address: "203.0.113.42", sent: 0, received: 0, minMs: null, avgMs: null, maxMs: null, replies: [] }],
    };
    mocks.probe.mockResolvedValueOnce(exhausted);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    });
    const probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("未发送")).toBeInTheDocument();
    expect(within(probe).queryByText("无应答")).toBeNull();
    expect(within(probe).queryByText("100 %")).toBeNull();
    expect(within(probe).getByText("ICMP · 0 次回显 · " + clock(ICMP_TIME))).toBeInTheDocument();
    expect(within(probe).getByText("丢包率")).toBeInTheDocument();
    expect(within(probe).getAllByText("—")).toHaveLength(2);
    expect(within(probe).getAllByText("0 次")).toHaveLength(2);
  });

  it("校验目标、超时与 TCP 端口，切换类型清空错误且不发送无效请求", async () => {
    render(<NetworkDiagnosticsPanel />);
    const host = screen.getByLabelText("目标 IP 或域名");
    const timeout = screen.getByLabelText("总超时");
    fireEvent.change(host, { target: { value: "https://invalid.test/path" } });
    fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("请输入 IP 或域名，不含协议、路径或空白。");
    fireEvent.change(host, { target: { value: "invalid host.test" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("不含协议、路径或空白");
    fireEvent.change(host, { target: { value: "例子.测试" } });
    fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("ASCII");
    fireEvent.change(host, { target: { value: "valid.test" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(timeout, { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("超时必须在 250–10,000 毫秒之间。");
    fireEvent.change(timeout, { target: { value: "3000.5" } });
    fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    expect(mocks.probe).not.toHaveBeenCalled();
    fireEvent.change(timeout, { target: { value: "3000" } });
    selectKind("DNS 解析");
    expect(screen.getByRole("radio", { name: "DNS 解析" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "开始解析" })).toBeEnabled();
    expect(screen.queryByText("含域名解析")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    mocks.probe.mockResolvedValueOnce(dnsSuccessFor("valid.test"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(mocks.probe.mock.calls[0][0]).toEqual({ kind: "dns", host: "valid.test", timeoutMs: 3000 });
    expect(Object.keys(mocks.probe.mock.calls[0][0])).not.toContain("port");
    fireEvent.change(host, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请输入 IP 或域名");
    selectKind("TCP 连接");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("TCP 端口")).toBeInTheDocument();
    fireEvent.change(host, { target: { value: "127.0.0.1" } });
    fireEvent.click(screen.getByRole("button", { name: "开始连接" }));
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("TCP 端口必须在 1–65535 之间。");
    fireEvent.change(screen.getByLabelText("TCP 端口"), { target: { value: "70000" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "开始连接" }));
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("TCP 端口必须在 1–65535 之间。");
  });

  it("DNS 与 TCP 成功结果按类型呈现，运行中禁用输入并防重复提交", async () => {
    render(<NetworkDiagnosticsPanel />);
    selectKind("DNS 解析");
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "valid.test" } });
    fireEvent.change(screen.getByLabelText("总超时"), { target: { value: "5000" } });
    mocks.probe.mockResolvedValueOnce(dnsSuccessFor("valid.test", 5000));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    expect(mocks.probe.mock.calls[0][0]).toEqual({ kind: "dns", host: "valid.test", timeoutMs: 5000 });
    let probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("已解析")).toBeInTheDocument();
    expect(within(probe).getByText("valid.test")).toBeInTheDocument();
    expect(within(probe).getByText(`系统 DNS · ${clock(PROBE_TIME)}`)).toBeInTheDocument();
    expect(within(probe).getByText("4 ms")).toBeInTheDocument();
    expect(within(probe).getByText("解析耗时")).toBeInTheDocument();
    expect(within(probe).getByText("192.0.2.1")).toBeInTheDocument();
    expect(within(probe).getByText("192.0.2.2")).toBeInTheDocument();
    selectKind("TCP 连接");
    expect(within(probe).getByText("输入已更改 · 显示上次结果")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "127.0.0.1" } });
    fireEvent.change(screen.getByLabelText("总超时"), { target: { value: "3000" } });
    fireEvent.change(screen.getByLabelText("TCP 端口"), { target: { value: "443" } });
    let resolveProbe!: (value: NetworkProbeResult) => void;
    mocks.probe.mockReturnValueOnce(
      new Promise<NetworkProbeResult>((resolve) => {
        resolveProbe = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "开始连接" }));
    expect(mocks.probe).toHaveBeenCalledTimes(2);
    expect(mocks.probe.mock.calls[1][0]).toEqual({ kind: "tcp", host: "127.0.0.1", port: 443, timeoutMs: 3000 });
    expect(screen.getByLabelText("目标 IP 或域名")).toBeDisabled();
    expect(screen.getByLabelText("TCP 端口")).toBeDisabled();
    expect(screen.getByLabelText("总超时")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "DNS 解析" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "连接中…" })).toBeDisabled();
    probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("正在连接端口")).toBeInTheDocument();
    expect(within(probe).getByText("127.0.0.1:443 · 总超时 3000 ms")).toBeInTheDocument();
    expect(within(probe).queryByText("已解析")).toBeNull();
    fireEvent.submit(screen.getByLabelText("TCP 端口").closest("form")!);
    expect(mocks.probe).toHaveBeenCalledTimes(2);
    await act(async () => resolveProbe(tcpSuccessFor("127.0.0.1", 443)));
    probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("端口可达")).toBeInTheDocument();
    expect(within(probe).getByText("127.0.0.1:443")).toBeInTheDocument();
    expect(within(probe).getByText(`端口 443 · ${clock(PROBE_TIME)}`)).toBeInTheDocument();
    expect(within(probe).getByText("12 ms")).toBeInTheDocument();
    expect(within(probe).getByText("连接耗时")).toBeInTheDocument();
    expect(within(probe).queryByText("已解析")).toBeNull();
    expect(within(probe).queryByText("输入已更改 · 显示上次结果")).toBeNull();
  });

  it("DNS 与 TCP 失败和超时显示对应 Badge、耗时、message 与每地址尝试，保留原错误信息", async () => {
    render(<NetworkDiagnosticsPanel />);
    selectKind("DNS 解析");
    const host = screen.getByLabelText("目标 IP 或域名");
    fireEvent.change(host, { target: { value: "missing.test" } });
    mocks.probe.mockResolvedValueOnce(dnsFailureFor("missing.test"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    let probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("解析失败")).toHaveClass("text-destructive");
    expect(within(probe).queryByText("已解析")).toBeNull();
    expect(within(probe).queryByText("可达")).toBeNull();
    expect(within(probe).getByText("missing.test")).toBeInTheDocument();
    expect(within(probe).getByText(`系统 DNS · ${clock(PROBE_TIME)}`)).toBeInTheDocument();
    expect(within(probe).getByText("8 ms")).toBeInTheDocument();
    expect(within(probe).getByText("耗时")).toBeInTheDocument();
    expect(within(probe).getByText("DNS 解析失败：mock name missing")).toBeInTheDocument();
    mocks.probe.mockRejectedValueOnce(new Error("bridge unavailable"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("bridge unavailable");
    expect(screen.getByRole("alert")).not.toHaveTextContent("下方保留");
    expect(within(probe).getByText("解析失败")).toBeInTheDocument();
    selectKind("TCP 连接");
    fireEvent.change(host, { target: { value: "192.0.2.10" } });
    fireEvent.change(screen.getByLabelText("TCP 端口"), { target: { value: "8443" } });
    mocks.probe.mockResolvedValueOnce(tcpFailureFor("192.0.2.10", 8443));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始连接" }));
    });
    probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("连接失败")).toHaveClass("text-destructive");
    expect(within(probe).queryByText("端口可达")).toBeNull();
    expect(within(probe).getAllByText("192.0.2.10:8443")).toHaveLength(2);
    expect(within(probe).getByText(`端口 8443 · ${clock(PROBE_TIME)}`)).toBeInTheDocument();
    expect(within(probe).getByText("3000 ms")).toBeInTheDocument();
    expect(within(probe).getByText("指定目标的 TCP 连接均未成功")).toBeInTheDocument();
    expect(within(probe).getByText(/connection refused/)).toBeInTheDocument();
    expect(within(probe).getByText("192.0.2.10:8444")).toBeInTheDocument();
    expect(within(probe).getByText(/连接超时/)).toBeInTheDocument();
    selectKind("DNS 解析");
    fireEvent.change(host, { target: { value: "slow.test" } });
    mocks.probe.mockResolvedValueOnce({
      ...dnsFailureFor("slow.test"),
      status: "timeout",
      elapsedMs: 3000,
      message: "DNS 解析超时，未发起 TCP 连接",
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).getByText("超时")).toHaveClass("text-warning");
    expect(within(probe).queryByText("解析失败")).toBeNull();
    expect(within(probe).getByText("DNS 解析超时，未发起 TCP 连接")).toBeInTheDocument();
  });

  it("输入或类型变化使当前结果过期并显示提示，匹配后移除", async () => {
    render(<NetworkDiagnosticsPanel />);
    selectKind("DNS 解析");
    const host = screen.getByLabelText("目标 IP 或域名");
    const timeout = screen.getByLabelText("总超时");
    fireEvent.change(host, { target: { value: "valid.test" } });
    mocks.probe.mockResolvedValueOnce(dnsSuccessFor("valid.test"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始解析" }));
    });
    const probe = screen.getByRole("region", { name: "指定目标探测" });
    expect(within(probe).queryByText("输入已更改 · 显示上次结果")).toBeNull();
    fireEvent.change(host, { target: { value: "other.test" } });
    expect(within(probe).getByText("输入已更改 · 显示上次结果")).toBeInTheDocument();
    expect(within(probe).getByText("已解析")).toBeInTheDocument();
    expect(within(probe).getByText("valid.test")).toBeInTheDocument();
    fireEvent.change(host, { target: { value: "valid.test" } });
    expect(within(probe).queryByText("输入已更改 · 显示上次结果")).toBeNull();
    fireEvent.change(timeout, { target: { value: "4000" } });
    expect(within(probe).getByText("输入已更改 · 显示上次结果")).toBeInTheDocument();
    fireEvent.change(timeout, { target: { value: "3000" } });
    expect(within(probe).queryByText("输入已更改 · 显示上次结果")).toBeNull();
    selectKind("TCP 连接");
    expect(within(probe).getByText("输入已更改 · 显示上次结果")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("TCP 端口"), { target: { value: "443" } });
    expect(within(probe).getByText("输入已更改 · 显示上次结果")).toBeInTheDocument();
    selectKind("DNS 解析");
    expect(within(probe).queryByText("输入已更改 · 显示上次结果")).toBeNull();
    expect(mocks.probe).toHaveBeenCalledTimes(1);
  });
});

describe("full route table", () => {
  it("在默认路由卡内展开与收起，展示计数、共享表格滚动区、默认行强调与长网卡截断", async () => {
    await loadReport();
    const routes = screen.getByRole("region", { name: "默认路由" });
    expect(within(routes).getByText("共 12 条有效路由")).toBeInTheDocument();
    expect(within(routes).queryByText("有效路由")).toBeNull();
    const toggle = within(routes).getByRole("button", { name: "查看完整路由表" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    const collapse = within(routes).getByRole("button", { name: "收起完整路由表" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(within(routes).getByText("有效路由")).toBeInTheDocument();
    expect(within(routes).getByText("匹配 12 / 12 条 · 显示前 8 条，可滚动")).toBeInTheDocument();
    expect(within(routes).queryByText("共 12 条有效路由")).toBeNull();
    const tableRegion = within(routes).getByRole("region", { name: "有效路由表，可键盘滚动" });
    expect(tableRegion).toHaveAttribute("tabindex", "0");
    expect(tableRegion).toHaveClass("focus-windows");
    expect(tableRegion).toHaveClass("max-h-72");
    for (const header of ["目标前缀", "下一跳", "网卡", "跃点"]) {
      expect(within(tableRegion).getByRole("columnheader", { name: header })).toBeInTheDocument();
    }
    expect(tableRegion.querySelectorAll("tbody tr")).toHaveLength(8);
    const defaultRows = Array.from(tableRegion.querySelectorAll<HTMLTableRowElement>("tr[data-default-route=true]"));
    expect(defaultRows).toHaveLength(3);
    expect(defaultRows[0].className).toContain("bg-primary");
    expect(defaultRows[0].querySelector("span.rounded-full")).not.toBeNull();
    expect(
      tableRegion.querySelectorAll("tr[data-default-route=true] td:first-child span.rounded-full.bg-primary"),
    ).toHaveLength(3);
    expect(within(tableRegion).getAllByText("直连").length).toBeGreaterThanOrEqual(4);
    expect(within(tableRegion).queryByText("0.0.0.0")).toBeNull();
    expect(within(tableRegion).getByText("10.12.4.0/24")).toBeInTheDocument();
    expect(within(tableRegion).getByText("::/0")).toBeInTheDocument();
    const loopback = within(tableRegion).getAllByText("Loopback Pseudo-Interface 1");
    expect(loopback).toHaveLength(2);
    for (const name of loopback) {
      expect(name).toHaveClass("truncate");
      expect(name).toHaveAttribute("title", "Loopback Pseudo-Interface 1");
    }
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.probe).not.toHaveBeenCalled();
    expect(mocks.flush).not.toHaveBeenCalled();
    fireEvent.click(collapse);
    expect(within(routes).queryByText("有效路由")).toBeNull();
    expect(within(routes).queryByRole("region", { name: "有效路由表，可键盘滚动" })).toBeNull();
    expect(within(routes).getByText("共 12 条有效路由")).toBeInTheDocument();
    expect(within(routes).getByRole("button", { name: "查看完整路由表" })).toHaveAttribute("aria-expanded", "false");
  });

  it("筛选按目标前缀、下一跳/直连、接口与 family 过滤，空结果紧凑提示，收起会清空筛选", async () => {
    await loadReport();
    const routes = screen.getByRole("region", { name: "默认路由" });
    fireEvent.click(within(routes).getByRole("button", { name: "查看完整路由表" }));
    const search = () => within(routes).getByLabelText("筛选有效路由");
    const rows = () =>
      within(routes).queryByRole("region", { name: "有效路由表，可键盘滚动" })?.querySelectorAll("tbody tr") ?? [];
    fireEvent.change(search(), { target: { value: "直连" } });
    expect(within(routes).getByText("匹配 6 / 12 条")).toBeInTheDocument();
    expect(within(routes).queryByText(/显示前 8 条/)).toBeNull();
    expect(rows()).toHaveLength(6);
    for (const row of Array.from(rows())) expect(row.textContent).toContain("直连");
    fireEvent.change(search(), { target: { value: "ipv6" } });
    expect(within(routes).getByText("匹配 3 / 12 条")).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
    const tableRegion = within(routes).getByRole("region", { name: "有效路由表，可键盘滚动" });
    expect(within(tableRegion).getByText("::/0")).toBeInTheDocument();
    expect(within(tableRegion).getByText("fe80::/64")).toBeInTheDocument();
    expect(within(tableRegion).getByText("ff00::/8")).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: "V6" } });
    expect(within(routes).getByText("匹配 3 / 12 条")).toBeInTheDocument();
    fireEvent.change(search(), { target: { value: "WLAN" } });
    expect(within(routes).getByText("匹配 5 / 12 条")).toBeInTheDocument();
    expect(rows()).toHaveLength(5);
    fireEvent.change(search(), { target: { value: "192.168.31.1" } });
    expect(within(routes).getByText("匹配 2 / 12 条")).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    fireEvent.change(search(), { target: { value: "10.12.4.1" } });
    expect(within(routes).getByText("匹配 1 / 12 条")).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("以太网");
    fireEvent.change(search(), { target: { value: " ::/0 " } });
    expect(within(routes).getByText("匹配 1 / 12 条")).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("::/0");
    fireEvent.change(search(), { target: { value: "no-such-route" } });
    expect(within(routes).getByText("匹配 0 / 12 条")).toBeInTheDocument();
    expect(within(routes).getByText("没有符合条件的路由")).toBeInTheDocument();
    expect(within(routes).queryByRole("region", { name: "有效路由表，可键盘滚动" })).toBeNull();
    fireEvent.change(search(), { target: { value: "" } });
    expect(within(routes).getByText("匹配 12 / 12 条 · 显示前 8 条，可滚动")).toBeInTheDocument();
    expect(rows()).toHaveLength(8);
    expect(within(routes).queryByText("没有符合条件的路由")).toBeNull();
    fireEvent.change(search(), { target: { value: "直连" } });
    expect(rows()).toHaveLength(6);
    fireEvent.click(within(routes).getByRole("button", { name: "收起完整路由表" }));
    fireEvent.click(within(routes).getByRole("button", { name: "查看完整路由表" }));
    expect(search()).toHaveValue("");
    expect(within(routes).getByText("匹配 12 / 12 条 · 显示前 8 条，可滚动")).toBeInTheDocument();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.probe).not.toHaveBeenCalled();
  });
});

describe("DNS cache refresh dialog", () => {
  it("取消不调用刷新；确认后弹窗保持打开、按钮忙碌且 Escape 无效，成功后显示刷新状态再关闭", async () => {
    await loadReport();
    const dns = screen.getByRole("region", { name: "DNS 与缓存" });
    fireEvent.click(within(dns).getByRole("button", { name: "刷新 DNS 缓存…" }));
    let dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("heading", { name: "刷新 DNS 缓存？" })).toBeInTheDocument();
    expect(within(dialog).getByText("清理本机 DNS 解析缓存；下一次域名解析会重新向 DNS 查询。")).toBeInTheDocument();
    expect(within(dialog).getByText("会清理")).toBeInTheDocument();
    expect(within(dialog).getByText("本机 DNS 解析缓存")).toBeInTheDocument();
    expect(within(dialog).getByText("不会修改")).toBeInTheDocument();
    expect(within(dialog).getByText("DNS 服务器、hosts、系统代理或已经建立的连接")).toBeInTheDocument();
    expect(mocks.flush).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.flush).not.toHaveBeenCalled();
    expect(screen.queryByText(/已请求刷新/)).toBeNull();
    fireEvent.click(within(dns).getByRole("button", { name: "刷新 DNS 缓存…" }));
    dialog = await screen.findByRole("alertdialog");
    let resolveFlush!: () => void;
    mocks.flush.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveFlush = resolve;
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "刷新 DNS 缓存" }));
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(mocks.flush.mock.calls[0]).toEqual([]);
    const busy = within(dialog).getByRole("button", { name: "正在刷新…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "取消" })).toBeDisabled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(busy);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/已请求刷新/)).toBeNull();
    await act(async () => resolveFlush());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    const success = within(dns).getByText(/^已请求刷新 · \d{2}:\d{2}:\d{2}$/);
    expect(success).toHaveClass("text-success");
    expect(within(dns).getByText("192.168.31.1 · 223.5.5.5")).toBeInTheDocument();
    expect(screen.getByText("Intel(R) Wi-Fi 6E AX211 160MHz")).toBeInTheDocument();
    expect(screen.getByText("192.168.31.1 · 223.5.5.5")).toBeInTheDocument();
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });

  it("刷新失败保留弹窗并在弹窗内显示错误，可就地重试且不报告成功", async () => {
    await loadReport();
    const dns = screen.getByRole("region", { name: "DNS 与缓存" });
    fireEvent.click(within(dns).getByRole("button", { name: "刷新 DNS 缓存…" }));
    const dialog = await screen.findByRole("alertdialog");
    mocks.flush.mockRejectedValueOnce(new Error("flush denied"));
    fireEvent.click(within(dialog).getByRole("button", { name: "刷新 DNS 缓存" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("flush denied"));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("刷新失败：");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "刷新 DNS 缓存" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: "取消" })).toBeEnabled();
    expect(screen.queryByText(/已请求刷新/)).toBeNull();
    expect(within(dns).getByText("192.168.31.1 · 223.5.5.5")).toBeInTheDocument();
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    mocks.flush.mockResolvedValueOnce(undefined);
    fireEvent.click(within(dialog).getByRole("button", { name: "刷新 DNS 缓存" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.flush).toHaveBeenCalledTimes(2);
    expect(within(dns).getByText(/^已请求刷新 · \d{2}:\d{2}:\d{2}$/)).toHaveClass("text-success");
    expect(mocks.read).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dns).getByRole("button", { name: "刷新 DNS 缓存…" }));
    const retryDialog = await screen.findByRole("alertdialog");
    mocks.flush.mockRejectedValueOnce(new Error("flush failed again"));
    fireEvent.click(within(retryDialog).getByRole("button", { name: "刷新 DNS 缓存" }));
    await waitFor(() => expect(within(retryDialog).getByRole("alert")).toHaveTextContent("flush failed again"));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.queryByText(/已请求刷新/)).toBeNull();
    fireEvent.click(within(retryDialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByText(/已请求刷新/)).toBeNull();
  });
});

describe("copying diagnostics", () => {
  it("复制报告与最近一次探测结果，包含完整路由表与 ICMP 汇总", async () => {
    await loadReport();
    fireEvent.click(screen.getByRole("button", { name: "复制诊断结果" }));
    expect(mocks.copy).toHaveBeenCalledTimes(1);
    const first = mocks.copy.mock.calls[0][0] as string;
    expect(mocks.copy.mock.calls[0][1]).toEqual({ successMessage: "诊断结果已复制" });
    expect(first).toContain("网络诊断 · " + REPORT_TIME);
    expect(first).toContain("概览：网卡 3 / 4 已连接 · 默认路由 3 条 · DNS 2 组 · 用户代理 未启用");
    expect(first).toContain("[v6] ::/0");
    expect(first).toContain("直连");
    expect(first).toContain("Loopback Pseudo-Interface 1");
    expect(first).toContain("默认路由");
    expect(first).not.toContain("指定目标探测");
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "223.5.5.5" } });
    mocks.probe.mockResolvedValueOnce(icmpNoAnswerFor("223.5.5.5"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    });
    fireEvent.click(screen.getByRole("button", { name: "复制诊断结果" }));
    expect(mocks.copy).toHaveBeenCalledTimes(2);
    const second = mocks.copy.mock.calls[1][0] as string;
    expect(second).toContain("指定目标探测 · " + ICMP_TIME);
    expect(second).toContain("ICMP 223.5.5.5 · 4 次回显 · 0 次应答 · 丢包率 100%");
    expect(second).toBe(formatDiagnostics(fullReport, icmpNoAnswerFor("223.5.5.5")));
  });
});

describe("unmount safety", () => {
  it("卸载后忽略迟到的读取与探测响应", async () => {
    let resolveRead!: (value: NetworkDiagnostics) => void;
    let resolveProbe!: (value: NetworkProbeResult) => void;
    const view = render(<NetworkDiagnosticsPanel />);
    fireEvent.change(screen.getByLabelText("目标 IP 或域名"), { target: { value: "valid.test" } });
    mocks.probe.mockReturnValueOnce(
      new Promise<NetworkProbeResult>((resolve) => {
        resolveProbe = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "开始 Ping" }));
    mocks.read.mockReturnValueOnce(
      new Promise<NetworkDiagnostics>((resolve) => {
        resolveRead = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "读取诊断状态" }));
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => {
      resolveRead(fullReport);
      resolveProbe(icmpSuccessFor("valid.test"));
    });
    expect(mocks.probe).toHaveBeenCalledTimes(1);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("已读取")).toBeNull();
    expect(screen.queryByText("可达")).toBeNull();
  });
});

describe("PortMonitorPanel", () => {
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

  it("provides a keyboard scroll region for port monitor change history", async () => {
    vi.useFakeTimers();
    mocks.capture.mockResolvedValueOnce({ captured_at: "2026-09-08T00:00:00Z", listeners: [] }).mockResolvedValueOnce({
      captured_at: "2026-09-08T00:00:05Z",
      listeners: [
        {
          pid: 1234,
          port: 5173,
          process_name: "node",
          address: "127.0.0.1",
          owner_id: null,
          executable_path: null,
          protocol: "TCP",
        },
      ],
    });
    render(<PortMonitorPanel />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "开始监测" })));
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    const history = screen.getByRole("region", { name: "端口变化记录，可键盘滚动" });
    expect(history).toHaveAttribute("tabindex", "0");
    expect(history).toHaveClass("focus-windows");
    expect(history.querySelector("ol")).toHaveTextContent("新增监听 · TCP 127.0.0.1:5173");
  });
});
