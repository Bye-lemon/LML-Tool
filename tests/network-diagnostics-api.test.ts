import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  flushDnsCache,
  formatDiagnostics,
  pingSentCount,
  readNetworkDiagnostics,
  runNetworkProbe,
  type NetworkDiagnostics,
  type NetworkProbeResult,
  type NetworkRoute,
} from "@/lib/network-diagnostics-api";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const ROUTES: NetworkRoute[] = [
  {
    interface: "以太网",
    destination: "0.0.0.0/0",
    next_hop: "10.12.4.1",
    metric: 25,
    family: "ipv4",
    on_link: false,
    is_default: true,
  },
  {
    interface: "WLAN",
    destination: "::/0",
    next_hop: "fe80::1",
    metric: 50,
    family: "ipv6",
    on_link: false,
    is_default: true,
  },
  {
    interface: "以太网",
    destination: "10.12.4.0/24",
    next_hop: "",
    metric: 281,
    family: "ipv4",
    on_link: true,
    is_default: false,
  },
  {
    interface: "Loopback Pseudo-Interface 1",
    destination: "fe80::/64",
    next_hop: "",
    metric: 266,
    family: "ipv6",
    on_link: true,
    is_default: false,
  },
  {
    interface: "WLAN",
    destination: "192.168.31.0/24",
    next_hop: "0.0.0.0",
    metric: 75,
    family: "ipv4",
    on_link: true,
    is_default: false,
  },
];

const REPORT: NetworkDiagnostics = {
  captured_at: "2026-09-08T06:07:08.000Z",
  adapters: {
    data: [
      {
        name: "WLAN",
        status: "Up",
        description: "Intel(R) Wi-Fi 6E AX211 160MHz",
        addresses: ["192.168.1.2/24", "fe80::1/64"],
      },
      { name: "以太网", status: "Down", description: "Realtek PCIe 2.5GbE", addresses: [] },
    ],
    error: null,
  },
  routes: { data: ROUTES, error: null },
  dns: { data: [{ interface: "WLAN", servers: ["192.168.31.1", "223.5.5.5"] }], error: null },
  proxy: {
    data: {
      enabled: true,
      server: "127.0.0.1:7890",
      bypass: "<local>;*.lan",
      pac_url: "http://pac.test/proxy.pac",
      use_setup_script: true,
      auto_detect: false,
    },
    error: null,
  },
};

