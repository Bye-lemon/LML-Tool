import { invoke } from "@tauri-apps/api/core";

export interface DiagnosticSection<T> {
  data: T | null;
  error: string | null;
}
export interface NetworkDiagnostics {
  captured_at: string;
  adapters: DiagnosticSection<Array<{ name: string; status: string; description: string; addresses: string[] }>>;
  routes: DiagnosticSection<Array<{ interface: string; destination: string; next_hop: string; metric: number }>>;
  dns: DiagnosticSection<Array<{ interface: string; servers: string[] }>>;
  proxy: DiagnosticSection<{
    enabled: boolean;
    server: string;
    bypass: string;
    pac_url: string;
    use_setup_script: boolean;
    auto_detect: boolean;
  }>;
}
export interface NetworkProbeRequest {
  kind: "dns" | "tcp";
  host: string;
  port?: number | null;
  timeoutMs: number;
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
}
export function readNetworkDiagnostics() {
  return invoke<NetworkDiagnostics>("read_network_diagnostics");
}
export function runNetworkProbe(request: NetworkProbeRequest) {
  return invoke<NetworkProbeResult>("run_network_probe", { request });
}

export function formatDiagnostics(report: NetworkDiagnostics, probe: NetworkProbeResult | null) {
  const lines = [`网络诊断 · ${report.captured_at}`, "本地状态不等同于互联网连通性。"];
  const section = <T>(title: string, value: DiagnosticSection<T>, describe: (data: T) => string) => {
    lines.push(
      `${title}：${value.error ? `读取失败：${value.error}` : value.data == null ? "未知" : describe(value.data)}`,
    );
  };
  section(
    "网卡",
    report.adapters,
    (rows) =>
      rows.map((row) => `${row.name} ${row.status} ${row.addresses.join(", ") || "无地址"}`).join("；") || "无网卡",
  );
  section(
    "默认路由",
    report.routes,
    (rows) =>
      rows.map((row) => `${row.interface} ${row.destination} → ${row.next_hop} (metric ${row.metric})`).join("；") ||
      "未发现默认路由",
  );
  section(
    "DNS",
    report.dns,
    (rows) => rows.map((row) => `${row.interface} ${row.servers.join(", ") || "无服务器"}`).join("；") || "无 DNS 配置",
  );
  section(
    "当前用户代理",
    report.proxy,
    (value) =>
      `手动代理${value.enabled ? "启用" : "关闭"}；地址=${value.server || "未配置"}；绕过=${value.bypass || "无"}；设置脚本${value.use_setup_script ? "启用" : "关闭"}；PAC=${value.pac_url || "未配置"}；自动检测${value.auto_detect ? "启用" : "关闭"}`,
  );
  if (probe)
    lines.push(
      `指定目标探测 · ${probe.capturedAt}`,
      `${probe.request.kind.toUpperCase()} ${probe.request.host}${probe.request.port ? `:${probe.request.port}` : ""} · ${probe.status} · ${probe.elapsedMs}ms`,
      probe.message,
      ...probe.attempts.map((attempt) => `${attempt.address}：${attempt.error || "连接成功"}`),
    );
  return lines.join("\n");
}
