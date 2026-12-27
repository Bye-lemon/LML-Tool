import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export interface DiagnosticSection<T> {
  data: T | null;
  error: string | null;
}

export interface NetworkAdapter {
  name: string;
  status: string;
  description: string;
  addresses: string[];
}

export interface NetworkRoute {
  interface: string;
  destination: string;
  next_hop: string;
  metric: number;
  family: "ipv4" | "ipv6";
  on_link: boolean;
  is_default: boolean;
}

export interface DnsConfig {
  interface: string;
  servers: string[];
}

export interface ProxyConfig {
  enabled: boolean;
  server: string;
  bypass: string;
  pac_url: string;
  use_setup_script: boolean;
  auto_detect: boolean;
}

export interface NetworkDiagnostics {
  captured_at: string;
  adapters: DiagnosticSection<NetworkAdapter[]>;
  routes: DiagnosticSection<NetworkRoute[]>;
  dns: DiagnosticSection<DnsConfig[]>;
  proxy: DiagnosticSection<ProxyConfig>;
}

export type NetworkProbeKind = "dns" | "tcp" | "icmp";

export interface NetworkProbeRequest {
  kind: NetworkProbeKind;
  host: string;
  port?: number | null;
  timeoutMs: number;
}

export interface PingReply {
  seq: number;
  rttMs: number | null;
  status: "success" | "timeout" | "unreachable" | "failed";
  error: string | null;
}

export interface PingTarget {
  address: string;
  sent: number;
  received: number;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
  replies: PingReply[];
}

export interface PingReport {
  sent: number;
  received: number;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
  targets: PingTarget[];
}

export interface NetworkProbeResult {
  request: NetworkProbeRequest;
  capturedAt: string;
  elapsedMs: number;
  status: "success" | "failed" | "timeout";
  addresses: string[];
  addressesTruncated: boolean;
  attempts: Array<{ address: string; error: string | null }>;
  message: string;
  icmp?: PingReport | null;
}

let inflightRead: Promise<NetworkDiagnostics> | null = null;

export function readNetworkDiagnostics(): Promise<NetworkDiagnostics> {
  if (!inflightRead) {
    const current = (wrapSpecta(spectaCommands.readNetworkDiagnostics()) as Promise<NetworkDiagnostics>).finally(() => {
      if (inflightRead === current) inflightRead = null;
    });
    inflightRead = current;
  }
  return inflightRead;
}

export function runNetworkProbe(request: NetworkProbeRequest): Promise<NetworkProbeResult> {
  return wrapSpecta(spectaCommands.runNetworkProbe(request)) as Promise<NetworkProbeResult>;
}

export function flushDnsCache(): Promise<void> {
  return wrapSpectaVoid(spectaCommands.flushDnsCache());
}

export function adapterStatusLabel(status: string): string {
  switch (status.trim().toLowerCase()) {
    case "up":
      return "已连接";
    case "down":
      return "未连接";
    case "testing":
      return "正在测试";
    case "dormant":
      return "休眠";
    case "notpresent":
      return "未插入";
    case "lowerlayerdown":
      return "下层断开";
    case "unknown":
      return "未知";
    default:
      return status.trim() || "未知";
  }
}

export function isAdapterConnected(status: string): boolean {
  return status.trim().toLowerCase() === "up";
}

export function proxyStateLabel(value: ProxyConfig): string {
  if (value.enabled) return "已启用";
  if (value.use_setup_script) return "PAC 脚本";
  if (value.auto_detect) return "自动检测";
  return "未启用";
}

export function routeFamilyLabel(family: NetworkRoute["family"]): string {
  return family === "ipv6" ? "v6" : "v4";
}

export function routeNextHopLabel(route: Pick<NetworkRoute, "next_hop" | "on_link">): string {
  return route.on_link ? "直连" : route.next_hop || "—";
}

/** 后端按目标汇总回显次数；缺少顶层字段时回退到目标累计，真实的 0 次发送保持不变。 */
export function pingSentCount(report: PingReport): number {
  if (report.sent > 0) return report.sent;
  return report.targets.reduce((total, target) => total + target.sent, 0);
}

export function pingLossPercent(sent: number, received: number): number {
  if (sent <= 0) return 0;
  const lost = Math.max(0, sent - received);
  return Math.round((lost / sent) * 1000) / 10;
}

function formatMs(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? "—" : `${Math.round(value)} ms`;
}

function formatPercent(value: number): string {
  return Number.isInteger(value) ? `${value}%` : `${value.toFixed(1)}%`;
}

function formatProxy(value: ProxyConfig): string {
  return [
    `手动代理 ${value.enabled ? "已启用" : "已关闭"}（${value.server || "无地址"}）`,
    `PAC 脚本 ${value.use_setup_script ? "已启用" : "已关闭"}（${value.pac_url || "无地址"}）`,
    `自动检测 ${value.auto_detect ? "已启用" : "已关闭"}`,
    `绕过规则 ${value.bypass || "无"}`,
  ].join("；");
}

