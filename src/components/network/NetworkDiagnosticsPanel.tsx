import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleAlert,
  CircleCheck,
  Copy,
  Globe,
  Link2,
  Network,
  RotateCw,
  Search,
  Shield,
  TriangleAlert,
  Waypoints,
} from "@/components/ui/fluent-icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableScrollRegion,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { DrawerArt } from "@/components/layout/state-art";
import { copyTextToClipboard, formatError } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import {
  adapterStatusLabel,
  flushDnsCache,
  formatDiagnostics,
  isAdapterConnected,
  pingLossPercent,
  pingSentCount,
  proxyStateLabel,
  readNetworkDiagnostics,
  routeFamilyLabel,
  routeNextHopLabel,
  runNetworkProbe,
  type DiagnosticSection,
  type DnsConfig,
  type NetworkAdapter,
  type NetworkDiagnostics,
  type NetworkProbeKind,
  type NetworkProbeRequest,
  type NetworkProbeResult,
  type NetworkRoute,
  type PingReply,
  type PingReport,
  type ProxyConfig,
} from "@/lib/network-diagnostics-api";
import { cn } from "@/lib/utils";

const START_LABEL: Record<NetworkProbeKind, string> = {
  icmp: "开始 Ping",
  dns: "开始解析",
  tcp: "开始连接",
};
const BUSY_LABEL: Record<NetworkProbeKind, string> = { icmp: "Ping 中…", dns: "解析中…", tcp: "连接中…" };
const RUNNING_TITLE: Record<NetworkProbeKind, string> = {
  icmp: "正在 Ping",
  dns: "正在解析域名",
  tcp: "正在连接端口",
};
const PROBE_ICON = { icmp: Activity, dns: Globe, tcp: Link2 } as const;
const SKELETON_PROPS = { "data-skeleton": "", "aria-hidden": true } as const;
const ROUTE_DISPLAY_LIMIT = 8;