function icmpProbe(overrides: Partial<NetworkProbeResult> = {}): NetworkProbeResult {
  return {
    request: { kind: "icmp", host: "223.5.5.5", timeoutMs: 3000 },
    capturedAt: "2026-09-08T06:09:10.000Z",
    elapsedMs: 1012,
    status: "success",
    addresses: ["223.5.5.5"],
    addressesTruncated: false,
    attempts: [],
    message: "4 个回显请求全部收到应答",
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("network diagnostics IPC", () => {
  it("flushDnsCache invokes flush_dns_cache without arguments", async () => {
    invoke.mockResolvedValueOnce(undefined);
    await expect(flushDnsCache()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("flush_dns_cache", undefined, undefined);
  });

  it("readNetworkDiagnostics and runNetworkProbe forward typed requests", async () => {
    invoke.mockResolvedValueOnce(REPORT);
    await expect(readNetworkDiagnostics()).resolves.toBe(REPORT);
    expect(invoke).toHaveBeenLastCalledWith("read_network_diagnostics", undefined, undefined);
    const request = { kind: "icmp" as const, host: "223.5.5.5", timeoutMs: 3000 };
    const result = icmpProbe();
    invoke.mockResolvedValueOnce(result);
    await expect(runNetworkProbe(request)).resolves.toBe(result);
    expect(invoke).toHaveBeenLastCalledWith("run_network_probe", { request }, undefined);
    expect(invoke.mock.calls[1][1]).toEqual({ request: { kind: "icmp", host: "223.5.5.5", timeoutMs: 3000 } });
  });

  it("readNetworkDiagnostics deduplicates concurrent calls and resets after resolve or reject", async () => {
    let resolveFirst!: (value: NetworkDiagnostics) => void;
    invoke.mockReturnValueOnce(
      new Promise<NetworkDiagnostics>((resolve) => {
        resolveFirst = resolve;
      }),
    );
    const first = readNetworkDiagnostics();
    const second = readNetworkDiagnostics();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("read_network_diagnostics", undefined, undefined);
    resolveFirst(REPORT);
    await expect(Promise.all([first, second])).resolves.toEqual([REPORT, REPORT]);

    let rejectNext!: (reason?: unknown) => void;
    invoke.mockReturnValueOnce(
      new Promise<NetworkDiagnostics>((_, reject) => {
        rejectNext = reject;
      }),
    );
    const failedA = readNetworkDiagnostics();
    const failedB = readNetworkDiagnostics();
    expect(invoke).toHaveBeenCalledTimes(2);
    rejectNext(new Error("read failed"));
    await expect(failedA).rejects.toThrow("read failed");
    await expect(failedB).rejects.toThrow("read failed");

    invoke.mockResolvedValueOnce(REPORT);
    await expect(readNetworkDiagnostics()).resolves.toBe(REPORT);
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});

describe("formatDiagnostics", () => {
  it("includes overview, adapter/DNS/proxy summaries and the complete route table", () => {
    const text = formatDiagnostics(REPORT, null);
    const lines = text.split("\n");
    expect(lines[0]).toBe("网络诊断 · 2026-09-08T06:07:08.000Z");
    expect(lines[1]).toBe("概览：网卡 1 / 2 已连接 · 默认路由 2 条 · DNS 1 组 · 用户代理 已启用");
    expect(text).toContain(
      "网卡与地址：WLAN 已连接（Intel(R) Wi-Fi 6E AX211 160MHz）：192.168.1.2/24、fe80::1/64；以太网 未连接（Realtek PCIe 2.5GbE）：无地址",
    );
    expect(text).toContain("DNS 与缓存：WLAN：192.168.31.1、223.5.5.5");
    expect(text).toContain(
      "当前用户代理：手动代理 已启用（127.0.0.1:7890）；PAC 脚本 已启用（http://pac.test/proxy.pac）；自动检测 已关闭；绕过规则 <local>;*.lan",
    );
    expect(text).toContain("有效路由表（共 5 条）：");
    expect(text).toContain("- [v4] 0.0.0.0/0 · 接口 以太网 · 下一跳 10.12.4.1 · 跃点 25 · 默认路由");
    expect(text).toContain("- [v6] ::/0 · 接口 WLAN · 下一跳 fe80::1 · 跃点 50 · 默认路由");
    expect(text).toContain("- [v4] 10.12.4.0/24 · 接口 以太网 · 直连 · 跃点 281");
    expect(text).toContain("- [v6] fe80::/64 · 接口 Loopback Pseudo-Interface 1 · 直连 · 跃点 266");
    expect(text).toContain("- [v4] 192.168.31.0/24 · 接口 WLAN · 直连 · 跃点 75");
    expect(text).not.toContain("指定目标探测");
  });

  it("reports section failures and unknown sections instead of pretending empty data", () => {
    const report: NetworkDiagnostics = {
      ...REPORT,
      adapters: { data: null, error: null },
      routes: { data: null, error: "route denied" },
      proxy: { data: null, error: "proxy denied" },
    };
    const text = formatDiagnostics(report, null);
    expect(text).toContain("概览：网卡 — · 默认路由 — · DNS 1 组 · 用户代理 —");
    expect(text).toContain("网卡与地址：状态未知");
    expect(text).toContain("有效路由表（—）：");
    expect(text).toContain("读取失败：route denied");
    expect(text).toContain("当前用户代理：读取失败：proxy denied");
    expect(text).not.toContain("0.0.0.0/0");
    const emptyRoutes = formatDiagnostics({ ...REPORT, routes: { data: [], error: null } }, null);
    expect(emptyRoutes).toContain("有效路由表（共 0 条）：\n没有有效路由");
  });

  it("formats ICMP success with full summary, per-target stats and failed replies", () => {
    const replies = [20, 21, 19, 23].map((rttMs, index) => ({
      seq: index + 1,
      rttMs,
      status: "success" as const,
      error: null,
    }));
    const probe = icmpProbe({
      icmp: {
        sent: 4,
        received: 4,
        minMs: 19,
        avgMs: 20.75,
        maxMs: 23,
        targets: [{ address: "223.5.5.5", sent: 4, received: 4, minMs: 19, avgMs: 20.75, maxMs: 23, replies }],
      },
    });
    const text = formatDiagnostics(REPORT, probe);
    expect(text).toContain("指定目标探测 · 2026-09-08T06:09:10.000Z");
    expect(text).toContain(
      "ICMP 223.5.5.5 · 4 次回显 · 4 次应答 · 丢包率 0% · 平均 21 ms · 最小 19 ms · 最大 23 ms · 耗时 1012 ms",
    );
    expect(text).toContain("- 223.5.5.5：4/4 次应答 · 平均 21 ms · 最小 19 ms · 最大 23 ms");
    expect(text).toContain("4 个回显请求全部收到应答");
    const partial = icmpProbe({
      status: "failed",
      icmp: {
        sent: 8,
        received: 1,
        minMs: 12,
        avgMs: 12,
        maxMs: 12,
        targets: [
          {
            address: "192.0.2.1",
            sent: 4,
            received: 1,
            minMs: 12,
            avgMs: 12,
            maxMs: 12,
            replies: [
              { seq: 1, rttMs: 12, status: "success", error: null },
              { seq: 2, rttMs: null, status: "timeout", error: null },
              { seq: 3, rttMs: null, status: "unreachable", error: "无法到达目标主机" },
              { seq: 4, rttMs: null, status: "failed", error: "发送失败" },
            ],
          },
          { address: "192.0.2.2", sent: 4, received: 0, minMs: null, avgMs: null, maxMs: null, replies: [] },
        ],
      },
    });
    const partialText = formatDiagnostics(REPORT, partial);
    expect(partialText).toContain("ICMP 223.5.5.5 · 8 次回显 · 1 次应答 · 丢包率 87.5%");
    expect(partialText).toContain("- 192.0.2.2：0/4 次应答 · 平均 — · 最小 — · 最大 —");
    expect(partialText).toContain("#2 timeout");
    expect(partialText).toContain("#3 unreachable：无法到达目标主机");
    expect(partialText).toContain("#4 failed：发送失败");
  });

  it("formats ICMP no-answer with 100% loss and falls back to target sent totals", () => {
    const probe = icmpProbe({
      status: "timeout",
      elapsedMs: 3000,
      message: "4 个回显请求均未收到应答",
      icmp: {
        sent: 0,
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
            replies: [{ seq: 1, rttMs: null, status: "timeout", error: null }],
          },
        ],
      },
    });
    const text = formatDiagnostics(REPORT, probe);
    expect(text).toContain(
      "ICMP 223.5.5.5 · 4 次回显 · 0 次应答 · 丢包率 100% · 平均 — · 最小 — · 最大 — · 耗时 3000 ms",
    );
    expect(text).toContain("- 203.0.113.42：0/4 次应答");
    expect(text).toContain("4 个回显请求均未收到应答");
  });

  it("keeps a real zero-send ICMP report at zero instead of inventing packets or 100% loss", () => {
    const report = {
      sent: 0,
      received: 0,
      minMs: null,
      avgMs: null,
      maxMs: null,
      targets: [{ address: "203.0.113.42", sent: 0, received: 0, minMs: null, avgMs: null, maxMs: null, replies: [] }],
    };
    expect(pingSentCount(report)).toBe(0);
    const probe = icmpProbe({
      status: "timeout",
      elapsedMs: 3000,
      message: "探测达到总超时，未发送 ICMP 回显请求",
      icmp: report,
    });
    const text = formatDiagnostics(REPORT, probe);
    expect(text).toContain("ICMP 223.5.5.5 · 0 次回显 · 0 次应答 · 丢包率 — · 平均 — · 最小 — · 最大 — · 耗时 3000 ms");
    expect(text).toContain("- 203.0.113.42：0/0 次应答");
    expect(text).not.toContain("丢包率 100%");
  });

  it("keeps DNS/TCP status, elapsed time, message and per-address attempts", () => {
    const dnsFailure: NetworkProbeResult = {
      request: { kind: "dns", host: "missing.test", timeoutMs: 3000 },
      capturedAt: "2026-09-08T06:08:09.000Z",
      elapsedMs: 8,
      status: "failed",
      addresses: [],
      addressesTruncated: false,
      attempts: [],
      message: "DNS 解析失败：mock name missing",
    };
    const dnsText = formatDiagnostics(REPORT, dnsFailure);
    expect(dnsText).toContain("DNS missing.test · failed · 8 ms");
    expect(dnsText).toContain("DNS 解析失败：mock name missing");
    const tcpFailure: NetworkProbeResult = {
      request: { kind: "tcp", host: "192.0.2.1", port: 443, timeoutMs: 3000 },
      capturedAt: "2026-09-08T06:08:09.000Z",
      elapsedMs: 3000,
      status: "timeout",
      addresses: ["192.0.2.1", "192.0.2.2"],
      addressesTruncated: true,
      attempts: [
        { address: "192.0.2.1:443", error: "connection refused" },
        { address: "192.0.2.2:443", error: null },
      ],
      message: "探测达到总超时，后续地址未继续连接",
    };
    const tcpText = formatDiagnostics(REPORT, tcpFailure);
    expect(tcpText).toContain("TCP 192.0.2.1:443 · timeout · 3000 ms");
    expect(tcpText).toContain("探测达到总超时，后续地址未继续连接");
    expect(tcpText).toContain("解析地址：192.0.2.1、192.0.2.2（仅展示前 8 个）");
    expect(tcpText).toContain("192.0.2.1:443：connection refused");
    expect(tcpText).toContain("192.0.2.2:443：TCP 连接成功");
    const dnsSuccess = formatDiagnostics(REPORT, {
      ...dnsFailure,
      status: "success",
      elapsedMs: 4,
      addresses: ["192.0.2.7"],
      addressesTruncated: false,
      message: "已解析指定域名",
    });
    expect(dnsSuccess).toContain("DNS missing.test · success · 4 ms");
    expect(dnsSuccess).toContain("解析地址：192.0.2.7");
  });
});