function formatProbe(probe: NetworkProbeResult): string[] {
  const lines: string[] = [`指定目标探测 · ${probe.capturedAt}`];
  const { request } = probe;
  const target = `${request.host}${request.kind === "tcp" && request.port != null ? `:${request.port}` : ""}`;
  if (request.kind === "icmp" && probe.icmp) {
    const report = probe.icmp;
    const sent = pingSentCount(report);
    const lossText = sent > 0 ? formatPercent(pingLossPercent(sent, report.received)) : "—";
    lines.push(
      `ICMP ${target} · ${sent} 次回显 · ${report.received} 次应答 · 丢包率 ${lossText} · 平均 ${formatMs(report.avgMs)} · 最小 ${formatMs(report.minMs)} · 最大 ${formatMs(report.maxMs)} · 耗时 ${probe.elapsedMs} ms`,
    );
    for (const item of report.targets) {
      lines.push(
        `- ${item.address}：${item.received}/${item.sent} 次应答 · 平均 ${formatMs(item.avgMs)} · 最小 ${formatMs(item.minMs)} · 最大 ${formatMs(item.maxMs)}`,
      );
      for (const reply of item.replies) {
        if (reply.status === "success" && !reply.error) continue;
        lines.push(
          `  #${reply.seq} ${reply.status}${reply.rttMs == null ? "" : ` · ${formatMs(reply.rttMs)}`}${reply.error ? `：${reply.error}` : ""}`,
        );
      }
    }
    if (probe.message) lines.push(probe.message);
    for (const attempt of probe.attempts) {
      lines.push(`${attempt.address}：${attempt.error || "成功"}`);
    }
    return lines;
  }
  lines.push(`${request.kind.toUpperCase()} ${target} · ${probe.status} · ${probe.elapsedMs} ms`);
  if (probe.message) lines.push(probe.message);
  if (probe.addresses.length) {
    lines.push(`解析地址：${probe.addresses.join("、")}${probe.addressesTruncated ? "（仅展示前 8 个）" : ""}`);
  }
  for (const attempt of probe.attempts) {
    const outcome = attempt.error || (request.kind === "tcp" ? "TCP 连接成功" : "成功");
    lines.push(`${attempt.address}：${outcome}`);
  }
  return lines;
}

export function formatDiagnostics(report: NetworkDiagnostics, probe: NetworkProbeResult | null): string {
  const lines: string[] = [`网络诊断 · ${report.captured_at}`];
  const adapters = report.adapters.data;
  const routes = report.routes.data;
  const dns = report.dns.data;
  const proxy = report.proxy.data;
  lines.push(
    `概览：网卡 ${adapters ? `${adapters.filter((row) => isAdapterConnected(row.status)).length} / ${adapters.length} 已连接` : "—"} · 默认路由 ${routes ? `${routes.filter((row) => row.is_default).length} 条` : "—"} · DNS ${dns ? `${dns.length} 组` : "—"} · 用户代理 ${proxy ? proxyStateLabel(proxy) : "—"}`,
  );
  const section = <T>(title: string, value: DiagnosticSection<T>, describe: (data: T) => string) => {
    const text = value.error ? `读取失败：${value.error}` : value.data == null ? "状态未知" : describe(value.data);
    lines.push(`${title}：${text}`);
  };
  section(
    "网卡与地址",
    report.adapters,
    (rows) =>
      rows
        .map(
          (row) =>
            `${row.name} ${adapterStatusLabel(row.status)}${row.description ? `（${row.description}）` : ""}：${row.addresses.join("、") || "无地址"}`,
        )
        .join("；") || "没有网卡",
  );
  section(
    "DNS 与缓存",
    report.dns,
    (rows) =>
      rows.map((row) => `${row.interface}：${row.servers.join("、") || "无服务器"}`).join("；") || "没有 DNS 配置",
  );
  section("当前用户代理", report.proxy, formatProxy);
  lines.push(`有效路由表（${routes ? `共 ${routes.length} 条` : "—"}）：`);
  if (report.routes.error) lines.push(`读取失败：${report.routes.error}`);
  else if (!routes) lines.push("状态未知");
  else if (!routes.length) lines.push("没有有效路由");
  else {
    for (const row of routes) {
      const next = row.on_link ? "直连" : `下一跳 ${row.next_hop || "—"}`;
      lines.push(
        `- [${routeFamilyLabel(row.family)}] ${row.destination} · 接口 ${row.interface} · ${next} · 跃点 ${row.metric}${row.is_default ? " · 默认路由" : ""}`,
      );
    }
  }
  if (probe) lines.push(...formatProbe(probe));
  return lines.join("\n");
}