function formatClock(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatLoss(loss: number): string {
  return Number.isInteger(loss) ? `${loss}%` : `${loss.toFixed(1)}%`;
}

function formatRoundMs(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? "—" : `${Math.round(value)} ms`;
}

function sectionFailed<T>(section: DiagnosticSection<T>): boolean {
  return Boolean(section.error) || section.data == null;
}

function statusToneClass(active: boolean): string {
  return active ? "text-success" : "text-muted-foreground";
}

function SectionError({ error }: { error: string }) {
  return (
    <div
      role="alert"
      className="bg-destructive-surface text-destructive flex items-start gap-2 rounded-md px-3 py-2 text-sm"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 break-words">
        <span className="font-semibold">读取失败：</span>
        {error}
      </p>
    </div>
  );
}

function SkeletonBar({ className }: { className?: string }) {
  return <Skeleton {...SKELETON_PROPS} className={cn("h-3 rounded-sm", className)} />;
}

function AdaptersCardSkeleton() {
  return (
    <Card as="section" aria-labelledby="diagnostics-adapters-title" className="min-w-0">
      <CardContent className="space-y-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Network className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            <h3 id="diagnostics-adapters-title" className="text-base font-semibold tracking-tight">
              网卡与地址
            </h3>
          </div>
          <SkeletonBar className="w-16 shrink-0" />
        </div>
        <div className="space-y-3.5">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <Skeleton {...SKELETON_PROPS} className="mt-1 size-2 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <SkeletonBar className="w-24 max-w-full" />
                  <SkeletonBar className="h-2.5 w-40 max-w-full" />
                </div>
              </div>
              <SkeletonBar className="mt-0.5 h-2.5 w-24 shrink-0" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function DnsCardSkeleton() {
  return (
    <Card as="section" aria-labelledby="diagnostics-dns-title" className="min-w-0">
      <CardContent className="space-y-3.5 p-4">
        <div className="flex items-center gap-2">
          <Globe className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          <h3 id="diagnostics-dns-title" className="text-base font-semibold tracking-tight">
            DNS 与缓存
          </h3>
        </div>
        <div className="space-y-3">
          {[0, 1].map((row) => (
            <div key={row} className="flex items-center gap-4">
              <SkeletonBar className="w-12 shrink-0" />
              <SkeletonBar className="h-2.5 max-w-56 flex-1" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function ProxyCardSkeleton() {
  return (
    <Card as="section" aria-labelledby="diagnostics-proxy-title" className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Shield className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            <h3 id="diagnostics-proxy-title" className="text-base font-semibold tracking-tight">
              当前用户代理
            </h3>
          </div>
          <SkeletonBar className="h-5 w-14 shrink-0 rounded-full" />
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
          {["手动代理", "PAC 脚本", "自动检测", "绕过规则"].map((label) => (
            <div key={label} className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground shrink-0 text-xs">{label}</dt>
              <dd>
                <SkeletonBar className="w-12" />
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function RoutesCardSkeleton() {
  return (
    <Card as="section" aria-labelledby="diagnostics-routes-title" className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Waypoints className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            <h3 id="diagnostics-routes-title" className="text-base font-semibold tracking-tight">
              默认路由
            </h3>
          </div>
          <SkeletonBar className="w-8 shrink-0" />
        </div>
        <div className="space-y-3">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <SkeletonBar className="h-4 w-6 shrink-0" />
                <SkeletonBar className="h-2.5 w-20 shrink-0" />
                <SkeletonBar className="h-2.5 w-14 shrink-0" />
                <SkeletonBar className="h-2.5 w-24 shrink-0" />
              </div>
              <SkeletonBar className="h-2.5 w-10 shrink-0" />
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 pt-1">
          <SkeletonBar className="h-2.5 w-24" />
          <SkeletonBar className="h-2.5 w-24" />
        </div>
      </CardContent>
    </Card>
  );
}

interface OverviewMetric {
  label: string;
  value: string;
  warning: boolean;
}

function DiagnosticsOverview({
  report,
  reading,
  readError,
  onRead,
  onCopy,
}: {
  report: NetworkDiagnostics | null;
  reading: boolean;
  readError: string | null;
  onRead: () => void;
  onCopy: () => void;
}) {
  const failures = report
    ? [report.adapters, report.routes, report.dns, report.proxy].filter(
        (section) => Boolean(section.error) || section.data == null,
      ).length
    : 0;
  const state = reading ? "reading" : !report ? (readError ? "failed" : "unread") : failures > 0 ? "partial" : "ready";
  const metric = <T,>(
    section: DiagnosticSection<T> | undefined,
    describe: (data: T) => string,
  ): Omit<OverviewMetric, "label"> => {
    if (!report || !section) return { value: "—", warning: Boolean(readError) };
    if (sectionFailed(section) || section.data == null) return { value: "—", warning: true };
    return { value: describe(section.data), warning: false };
  };
  const metrics: OverviewMetric[] = [
    {
      label: "网卡",
      ...metric(
        report?.adapters,
        (rows) => `${rows.filter((row) => isAdapterConnected(row.status)).length} / ${rows.length} 已连接`,
      ),
    },
    { label: "默认路由", ...metric(report?.routes, (rows) => `${rows.filter((row) => row.is_default).length} 条`) },
    { label: "DNS 服务器", ...metric(report?.dns, (rows) => `${rows.length} 组`) },
    { label: "用户代理", ...metric(report?.proxy, proxyStateLabel) },
  ];
  const title =
    state === "unread"
      ? "未读取"
      : state === "reading"
        ? "读取中…"
        : state === "failed"
          ? "读取失败"
          : state === "partial"
            ? "部分信息读取失败"
            : "已读取";
  const iconTone =
    state === "ready"
      ? "bg-success-surface text-success"
      : state === "partial"
        ? "bg-warning-surface text-warning"
        : state === "failed"
          ? "bg-destructive-surface text-destructive"
          : state === "reading"
            ? "bg-muted text-primary"
            : "bg-muted text-muted-foreground";

  return (
    <Card as="section" aria-label="诊断概览" aria-busy={reading || undefined} className="min-w-0">
      <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", iconTone)}
            aria-hidden="true"
          >
            {state === "reading" ? (
              <Spinner size="sm" decorative />
            ) : state === "ready" ? (
              <CircleCheck className="size-4" />
            ) : state === "partial" ? (
              <TriangleAlert className="size-4" />
            ) : state === "failed" ? (
              <CircleAlert className="size-4" />
            ) : (
              <Circle className="size-4" />
            )}
          </span>
          <p role="status" aria-live="polite" className="min-w-0">
            <span className="block text-sm font-semibold whitespace-nowrap">{title}</span>
            {state === "ready" && report && (
              <span className="text-muted-foreground mt-0.5 block font-mono text-xs tabular-nums">
                {formatClock(report.captured_at)}
              </span>
            )}
            {state === "partial" && report && (
              <span className="mt-0.5 block text-xs">
                <span className="text-warning">{failures} 项失败</span>
                <span className="text-muted-foreground font-mono tabular-nums">
                  {" "}
                  · {formatClock(report.captured_at)}
                </span>
              </span>
            )}
          </p>
        </div>
        <dl className="grid min-w-0 flex-1 basis-64 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          {metrics.map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="text-muted-foreground text-xs">{item.label}</dt>
              <dd
                className={cn(
                  "mt-0.5 text-sm font-semibold whitespace-nowrap tabular-nums",
                  item.warning && "text-warning",
                )}
              >
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {reading ? (
            report ? (
              <>
                <Button type="button" variant="outline" disabled onClick={onCopy}>
                  <Copy className="size-4" aria-hidden="true" />
                  复制诊断结果
                </Button>
                <Button type="button" variant="outline" disabled>
                  <Spinner size="sm" decorative />
                  读取中…
                </Button>
              </>
            ) : (
              <Button type="button" disabled>
                <Spinner size="sm" decorative />
                读取中…
              </Button>
            )
          ) : report ? (
            <>
              <Button type="button" variant="outline" onClick={onCopy}>
                <Copy className="size-4" aria-hidden="true" />
                复制诊断结果
              </Button>
              <Button type="button" variant="outline" onClick={onRead}>
                <RotateCw className="size-4" aria-hidden="true" />
                重新读取
              </Button>
            </>
          ) : readError ? null : (
            <Button type="button" onClick={onRead}>
              <RotateCw className="size-4" aria-hidden="true" />
              读取诊断状态
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function AdaptersCard({ section }: { section: DiagnosticSection<NetworkAdapter[]> }) {
  const rows = section.data;
  const connected = rows ? rows.filter((row) => isAdapterConnected(row.status)).length : 0;
  return (
    <Card as="section" aria-labelledby="diagnostics-adapters-title" className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Network className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            <h3 id="diagnostics-adapters-title" className="text-base font-semibold tracking-tight">
              网卡与地址
            </h3>
          </div>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {rows ? `${connected} / ${rows.length} 已连接` : "—"}
          </span>
        </div>
        {section.error ? (
          <SectionError error={section.error} />
        ) : !rows ? (
          <p className="text-muted-foreground text-sm">状态未知</p>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">没有网卡</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((row, index) => {
              const active = isAdapterConnected(row.status);
              return (
                <li key={`${row.name}-${index}`} className="flex items-start justify-between gap-3 text-sm">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={cn("mt-1.5 size-2 shrink-0 rounded-full", active ? "bg-success" : "bg-text-disabled")}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="font-medium break-words">{row.name}</span>
                        <span className={cn("text-xs", statusToneClass(active))}>{adapterStatusLabel(row.status)}</span>
                      </p>
                      {row.description && (
                        <p className="text-muted-foreground mt-0.5 text-xs break-words">{row.description}</p>
                      )}
                    </div>
                  </div>
                  {row.addresses.length > 0 ? (
                    <ul className="max-w-[58%] shrink-0 space-y-1 text-right font-mono text-xs tabular-nums">
                      {row.addresses.map((address, addressIndex) => (
                        <li key={`${address}-${addressIndex}`} className="break-all">
                          {address}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-muted-foreground shrink-0 text-xs">无地址</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function DnsCard({
  section,
  flushDoneAt,
  onRefresh,
}: {
  section: DiagnosticSection<DnsConfig[]>;
  flushDoneAt: string | null;
  onRefresh: () => void;
}) {
  const rows = section.data;
  return (
    <Card as="section" aria-labelledby="diagnostics-dns-title" className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center gap-2">
          <Globe className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          <h3 id="diagnostics-dns-title" className="text-base font-semibold tracking-tight">
            DNS 与缓存
          </h3>
        </div>
        {section.error ? (
          <SectionError error={section.error} />
        ) : !rows ? (
          <p className="text-muted-foreground text-sm">状态未知</p>
        ) : (
          <>
            {rows.length === 0 ? (
              <p className="text-muted-foreground text-sm">没有 DNS 配置</p>
            ) : (
              <ul className="space-y-2.5 text-sm">
                {rows.map((row, index) => (
                  <li
                    key={`${row.interface}-${index}`}
                    className="grid grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)] items-baseline gap-x-4"
                  >
                    <span className="text-muted-foreground break-words">{row.interface}</span>
                    {row.servers.length > 0 ? (
                      <span className="font-mono text-xs break-all tabular-nums">{row.servers.join(" · ")}</span>
                    ) : (
                      <span className="text-muted-foreground">无服务器</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="border-border flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              {flushDoneAt ? (
                <p role="status" className="text-success inline-flex items-center gap-1.5 text-xs font-medium">
                  <CircleCheck className="size-4 shrink-0" aria-hidden="true" />
                  {`已请求刷新 · ${formatClock(flushDoneAt)}`}
                </p>
              ) : (
                <span />
              )}
              <Button type="button" variant="outline" size="sm" onClick={onRefresh} className="ml-auto">
                <RotateCw className="size-4" aria-hidden="true" />
                刷新 DNS 缓存…
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ProxyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <dt className="text-muted-foreground shrink-0 text-xs">{label}</dt>
      <dd className="min-w-0 text-right text-sm font-medium break-all">{value}</dd>
    </div>
  );
}

function ProxyCard({ section }: { section: DiagnosticSection<ProxyConfig> }) {
  const value = section.data;
  const active = value ? value.enabled || value.use_setup_script || value.auto_detect : false;
  return (
    <Card as="section" aria-labelledby="diagnostics-proxy-title" className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Shield className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            <h3 id="diagnostics-proxy-title" className="text-base font-semibold tracking-tight">
              当前用户代理
            </h3>
          </div>
          {value && <Badge variant={active ? "default" : "secondary"}>{proxyStateLabel(value)}</Badge>}
        </div>
        {section.error ? (
          <SectionError error={section.error} />
        ) : !value ? (
          <p className="text-muted-foreground text-sm">状态未知</p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <ProxyRow
              label="手动代理"
              value={value.enabled ? (value.server ? `已启用 · ${value.server}` : "已启用") : "已关闭"}
            />
            <ProxyRow
              label="PAC 脚本"
              value={value.use_setup_script ? (value.pac_url ? `已启用 · ${value.pac_url}` : "已启用") : "已关闭"}
            />
            <ProxyRow label="自动检测" value={value.auto_detect ? "已启用" : "已关闭"} />
            <ProxyRow label="绕过规则" value={value.bypass || "无"} />
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

function RoutesCard({
  section,
  expanded,
  query,
  onToggle,
  onQueryChange,
}: {
  section: DiagnosticSection<NetworkRoute[]>;
  expanded: boolean;
  query: string;
  onToggle: () => void;
  onQueryChange: (value: string) => void;
}) {
  const rows = section.data;
  const defaults = rows ? rows.filter((row) => row.is_default) : [];
  const total = rows?.length ?? 0;
  const normalizedQuery = query.trim().toLowerCase();
  const matched = rows
    ? normalizedQuery
      ? rows.filter((row) => {
          const haystack = [
            row.destination,
            routeNextHopLabel(row),
            row.interface,
            row.family,
            routeFamilyLabel(row.family),
          ];
          return haystack.some((value) => value.toLowerCase().includes(normalizedQuery));
        })
      : rows
    : [];
  const visible = matched.slice(0, ROUTE_DISPLAY_LIMIT);
  const countText =
    matched.length > ROUTE_DISPLAY_LIMIT
      ? `匹配 ${matched.length} / ${total} 条 · 显示前 ${ROUTE_DISPLAY_LIMIT} 条，可滚动`
      : `匹配 ${matched.length} / ${total} 条`;
  const isExpanded = expanded && total > 0;
  return (
    <Card as="section" aria-labelledby="diagnostics-routes-title" className="min-w-0">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Waypoints className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
            <h3 id="diagnostics-routes-title" className="text-base font-semibold tracking-tight">
              默认路由
            </h3>
          </div>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {rows ? `${defaults.length} 条` : "—"}
          </span>
        </div>
        {section.error ? (
          <SectionError error={section.error} />
        ) : !rows ? (
          <p className="text-muted-foreground text-sm">状态未知</p>
        ) : (
          <>
            {defaults.length === 0 ? (
              <p className="text-muted-foreground text-sm">没有默认路由</p>
            ) : (
              <ul className="space-y-2.5">
                {defaults.map((route, index) => (
                  <li
                    key={`${route.family}-${route.destination}-${route.interface}-${index}`}
                    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                  >
                    <span className="bg-primary/10 text-primary inline-flex h-5 min-w-7 shrink-0 items-center justify-center rounded px-1.5 font-mono text-[11px] leading-none font-medium">
                      {routeFamilyLabel(route.family)}
                    </span>
                    <span className="font-mono text-xs break-all tabular-nums">{route.destination}</span>
                    <span className="min-w-0 text-xs break-words">{route.interface}</span>
                    <span className="text-muted-foreground shrink-0" aria-hidden="true">
                      →
                    </span>
                    <span className="font-mono text-xs break-all tabular-nums">{routeNextHopLabel(route)}</span>
                    <span className="text-muted-foreground ml-auto shrink-0 text-xs tabular-nums">
                      跃点 {route.metric}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-border flex items-center justify-between gap-3 border-t pt-3">
              {isExpanded ? (
                <span />
              ) : (
                <p className="text-muted-foreground text-xs tabular-nums">共 {total} 条有效路由</p>
              )}
              {total > 0 && (
                <Button
                  type="button"
                  variant="link"
                  size="bare"
                  aria-expanded={isExpanded}
                  aria-controls="diagnostics-route-table"
                  onClick={onToggle}
                  className="ml-auto inline-flex items-center gap-1 text-xs"
                >
                  {isExpanded ? "收起完整路由表" : "查看完整路由表"}
                  {isExpanded ? (
                    <ChevronUp className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              )}
            </div>
            {isExpanded && (
              <div id="diagnostics-route-table" className="space-y-3 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h4 className="text-sm font-semibold">有效路由</h4>
                    <p role="status" className="text-muted-foreground text-xs tabular-nums">
                      {countText}
                    </p>
                  </div>
                  <div className="relative ml-auto w-full sm:w-64">
                    <Search
                      className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <Input
                      value={query}
                      onChange={(event) => onQueryChange(event.target.value)}
                      placeholder="筛选目标、网关或网卡"
                      aria-label="筛选有效路由"
                      autoComplete="off"
                      spellCheck={false}
                      className="pl-8"
                    />
                  </div>
                </div>
                {visible.length > 0 ? (
                  <TableScrollRegion
                    label="有效路由表，可键盘滚动"
                    className="border-border max-h-72 rounded-md border"
                  >
                    <Table unwrapped className="min-w-[26rem] font-mono text-xs tabular-nums">
                      <TableHeader className="sticky top-0 z-10 bg-[var(--solid-card)]">
                        <TableRow className="hover:bg-transparent">
                          <TableHead scope="col" className="w-[36%] px-3 py-2 font-sans text-xs font-medium">
                            目标前缀
                          </TableHead>
                          <TableHead scope="col" className="px-3 py-2 font-sans text-xs font-medium">
                            下一跳
                          </TableHead>
                          <TableHead scope="col" className="px-3 py-2 font-sans text-xs font-medium">
                            网卡
                          </TableHead>
                          <TableHead scope="col" className="px-3 py-2 text-right font-sans text-xs font-medium">
                            跃点
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visible.map((route, index) => (
                          <TableRow
                            key={`${route.family}-${route.destination}-${route.interface}-${route.next_hop}-${route.metric}-${index}`}
                            data-default-route={route.is_default ? "true" : undefined}
                            className={cn(route.is_default && "bg-primary/[0.06] hover:bg-primary/10")}
                          >
                            <TableCell className="px-3 py-2">
                              <span className="flex min-w-0 items-center gap-1.5">
                                {route.is_default ? (
                                  <span className="bg-primary size-1.5 shrink-0 rounded-full" aria-hidden="true" />
                                ) : (
                                  <span className="size-1.5 shrink-0" aria-hidden="true" />
                                )}
                                <span className="break-all">{route.destination}</span>
                              </span>
                            </TableCell>
                            <TableCell className="px-3 py-2 break-all">{routeNextHopLabel(route)}</TableCell>
                            <TableCell className="px-3 py-2">
                              <span className="block max-w-[11rem] truncate" title={route.interface}>
                                {route.interface}
                              </span>
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">{route.metric}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableScrollRegion>
                ) : (
                  <p className="text-muted-foreground border-border rounded-md border py-6 text-center text-sm">
                    没有符合条件的路由
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ProbeMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-0.5 text-sm font-medium break-words tabular-nums">{value}</p>
    </div>
  );
}

function ProbeEchoBars({ replies }: { replies: PingReply[] }) {
  if (replies.length === 0) return null;
  const rtts = replies
    .map((reply) => reply.rttMs)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const max = rtts.length > 0 ? Math.max(...rtts) : 1;
  const showNumbers = replies.length <= 4;
  return (
    <div className="flex h-12 w-24 shrink-0 items-end gap-1" aria-hidden="true">
      {replies.map((reply, index) => {
        const rtt = reply.rttMs != null && Number.isFinite(reply.rttMs) ? reply.rttMs : null;
        const percent = rtt == null ? 8 : Math.max(22, Math.round((rtt / Math.max(max, 1)) * 100));
        return (
          <div
            key={`${reply.seq}-${index}`}
            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
          >
            <div className="flex h-9 w-full items-end justify-center">
              {rtt == null ? (
                <span className="bg-muted h-0.5 w-full max-w-1.5 rounded-full" />
              ) : (
                <span
                  data-echo-bar="true"
                  className="bg-primary w-full max-w-1.5 rounded-sm"
                  style={{ height: `${percent}%` }}
                />
              )}
            </div>
            {showNumbers && (
              <span className="text-muted-foreground font-mono text-[10px] leading-none tabular-nums">
                {rtt == null ? "—" : Math.round(rtt)}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ResultFrame({
  badge,
  stale,
  title,
  subtitle,
  children,
}: {
  badge: ReactNode;
  stale: boolean;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-start justify-between gap-2">
        <p className="text-muted-foreground text-xs">最近一次结果</p>
        {badge}
      </div>
      {stale && <p className="text-warning mt-1.5 text-xs">输入已更改 · 显示上次结果</p>}
      <p className="mt-1.5 text-base leading-snug font-semibold tracking-tight break-all">{title}</p>
      <p className="text-muted-foreground mt-0.5 text-xs break-all tabular-nums">{subtitle}</p>
      {children}
    </div>
  );
}

function IcmpResult({
  probe,
  icmp,
  stale,
  onSwitchTcp,
}: {
  probe: NetworkProbeResult;
  icmp: PingReport;
  stale: boolean;
  onSwitchTcp: () => void;
}) {
  const sent = pingSentCount(icmp);
  const received = Math.max(0, icmp.received);
  const loss = pingLossPercent(sent, received);
  const subtitle = `ICMP · ${sent} 次回显 · ${formatClock(probe.capturedAt)}`;
  if (received === 0) {
    const uiLoss = sent > 0 ? `${formatLoss(loss).replace("%", " %")}` : "—";
    return (
      <ResultFrame
        badge={<Badge variant="warning">{sent > 0 ? "无应答" : "未发送"}</Badge>}
        stale={stale}
        title={probe.request.host}
        subtitle={subtitle}
      >
        <div className="mt-3 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-warning text-3xl leading-none font-semibold tracking-tight tabular-nums">{uiLoss}</p>
            <p className="text-muted-foreground mt-1.5 text-xs">丢包率</p>
          </div>
          <div className="flex h-10 w-24 shrink-0 items-end gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3].map((slot) => (
              <span
                key={slot}
                data-echo-placeholder="true"
                className="border-warning/70 h-9 min-w-0 flex-1 rounded-sm border border-dashed"
              />
            ))}
          </div>
        </div>
        <div className="border-border mt-3 grid grid-cols-3 gap-3 border-t pt-3">
          <ProbeMetric label="已发送" value={`${sent} 次`} />
          <ProbeMetric label="已应答" value="0 次" />
          <ProbeMetric label="平均往返" value="—" />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onSwitchTcp} className="mt-3 self-end">
          改用 TCP 连接
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </ResultFrame>
    );
  }
  const replies = icmp.targets.flatMap((target) => target.replies);
  const average = icmp.avgMs == null || !Number.isFinite(icmp.avgMs) ? "—" : `${Math.round(icmp.avgMs)} ms`;
  return (
    <ResultFrame
      badge={<Badge variant="success">可达</Badge>}
      stale={stale}
      title={probe.request.host}
      subtitle={subtitle}
    >
      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{average}</p>
          <p className="text-muted-foreground mt-1.5 text-xs">平均往返时间</p>
        </div>
        <ProbeEchoBars replies={replies} />
      </div>
      <div className="border-border mt-3 grid grid-cols-3 gap-3 border-t pt-3">
        <ProbeMetric label="丢包率" value={formatLoss(loss)} />
        <ProbeMetric label="最小往返" value={formatRoundMs(icmp.minMs)} />
        <ProbeMetric label="最大往返" value={formatRoundMs(icmp.maxMs)} />
      </div>
      {icmp.targets.length > 1 && (
        <ul className="border-border mt-3 space-y-1 border-t pt-2 font-mono text-xs tabular-nums">
          {icmp.targets.map((target, index) => (
            <li
              key={`${target.address}-${index}`}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"
            >
              <span className="break-all">{target.address}</span>
              <span className="text-muted-foreground">
                {target.received}/{target.sent} · 平均 {formatRoundMs(target.avgMs)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </ResultFrame>
  );
}

function ResolvedResult({ probe, stale }: { probe: NetworkProbeResult; stale: boolean }) {
  const time = formatClock(probe.capturedAt);
  if (probe.request.kind === "dns") {
    return (
      <ResultFrame
        badge={
          <Badge variant="outline" className="border-primary/30 bg-primary/10 text-primary">
            已解析
          </Badge>
        }
        stale={stale}
        title={probe.request.host}
        subtitle={`系统 DNS · ${time}`}
      >
        <div className="mt-3">
          <p className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{probe.elapsedMs} ms</p>
          <p className="text-muted-foreground mt-1.5 text-xs">解析耗时</p>
        </div>
        <div className="mt-3 space-y-1.5">
          <p className="text-muted-foreground text-xs">解析地址{probe.addressesTruncated ? " · 仅展示前 8 个" : ""}</p>
          {probe.addresses.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {probe.addresses.map((address, index) => (
                <li
                  key={`${address}-${index}`}
                  className="border-border bg-muted rounded-md border px-2 py-0.5 font-mono text-xs break-all"
                >
                  {address}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-xs">无地址</p>
          )}
        </div>
      </ResultFrame>
    );
  }
  const port = probe.request.port ?? "—";
  return (
    <ResultFrame
      badge={<Badge variant="success">端口可达</Badge>}
      stale={stale}
      title={`${probe.request.host}:${port}`}
      subtitle={`端口 ${port} · ${time}`}
    >
      <div className="mt-3">
        <p className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{probe.elapsedMs} ms</p>
        <p className="text-muted-foreground mt-1.5 text-xs">连接耗时</p>
      </div>
    </ResultFrame>
  );
}

function FailedResult({ probe, stale }: { probe: NetworkProbeResult; stale: boolean }) {
  const { request } = probe;
  const time = formatClock(probe.capturedAt);
  const badge: { variant: BadgeProps["variant"]; label: string } =
    probe.status === "timeout"
      ? { variant: "warning", label: "超时" }
      : probe.status === "failed"
        ? {
            variant: "destructive",
            label: request.kind === "dns" ? "解析失败" : request.kind === "tcp" ? "连接失败" : "探测失败",
          }
        : { variant: "outline", label: "未完成" };
  const title = request.kind === "tcp" ? `${request.host}:${request.port ?? "—"}` : request.host;
  const subtitle =
    request.kind === "dns"
      ? `系统 DNS · ${time}`
      : request.kind === "tcp"
        ? `端口 ${request.port ?? "—"} · ${time}`
        : `ICMP · ${time}`;
  const icmpErrors =
    request.kind === "icmp" && probe.icmp
      ? Array.from(
          new Set(
            probe.icmp.targets
              .flatMap((target) => target.replies)
              .filter((reply) => reply.status !== "success" && reply.error)
              .map((reply) => reply.error as string),
          ),
        )
      : [];
  return (
    <ResultFrame
      badge={<Badge variant={badge.variant}>{badge.label}</Badge>}
      stale={stale}
      title={title}
      subtitle={subtitle}
    >
      <div className="mt-3">
        <p className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{probe.elapsedMs} ms</p>
        <p className="text-muted-foreground mt-1.5 text-xs">耗时</p>
      </div>
      {probe.message && <p className="mt-2.5 text-sm break-words">{probe.message}</p>}
      {icmpErrors.length > 0 && (
        <ul className="text-destructive mt-2 space-y-1 text-xs break-words">
          {icmpErrors.map((error, index) => (
            <li key={`${error}-${index}`}>{error}</li>
          ))}
        </ul>
      )}
      {probe.attempts.length > 0 && (
        <ul className="border-border mt-3 space-y-1 border-t pt-2 font-mono text-xs break-all">
          {probe.attempts.map((attempt, index) => (
            <li key={`${attempt.address}-${index}`}>
              <span>{attempt.address}</span>
              <span className="text-muted-foreground">
                ：{attempt.error || (request.kind === "tcp" ? "连接成功" : "成功")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </ResultFrame>
  );
}

function ProbeResultView({
  probe,
  stale,
  onSwitchTcp,
}: {
  probe: NetworkProbeResult;
  stale: boolean;
  onSwitchTcp: () => void;
}) {
  const icmp = probe.icmp;
  if (probe.request.kind === "icmp" && icmp && (probe.status === "success" || probe.status === "timeout")) {
    return <IcmpResult probe={probe} icmp={icmp} stale={stale} onSwitchTcp={onSwitchTcp} />;
  }
  if (probe.request.kind !== "icmp" && probe.status === "success") {
    return <ResolvedResult probe={probe} stale={stale} />;
  }
  return <FailedResult probe={probe} stale={stale} />;
}

function ProbeCard({
  kind,
  host,
  port,
  timeoutMs,
  probing,
  probe,
  probeError,
  stale,
  onKindChange,
  onHostChange,
  onPortChange,
  onTimeoutChange,
  onSubmit,
  onSwitchTcp,
}: {
  kind: NetworkProbeKind;
  host: string;
  port: string;
  timeoutMs: string;
  probing: boolean;
  probe: NetworkProbeResult | null;
  probeError: string | null;
  stale: boolean;
  onKindChange: (next: NetworkProbeKind) => void;
  onHostChange: (value: string) => void;
  onPortChange: (value: string) => void;
  onTimeoutChange: (value: string) => void;
  onSubmit: () => void;
  onSwitchTcp: () => void;
}) {
  const KindIcon = PROBE_ICON[kind];
  const trimmedHost = host.trim();
  const runningTarget = kind === "tcp" ? `${trimmedHost || "—"}:${port.trim() || "—"}` : trimmedHost || "—";
  return (
    <Card as="section" aria-labelledby="diagnostics-probe-title" className="@container/probe min-w-0">
      <CardContent className="space-y-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-md"
              aria-hidden="true"
            >
              <Activity className="size-4" />
            </span>
            <h3 id="diagnostics-probe-title" className="text-base font-semibold tracking-tight">
              指定目标探测
            </h3>
          </div>
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs">
            <Shield className="size-3.5" aria-hidden="true" />
            不经代理
          </span>
        </div>
        <div className="grid items-start gap-4 @min-[40rem]/probe:grid-cols-[minmax(16rem,0.9fr)_minmax(0,1.1fr)]">
          <form
            noValidate
            className="min-w-0 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <div className="space-y-1.5">
              <Label id="diagnostic-kind-label" className="text-xs">
                探测类型
              </Label>
              <ToggleGroup
                type="single"
                value={kind}
                onValueChange={(value) => {
                  if (value) onKindChange(value as NetworkProbeKind);
                }}
                disabled={probing}
                aria-labelledby="diagnostic-kind-label"
                size="sm"
                className="bg-muted flex w-full min-w-0 flex-nowrap items-center gap-0.5 rounded-md p-0.5"
              >
                <ToggleGroupItem
                  value="icmp"
                  className="data-checked:bg-control data-checked:text-foreground h-8 min-w-0 flex-1 rounded-sm px-1.5 text-[13px] whitespace-nowrap data-checked:shadow-[var(--shadow-raised)]"
                >
                  ICMP Ping
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="dns"
                  className="data-checked:bg-control data-checked:text-foreground h-8 min-w-0 flex-1 rounded-sm px-1.5 text-[13px] whitespace-nowrap data-checked:shadow-[var(--shadow-raised)]"
                >
                  DNS 解析
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="tcp"
                  className="data-checked:bg-control data-checked:text-foreground h-8 min-w-0 flex-1 rounded-sm px-1.5 text-[13px] whitespace-nowrap data-checked:shadow-[var(--shadow-raised)]"
                >
                  TCP 连接
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="diagnostic-host" className="text-xs">
                目标 IP 或域名
              </Label>
              <div className="relative">
                <Globe
                  className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  id="diagnostic-host"
                  value={host}
                  onChange={(event) => onHostChange(event.target.value)}
                  placeholder="例如 223.5.5.5 或 example.com"
                  disabled={probing}
                  maxLength={253}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={probeError ? true : undefined}
                  aria-describedby={probeError ? "diagnostic-probe-error" : undefined}
                  className="pl-8 font-mono"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div className="w-32 space-y-1.5">
                <Label htmlFor="diagnostic-timeout" className="text-xs">
                  总超时
                </Label>
                <div className="relative">
                  <Input
                    id="diagnostic-timeout"
                    value={timeoutMs}
                    onChange={(event) => onTimeoutChange(event.target.value)}
                    inputMode="numeric"
                    disabled={probing}
                    aria-describedby={kind === "icmp" ? "diagnostic-timeout-hint" : undefined}
                    className="pr-9 font-mono tabular-nums"
                  />
                  <span
                    className="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs"
                    aria-hidden="true"
                  >
                    ms
                  </span>
                </div>
              </div>
              {kind === "tcp" && (
                <div className="w-28 space-y-1.5">
                  <Label htmlFor="diagnostic-port" className="text-xs">
                    TCP 端口
                  </Label>
                  <Input
                    id="diagnostic-port"
                    value={port}
                    onChange={(event) => onPortChange(event.target.value)}
                    inputMode="numeric"
                    disabled={probing}
                    placeholder="443"
                    aria-invalid={probeError ? true : undefined}
                    aria-describedby={probeError ? "diagnostic-probe-error" : undefined}
                    className="font-mono tabular-nums"
                  />
                </div>
              )}
              {kind === "icmp" && (
                <p id="diagnostic-timeout-hint" className="text-muted-foreground pb-2.5 text-xs">
                  含域名解析
                </p>
              )}
            </div>
            {probeError && (
              <p id="diagnostic-probe-error" role="alert" className="text-destructive text-xs break-words">
                {probeError}
              </p>
            )}
            <Button type="submit" disabled={probing} className="min-w-28">
              {probing ? (
                <>
                  <Spinner size="sm" decorative />
                  {BUSY_LABEL[kind]}
                </>
              ) : (
                <>
                  <KindIcon className="size-4" aria-hidden="true" />
                  {START_LABEL[kind]}
                </>
              )}
            </Button>
          </form>
          <div className="border-border flex min-h-[17rem] min-w-0 flex-col rounded-lg border bg-[var(--surface-inset)] p-4">
            {probing ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center"
              >
                <Spinner size="lg" decorative />
                <p className="text-sm font-semibold">{RUNNING_TITLE[kind]}</p>
                <p className="text-muted-foreground font-mono text-xs break-all tabular-nums">
                  {`${runningTarget} · 总超时 ${timeoutMs.trim() || "—"} ms`}
                </p>
              </div>
            ) : probe ? (
              <ProbeResultView probe={probe} stale={stale} onSwitchTcp={onSwitchTcp} />
            ) : (
              <EmptyState
                className="min-h-48 flex-1 border-0 bg-transparent px-2 py-4"
                illustration={<DrawerArt className="w-[160px]" />}
                title={STATE_COPY.empty.title}
                description="输入目标 IP 或域名后发起探测，结果会显示在这里。"
                quote={STATE_COPY.empty.quote}
                quoteBy={STATE_COPY.empty.quoteBy}
              />
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function FlushDnsDialog({
  open,
  flushing,
  error,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  flushing: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        aria-busy={flushing || undefined}
        onEscapeKeyDown={(event) => {
          if (flushing) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <div className="flex items-center gap-3">
            <span
              className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-md"
              aria-hidden="true"
            >
              <RotateCw className="size-5" />
            </span>
            <AlertDialogTitle>刷新 DNS 缓存？</AlertDialogTitle>
          </div>
          <AlertDialogDescription>清理本机 DNS 解析缓存；下一次域名解析会重新向 DNS 查询。</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="border-border space-y-2 rounded-md border bg-[var(--surface-inset)] p-3 text-sm">
          <p className="flex items-start gap-2">
            <CheckCircle2 className="text-primary mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium">会清理</span> 本机 DNS 解析缓存
            </span>
          </p>
          <p className="flex items-start gap-2">
            <Shield className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium">不会修改</span> DNS 服务器、hosts、系统代理或已经建立的连接
            </span>
          </p>
        </div>
        {error && (
          <div
            role="alert"
            className="border-destructive/30 bg-destructive-surface text-destructive flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 break-words">
              <span className="font-semibold">刷新失败：</span>
              {error}
            </p>
          </div>
        )}
        <AlertDialogFooter>
          <Button type="button" variant="outline" disabled={flushing} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button type="button" disabled={flushing} aria-busy={flushing || undefined} onClick={onConfirm}>
            {flushing ? (
              <>
                <Spinner size="sm" decorative />
                正在刷新…
              </>
            ) : (
              "刷新 DNS 缓存"
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function NetworkDiagnosticsPanel() {
  const [report, setReport] = useState<NetworkDiagnostics | null>(null);
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState<string | null>(null);
  const [probe, setProbe] = useState<NetworkProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [kind, setKind] = useState<NetworkProbeKind>("icmp");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [timeoutMs, setTimeoutMs] = useState("3000");
  const [routesExpanded, setRoutesExpanded] = useState(false);
  const [routeQuery, setRouteQuery] = useState("");
  const [flushOpen, setFlushOpen] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [flushError, setFlushError] = useState<string | null>(null);
  const [flushDoneAt, setFlushDoneAt] = useState<string | null>(null);
  const alive = useRef(true);
  const readLock = useRef(false);
  const probeLock = useRef(false);
  const flushLock = useRef(false);

  useEffect(() => {
    alive.current = true;
    if (!readLock.current) {
      readLock.current = true;
      void (async () => {
        try {
          const result = await readNetworkDiagnostics();
          if (alive.current) setReport(result);
        } catch (cause) {
          if (alive.current) setReadError(formatError(cause));
        } finally {
          readLock.current = false;
          if (alive.current) setReading(false);
        }
      })();
    }
    return () => {
      alive.current = false;
    };
  }, []);

  async function read() {
    if (readLock.current) return;
    readLock.current = true;
    setReading(true);
    setReadError(null);
    try {
      const result = await readNetworkDiagnostics();
      if (alive.current) setReport(result);
    } catch (cause) {
      if (alive.current) setReadError(formatError(cause));
    } finally {
      readLock.current = false;
      if (alive.current) setReading(false);
    }
  }

  function changeKind(next: NetworkProbeKind) {
    if (probing || next === kind) return;
    setKind(next);
    setProbeError(null);
  }

  function switchToTcp() {
    if (probing) return;
    setKind("tcp");
    setProbeError(null);
  }

  function validateTarget(value: string): string | null {
    if (!value || value.length > 253 || /[\s/\\'";@]/.test(value)) {
      return "请输入 IP 或域名，不含协议、路径或空白。";
    }
    const looksLikeIpv6 =
      value.includes(":") && /^[0-9a-fA-F:]+$/.test(value) && value.indexOf(":") !== value.lastIndexOf(":");
    if (looksLikeIpv6) return null;
    const domain = value.endsWith(".") ? value.slice(0, -1) : value;
    const labels = domain.split(".");
    const valid =
      domain.length > 0 &&
      domain.length <= 253 &&
      labels.every(
        (label) => label.length > 0 && label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label),
      );
    if (!valid) return "请输入 IP 或 ASCII 域名；域名标签仅含字母、数字和连字符，且首尾不能为连字符。";
    return null;
  }

  async function inspectTarget() {
    if (probeLock.current) return;
    const trimmed = host.trim();
    const timeout = Number(timeoutMs.trim());
    const targetError = validateTarget(trimmed);
    if (targetError) {
      setProbeError(targetError);
      return;
    }
    if (!/^\d+$/.test(timeoutMs.trim()) || !Number.isInteger(timeout) || timeout < 250 || timeout > 10000) {
      setProbeError("超时必须在 250–10,000 毫秒之间。");
      return;
    }
    const targetPort = Number(port.trim());
    if (kind === "tcp" && (!/^\d+$/.test(port.trim()) || targetPort < 1 || targetPort > 65535)) {
      setProbeError("TCP 端口必须在 1–65535 之间。");
      return;
    }
    const request: NetworkProbeRequest =
      kind === "tcp"
        ? { kind, host: trimmed, port: targetPort, timeoutMs: timeout }
        : { kind, host: trimmed, timeoutMs: timeout };
    probeLock.current = true;
    setProbing(true);
    setProbeError(null);
    try {
      const result = await runNetworkProbe(request);
      if (alive.current) setProbe(result);
    } catch (cause) {
      if (alive.current) setProbeError(formatError(cause));
    } finally {
      probeLock.current = false;
      if (alive.current) setProbing(false);
    }
  }

  function copyReport() {
    if (!report) return;
    void copyTextToClipboard(formatDiagnostics(report, probe), { successMessage: "诊断结果已复制" });
  }

  function openFlushDialog() {
    setFlushError(null);
    setFlushOpen(true);
  }

  function changeFlushOpen(open: boolean) {
    if (!open) {
      if (flushLock.current || flushing) return;
      setFlushError(null);
      setFlushOpen(false);
      return;
    }
    setFlushError(null);
    setFlushOpen(true);
  }

  async function confirmFlush() {
    if (flushLock.current) return;
    flushLock.current = true;
    setFlushing(true);
    setFlushError(null);
    setFlushDoneAt(null);
    try {
      await flushDnsCache();
      if (alive.current) {
        setFlushDoneAt(new Date().toISOString());
        setFlushError(null);
        setFlushOpen(false);
      }
    } catch (cause) {
      if (alive.current) setFlushError(formatError(cause));
    } finally {
      flushLock.current = false;
      if (alive.current) setFlushing(false);
    }
  }

  function toggleRoutes() {
    const next = !routesExpanded;
    setRoutesExpanded(next);
    if (!next) setRouteQuery("");
  }

  const stale =
    probe != null &&
    (probe.request.kind !== kind ||
      probe.request.host !== host.trim() ||
      probe.request.timeoutMs !== Number(timeoutMs.trim()) ||
      (kind === "tcp" && probe.request.port !== Number(port.trim())));

  return (
    <div className="@container/diagnostics space-y-3">
      <DiagnosticsOverview
        report={report}
        reading={reading}
        readError={readError}
        onRead={() => void read()}
        onCopy={copyReport}
      />
      {report && readError && !reading && (
        <div
          role="alert"
          className="border-destructive/30 bg-destructive-surface text-destructive flex items-start gap-2 rounded-md border px-3 py-2 text-sm"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 break-words">
            <span className="font-semibold">读取失败：</span>
            {readError}
            <span className="opacity-80">（已保留上次读取结果）</span>
          </p>
        </div>
      )}
      <div className="grid items-start gap-3 @min-[73.75rem]/diagnostics:grid-cols-[minmax(0,500fr)_minmax(0,800fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          {report ? (
            <>
              <AdaptersCard section={report.adapters} />
              <DnsCard section={report.dns} flushDoneAt={flushDoneAt} onRefresh={openFlushDialog} />
              <ProxyCard section={report.proxy} />
            </>
          ) : readError && !reading ? (
            <QueryErrorState
              title="诊断状态读取失败"
              error={readError}
              description={readError}
              onRetry={() => void read()}
              retryLabel="重新读取"
            />
          ) : (
            <div className="flex flex-col gap-3" aria-busy="true">
              <AdaptersCardSkeleton />
              <DnsCardSkeleton />
              <ProxyCardSkeleton />
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <ProbeCard
            kind={kind}
            host={host}
            port={port}
            timeoutMs={timeoutMs}
            probing={probing}
            probe={probe}
            probeError={probeError}
            stale={stale}
            onKindChange={changeKind}
            onHostChange={(value) => {
              setHost(value);
              setProbeError(null);
            }}
            onPortChange={(value) => {
              setPort(value);
              setProbeError(null);
            }}
            onTimeoutChange={(value) => {
              setTimeoutMs(value);
              setProbeError(null);
            }}
            onSubmit={() => void inspectTarget()}
            onSwitchTcp={switchToTcp}
          />
          {report ? (
            <RoutesCard
              section={report.routes}
              expanded={routesExpanded}
              query={routeQuery}
              onToggle={toggleRoutes}
              onQueryChange={setRouteQuery}
            />
          ) : !readError || reading ? (
            <RoutesCardSkeleton />
          ) : null}
        </div>
      </div>
      <FlushDnsDialog
        open={flushOpen}
        flushing={flushing}
        error={flushError}
        onOpenChange={changeFlushOpen}
        onConfirm={() => void confirmFlush()}
      />
    </div>
  );
}
