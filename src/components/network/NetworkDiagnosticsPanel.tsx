import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copyTextToClipboard, formatError } from "@/lib/feedback";
import {
  formatDiagnostics,
  readNetworkDiagnostics,
  runNetworkProbe,
  type DiagnosticSection,
  type NetworkDiagnostics,
  type NetworkProbeResult,
} from "@/lib/network-diagnostics-api";

function Section<T>({
  title,
  section,
  children,
}: {
  title: string;
  section: DiagnosticSection<T>;
  children: (data: T) => React.ReactNode;
}) {
  return (
    <section className="space-y-2 rounded-md border p-3">
      <h3 className="font-medium">{title}</h3>
      {section.error ? (
        <p role="alert" className="text-destructive text-sm">
          读取失败：{section.error}
        </p>
      ) : section.data == null ? (
        <p className="text-muted-foreground text-sm">状态未知</p>
      ) : (
        children(section.data)
      )}
    </section>
  );
}

export function NetworkDiagnosticsPanel() {
  const [report, setReport] = useState<NetworkDiagnostics | null>(null);
  const [reading, setReading] = useState(false);
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probe, setProbe] = useState<NetworkProbeResult | null>(null);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [kind, setKind] = useState<"dns" | "tcp">("dns");
  const [timeoutMs, setTimeoutMs] = useState("3000");
  const alive = useRef(true);
  const readLock = useRef(false);
  const probeLock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function read() {
    if (readLock.current) return;
    readLock.current = true;
    setReading(true);
    setError(null);
    try {
      const result = await readNetworkDiagnostics();
      if (alive.current) setReport(result);
    } catch (cause) {
      if (alive.current) setError(formatError(cause));
    } finally {
      readLock.current = false;
      if (alive.current) setReading(false);
    }
  }
  async function inspectTarget() {
    if (probeLock.current) return;
    const trimmed = host.trim();
    const timeout = Number(timeoutMs);
    if (!trimmed || /[\s/\\'";@]/.test(trimmed) || trimmed.length > 253) {
      setProbeError("请输入 IP 或域名，不含协议、路径或空白。");
      return;
    }
    if (!Number.isInteger(timeout) || timeout < 250 || timeout > 10000) {
      setProbeError("超时必须在 250–10,000 毫秒之间。");
      return;
    }
    const targetPort = Number(port);
    if (kind === "tcp" && (!/^\d+$/.test(port) || targetPort < 1 || targetPort > 65535)) {
      setProbeError("TCP 端口必须在 1–65535 之间。");
      return;
    }
    probeLock.current = true;
    setProbing(true);
    setProbeError(null);
    try {
      const result = await runNetworkProbe({
        kind,
        host: trimmed,
        ...(kind === "tcp" ? { port: targetPort } : {}),
        timeoutMs: timeout,
      });
      if (alive.current) setProbe(result);
    } catch (cause) {
      if (alive.current) setProbeError(formatError(cause));
    } finally {
      probeLock.current = false;
      if (alive.current) setProbing(false);
    }
  }
  const changed =
    probe &&
    (probe.request.host !== host.trim() ||
      probe.request.kind !== kind ||
      (kind === "tcp" && probe.request.port !== Number(port)) ||
      probe.request.timeoutMs !== Number(timeoutMs));

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-medium">本地网络状态</h2>
            <Button variant="outline" disabled={reading} onClick={() => void read()}>
              {reading ? "读取中…" : "读取诊断状态"}
            </Button>
            <Button
              variant="outline"
              disabled={!report || reading}
              onClick={() =>
                report &&
                void copyTextToClipboard(formatDiagnostics(report, probe), { successMessage: "诊断结果已复制" })
              }
            >
              复制诊断结果
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">
            读取网卡、默认路由、DNS 与当前用户手动代理 /
            PAC，不修改配置，也不向外网发送探测。下方指定目标探测需单独发起。
          </p>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
              {report ? "；下方保留上次读取结果。" : ""}
            </p>
          )}
          {report && (
            <>
              <p className="text-muted-foreground text-xs">
                采样时间：{new Date(report.captured_at).toLocaleString("zh-CN")}
                。这些状态不能单独证明互联网或业务服务可用。
              </p>
              <div className="responsive-panels gap-3">
                <Section title="网卡与地址" section={report.adapters}>
                  {(rows) =>
                    rows.length ? (
                      <ul className="space-y-2 text-sm">
                        {rows.map((row) => (
                          <li key={row.name}>
                            <p>
                              {row.name} · {row.status}
                            </p>
                            <p className="text-muted-foreground break-all">
                              {row.addresses.join("，") || "未分配地址"}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm">未发现网卡</p>
                    )
                  }
                </Section>
                <Section title="默认路由" section={report.routes}>
                  {(rows) =>
                    rows.length ? (
                      <ul className="space-y-2 text-sm">
                        {rows.map((row, index) => (
                          <li key={index}>
                            {row.interface} · {row.destination}
                            <br />
                            <span className="font-mono">{row.next_hop}</span> · 跃点 {row.metric}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm">未发现默认路由；仍可能访问同网段或专用路由目标。</p>
                    )
                  }
                </Section>
                <Section title="DNS 服务器" section={report.dns}>
                  {(rows) =>
                    rows.length ? (
                      <ul className="space-y-2 text-sm">
                        {rows.map((row, index) => (
                          <li key={index}>
                            {row.interface}：<span className="break-all">{row.servers.join("，") || "未配置"}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm">未发现 DNS 配置</p>
                    )
                  }
                </Section>
                <Section title="当前用户代理" section={report.proxy}>
                  {(value) => (
                    <dl className="space-y-1 text-sm break-all">
                      <div>
                        <dt>手动代理</dt>
                        <dd>
                          {value.enabled ? "已启用" : "已关闭"} · {value.server || "未配置地址"}
                        </dd>
                      </div>
                      <div>
                        <dt>绕过规则</dt>
                        <dd>{value.bypass || "无"}</dd>
                      </div>
                      <div>
                        <dt>设置脚本</dt>
                        <dd>
                          {value.use_setup_script ? "已启用" : "已关闭"} · {value.pac_url || "未配置地址"}
                        </dd>
                      </div>
                      <div>
                        <dt>自动检测设置</dt>
                        <dd>{value.auto_detect ? "已启用" : "已关闭"}</dd>
                      </div>
                    </dl>
                  )}
                </Section>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 pt-6">
          <h2 className="font-medium">指定目标探测</h2>
          <p className="text-muted-foreground text-sm">
            域名会交给当前系统 DNS 解析。TCP 探测直接连接指定端口，不使用代理，不发送 HTTP 或其他应用数据。每次最多尝试
            8 个地址，共用总超时。
          </p>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void inspectTarget();
            }}
          >
            <div className="responsive-fields gap-3">
              <div className="space-y-1">
                <Label htmlFor="diagnostic-kind">探测类型</Label>
                <NativeSelect
                  id="diagnostic-kind"
                  className="bg-background h-9 w-full rounded-md border px-2 text-sm"
                  value={kind}
                  disabled={probing}
                  onChange={(event) => setKind(event.target.value as "dns" | "tcp")}
                >
                  <NativeSelectOption value="dns">DNS 解析</NativeSelectOption>
                  <NativeSelectOption value="tcp">TCP 连接</NativeSelectOption>
                </NativeSelect>
              </div>
              <div className="space-y-1">
                <Label htmlFor="diagnostic-host">目标 IP 或域名</Label>
                <Input
                  id="diagnostic-host"
                  value={host}
                  disabled={probing}
                  onChange={(event) => setHost(event.target.value)}
                  maxLength={253}
                />
              </div>
              {kind === "tcp" && (
                <div className="space-y-1">
                  <Label htmlFor="diagnostic-port">TCP 端口</Label>
                  <Input
                    id="diagnostic-port"
                    value={port}
                    disabled={probing}
                    inputMode="numeric"
                    onChange={(event) => setPort(event.target.value)}
                  />
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="diagnostic-timeout">总超时（毫秒）</Label>
                <Input
                  id="diagnostic-timeout"
                  value={timeoutMs}
                  disabled={probing}
                  inputMode="numeric"
                  onChange={(event) => setTimeoutMs(event.target.value)}
                />
              </div>
            </div>
            <Button type="submit" disabled={probing}>
              {probing ? "探测中…" : "开始探测"}
            </Button>
          </form>
          {probeError && (
            <p role="alert" className="text-destructive text-sm">
              {probeError}
              {probe ? "；下方保留上次探测结果。" : ""}
            </p>
          )}
          {probe && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p className="font-medium">
                {probe.request.kind.toUpperCase()} · {probe.request.host}
                {probe.request.port ? `:${probe.request.port}` : ""} · {probe.elapsedMs} 毫秒
              </p>
              <p className="text-muted-foreground text-xs">
                {new Date(probe.capturedAt).toLocaleString("zh-CN")}
                {changed ? " · 输入已改变，显示上次探测结果" : ""}
              </p>
              <p role="status">{probe.message}</p>
              <p className="break-all">
                解析地址：{probe.addresses.join("，") || "无"}
                {probe.addressesTruncated && "（仅展示前 8 个）"}
              </p>
              {probe.attempts.length > 0 && (
                <ul className="space-y-1 font-mono text-xs">
                  {probe.attempts.map((attempt) => (
                    <li key={attempt.address}>
                      {attempt.address}：{attempt.error || "TCP 连接成功"}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
