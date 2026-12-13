import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded port list is focusable for keyboard scrolling. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, RefreshCw, Search, Skull } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { FadeIn } from "@/components/layout/motion";
import { TablePageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import {
  DataTableCard,
  DataTableCell,
  DataTableFilterField,
  DataTableHead,
  DataTableHeaderRow,
  DataTableRow,
  DataTableSegmentedFilter,
  dataTableLayout,
} from "@/components/layout/DataTableCard";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { DataGridHead, DataGridHeader, DataGridScrollRegion } from "@/components/ui/data-grid";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PortMonitorPanel } from "@/components/ports/PortMonitorPanel";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useKillPortProcessMutation } from "@/hooks/useMutations";
import { usePortListenersQuery, usePortLookupQuery } from "@/hooks/usePortsQueries";
import { usePortForwardsQuery } from "@/hooks/usePortForwardQueries";
import { useNavigate } from "react-router-dom";
import { ROUTES } from "@/lib/routes";
import { useGeneralSettingsQuery } from "@/hooks/useQueries";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import type { KillProcessPreviewDto, PortListenerDto } from "@/types/ports";
import { previewKillPortProcess } from "@/lib/tauri-commands";

const AUTO_REFRESH_MS = 30_000;
const PAGE_SIZE = 30;

const EMPTY_COPY = STATE_COPY.empty;
const NO_RESULTS_COPY = STATE_COPY["no-results"];

type ProtocolFilter = "all" | "TCP" | "UDP";

const CATEGORY_LABELS: Record<string, string> = {
  system: "系统",
  dev_server: "开发服务",
  database: "数据库",
  remote_access: "远程访问",
  proxy: "代理",
  mcp: "MCP",
  unknown: "未知",
};

function parsePortInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const port = Number(trimmed);
  if (port < 1 || port > 65535) return null;
  return port;
}

function matchesFilter(row: PortListenerDto, filter: string): boolean {
  const q = filter.trim().toLowerCase();
  if (!q) return true;
  return (
    String(row.port).includes(q) ||
    row.process_name.toLowerCase().includes(q) ||
    row.local_address.toLowerCase().includes(q) ||
    (row.service_name?.toLowerCase().includes(q) ?? false) ||
    (row.category?.toLowerCase().includes(q) ?? false) ||
    String(row.pid).includes(q)
  );
}

function categoryBadge(category: string | null | undefined) {
  if (!category || category === "unknown") return null;
  return (
    <Badge variant="outline" className="text-[10px] font-normal">
      {CATEGORY_LABELS[category] ?? category}
    </Badge>
  );
}

function riskBadge(level: PortListenerDto["risk_level"], reason: string | null | undefined) {
  if (!level || level === "none") return null;
  const variant = level === "critical" ? "destructive" : level === "warning" ? "warning" : "secondary";
  const label = level === "critical" ? "高危" : level === "warning" ? "警告" : "提示";
  const badge = (
    <Badge variant={variant} className="text-[10px]">
      {label}
    </Badge>
  );
  if (reason) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`风险原因：${label}`}
            className="focus-windows inline-flex cursor-help rounded-sm border-0 bg-transparent p-0"
          >
            {badge}
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">{reason}</TooltipContent>
      </Tooltip>
    );
  }
  return badge;
}

function KillProcessDialog({
  open,
  listener,
  preview,
  onOpenChange,
  onConfirm,
  killing,
}: {
  open: boolean;
  listener: PortListenerDto | null;
  preview: KillProcessPreviewDto | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (force: boolean) => void;
  killing: boolean;
}) {
  const [force, setForce] = useState(false);

  const handleOpenChange = (next: boolean) => {
    if (!next) setForce(false);
    onOpenChange(next);
  };

  if (!listener) return null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} busy={killing}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>确认结束进程</DialogTitle>
          <DialogDescription>
            即将结束占用端口 {listener.port} 的进程。未保存的数据可能丢失，此操作不可撤销。
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="space-y-3 py-2 text-sm">
            <div className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1">
              <span className="text-muted-foreground">进程名</span>
              <span className="font-mono">{listener.process_name}</span>
              <span className="text-muted-foreground">PID</span>
              <span className="font-mono">{listener.pid}</span>
              <span className="text-muted-foreground">地址</span>
              <span className="font-mono">
                {listener.local_address}:{listener.port}
              </span>
              <span className="text-muted-foreground">协议</span>
              <span className="font-mono">{listener.protocol}</span>
              <span className="text-muted-foreground">程序路径</span>
              <span className="font-mono break-all">{preview?.executable_path}</span>
            </div>
            <div className="space-y-1">
              <p>此进程当前占用的全部监听端口：</p>
              <div
                role="region"
                aria-label="此进程占用的监听端口，可键盘滚动"
                tabIndex={0}
                className="focus-windows max-h-32 overflow-auto"
              >
                <ul className="font-mono text-xs">
                  {preview?.listeners.map((row) => (
                    <li key={`${row.protocol}:${row.local_address}:${row.port}`}>
                      {row.protocol} {row.local_address}:{row.port}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-muted-foreground text-xs">
                确认在 60
                秒内有效；端口或进程身份变化后需要重新预览。普通退出仅请求关闭程序窗口，无窗口的服务请先在所属终端停止。
              </p>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Checkbox
                id="kill-force"
                checked={force}
                disabled={killing}
                onCheckedChange={(v) => setForce(v === true)}
              />
              <Label htmlFor="kill-force" className="cursor-pointer font-normal">
                强制结束（无法优雅退出时使用）
              </Label>
            </div>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={killing}>
            取消
          </Button>
          <Button variant="destructive" onClick={() => onConfirm(force)} disabled={killing || !preview}>
            {killing ? <Spinner className="mr-2 size-4" /> : null}
            结束进程
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PortsListPanel({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [filterText, setFilterText] = useState("");
  const [protocolFilter, setProtocolFilter] = useState<ProtocolFilter>("all");
  const [page, setPage] = useState(1);
  const [lookupInput, setLookupInput] = useState("");
  const [lookupPortNum, setLookupPortNum] = useState<number | null>(null);
  const [lookupValidationError, setLookupValidationError] = useState<string | null>(null);
  const {
    data: lookupResult,
    isFetching: lookupLoading,
    error: lookupQueryError,
    refetch: refetchLookup,
  } = usePortLookupQuery(lookupPortNum, lookupPortNum !== null);
  const lookupError = lookupValidationError ?? (lookupQueryError ? String(lookupQueryError) : null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [killTarget, setKillTarget] = useState<PortListenerDto | null>(null);
  const [killPreview, setKillPreview] = useState<KillProcessPreviewDto | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const previewInFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const { data: generalSettings } = useGeneralSettingsQuery();
  const mcpPort = generalSettings?.mcp_port ?? 12806;

  // 端口属于哪条隧道：只认运行中的隧道，避免把历史配置也标出来。
  const routerNavigate = useNavigate();
  const forwards = usePortForwardsQuery();
  const forwardByPort = useMemo(() => {
    const map = new Map<number, { name: string; host: string }>();
    for (const tunnel of forwards.data ?? []) {
      if (tunnel.status === "running") map.set(tunnel.listenPort, { name: tunnel.name, host: tunnel.hostAlias });
    }
    return map;
  }, [forwards.data]);

  const {
    data: listeners = [],
    isLoading,
    isFetching,
    error,
    dataUpdatedAt,
    refetch,
  } = usePortListenersQuery({
    refetchInterval: autoRefresh ? AUTO_REFRESH_MS : false,
  });

  const killMutation = useKillPortProcessMutation();
  useEffect(() => {
    onBusyChange(previewing || killTarget !== null || killMutation.isPending);
  }, [previewing, killTarget, killMutation.isPending, onBusyChange]);

  const filtered = useMemo(() => {
    return listeners.filter((row) => {
      if (protocolFilter !== "all" && row.protocol !== protocolFilter) return false;
      return matchesFilter(row, filterText);
    });
  }, [listeners, filterText, protocolFilter]);

  const riskyCount = useMemo(
    () => filtered.filter((r) => r.risk_level === "critical" || r.risk_level === "warning").length,
    [filtered],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const [previousFilters, setPreviousFilters] = useState({ filterText, protocolFilter });
  if (previousFilters.filterText !== filterText || previousFilters.protocolFilter !== protocolFilter) {
    setPreviousFilters({ filterText, protocolFilter });
    setPage(1);
  }
  if (page > totalPages) setPage(totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const handleLookup = useCallback(async () => {
    if (lookupLoading) return;
    const port = parsePortInput(lookupInput);
    if (port == null) {
      setLookupValidationError("请输入有效端口号（1–65535）");
      setLookupPortNum(null);
      return;
    }
    setLookupValidationError(null);
    if (port === lookupPortNum) await refetchLookup();
    else setLookupPortNum(port);
  }, [lookupInput, lookupLoading, lookupPortNum, refetchLookup]);

  const handlePreviewKill = async (listener: PortListenerDto) => {
    if (previewInFlight.current || killMutation.isPending) return;
    previewInFlight.current = true;
    setPreviewing(true);
    try {
      const preview = await previewKillPortProcess(listener);
      if (!mounted.current) return;
      setKillPreview(preview);
      setKillTarget(listener);
    } catch (err) {
      if (mounted.current) notifyOperationError("无法确认进程", err);
    } finally {
      previewInFlight.current = false;
      if (mounted.current) setPreviewing(false);
    }
  };

  const handleKill = async (force: boolean) => {
    if (!killTarget || !killPreview || killMutation.isPending) return;
    try {
      const result = await killMutation.mutateAsync({
        pid: killTarget.pid,
        force,
        confirmToken: killPreview.confirm_token,
      });
      notifyOperationSuccess("进程已结束", result.message);
      setKillTarget(null);
      setKillPreview(null);
    } catch (err) {
      notifyOperationError("结束进程失败", err);
      // Backend consumes each confirmation once, including failed attempts.
      setKillTarget(null);
      setKillPreview(null);
    }
  };

  if (isLoading) {
    return (
      <div>
        <TablePageSkeleton />
      </div>
    );
  }

  if (error && !dataUpdatedAt) {
    return (
      <div>
        <QueryErrorState title="加载失败" error={error} onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div>
        {error && (
          <QueryErrorState title="刷新端口失败，显示上次已知状态" error={error} onRetry={() => void refetch()} />
        )}
        {riskyCount > 0 && (
          <Alert variant="destructive" className="mb-4">
            <AlertTriangle className="size-4" />
            <AlertTitle>发现 {riskyCount} 个高风险或警告端口</AlertTitle>
            <AlertDescription>以下端口监听所有网卡或属于敏感服务，建议检查绑定地址与防火墙策略。</AlertDescription>
          </Alert>
        )}

        <FadeIn>
          <Card className="mb-4">
            <CardContent className="flex flex-wrap items-end gap-3 p-4">
              <div className="min-w-[10rem] flex-1 space-y-2">
                <Label htmlFor="port-lookup">按端口查询</Label>
                <div className="mcp-port-input-wrap max-w-[12rem]">
                  <Input
                    id="port-lookup"
                    className="font-mono"
                    inputMode="numeric"
                    placeholder="例如 5173"
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleLookup();
                    }}
                  />
                </div>
              </div>
              <Button onClick={() => void handleLookup()} disabled={lookupLoading}>
                {lookupLoading ? <Spinner className="mr-2 size-4" /> : <Search className="mr-2 size-4" />}
                查询
              </Button>
              <div className="ml-auto flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Switch id="ports-auto-refresh" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
                  <Label htmlFor="ports-auto-refresh" className="cursor-pointer text-sm font-normal">
                    自动刷新（30s）
                  </Label>
                </div>
                <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
                  {isFetching ? <Spinner className="mr-2 size-4" /> : <RefreshCw className="mr-2 size-4" />}
                  刷新
                </Button>
              </div>
              {lookupResult && !lookupError && (
                <p className="text-muted-foreground w-full text-sm">
                  端口 <span className="font-mono">{lookupResult.port}</span>
                  {lookupResult.in_use ? ` 被 ${lookupResult.listeners.length} 个进程占用` : " 当前未被占用"}
                </p>
              )}
              {lookupError && <p className="text-destructive w-full text-sm">{lookupError}</p>}
            </CardContent>
          </Card>
        </FadeIn>

        <DataTableCard
          className="mb-4"
          flush
          toolbar={
            <>
              <DataTableFilterField label="筛选" htmlFor="ports-filter">
                <Input
                  id="ports-filter"
                  placeholder="按端口、进程名、服务名筛选…"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </DataTableFilterField>
              <DataTableSegmentedFilter label="协议">
                <Tabs value={protocolFilter} onValueChange={(v) => setProtocolFilter(v as ProtocolFilter)}>
                  <TabsList>
                    <TabsTrigger value="all">全部</TabsTrigger>
                    <TabsTrigger value="TCP">TCP</TabsTrigger>
                    <TabsTrigger value="UDP">UDP</TabsTrigger>
                  </TabsList>
                </Tabs>
              </DataTableSegmentedFilter>
            </>
          }
          footer={
            filtered.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span role="status" aria-live="polite" aria-atomic="true">
                  共 {filtered.length} 条{protocolFilter !== "all" ? `（${protocolFilter}）` : ""}
                  ，第 {safePage} / {totalPages} 页
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    ref={previousRef}
                    variant="outline"
                    size="sm"
                    disabled={safePage <= 1}
                    onClick={(e) => navigate("previous", e.currentTarget, () => setPage((p) => Math.max(1, p - 1)))}
                  >
                    <ChevronLeft className="size-4" />
                    上一页
                  </Button>
                  <Button
                    ref={nextRef}
                    variant="outline"
                    size="sm"
                    disabled={safePage >= totalPages}
                    onClick={(e) =>
                      navigate("next", e.currentTarget, () => setPage((p) => Math.min(totalPages, p + 1)))
                    }
                  >
                    下一页
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
            ) : undefined
          }
        >
          <div className="relative">
            {filtered.length === 0 ? (
              listeners.length === 0 ? (
                <EmptyState
                  className={dataTableLayout.emptyState}
                  illustration={<DrawerArt className="w-[160px]" />}
                  title={EMPTY_COPY.title}
                  description="系统里现在没有进程在监听端口。"
                  quote={EMPTY_COPY.quote}
                  quoteBy={EMPTY_COPY.quoteBy}
                />
              ) : (
                <EmptyState
                  className={dataTableLayout.emptyState}
                  illustration={<SearchArt className="w-[160px]" />}
                  title={NO_RESULTS_COPY.title}
                  description="当前筛选条件没有命中任何监听项。"
                  quote={NO_RESULTS_COPY.quote}
                  quoteBy={NO_RESULTS_COPY.quoteBy}
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setFilterText("");
                        setProtocolFilter("all");
                      }}
                    >
                      {NO_RESULTS_COPY.action}
                    </Button>
                  }
                />
              )
            ) : (
              <DataGridScrollRegion label="端口监听列表，可横向滚动" axis="horizontal">
                <DataGridRecords
                  unwrapped
                  aria-label="端口监听列表"
                  records={pageRows.map((row, rowIndex) => {
                    const isMcp = row.port === mcpPort || row.category === "mcp";
                    const rowKey = `${row.protocol}-${row.local_address}-${row.port}-${row.pid}`;
                    const rowVariant =
                      row.risk_level === "critical" ? "critical" : row.risk_level === "warning" ? "warning" : "default";
                    return {
                      id: String(rowKey),
                      cells: [
                        <DataTableCell align="left" className="font-mono text-xs">
                          {row.protocol}
                        </DataTableCell>,
                        <DataTableCell align="left" className="font-mono text-xs">
                          {row.local_address}
                        </DataTableCell>,
                        <DataGridHead scope="row" className="px-3 py-2 text-center font-mono text-xs">
                          <span className="inline-flex items-center justify-center gap-1.5">
                            {row.port}
                            {isMcp && (
                              <Badge variant="secondary" className="text-[10px]">
                                MCP
                              </Badge>
                            )}
                            {forwardByPort.get(row.port) && (
                              <button
                                type="button"
                                title={`端口转发：${forwardByPort.get(row.port)!.name}（${forwardByPort.get(row.port)!.host}）`}
                                onClick={() => routerNavigate(ROUTES.portForward)}
                              >
                                <Badge variant="success" className="text-[10px]">
                                  转发
                                </Badge>
                              </button>
                            )}
                          </span>
                        </DataGridHead>,
                        <DataTableCell className="text-xs">
                          <span className="inline-flex flex-wrap items-center justify-center gap-1">
                            {row.service_name && <span className="font-mono">{row.service_name}</span>}
                            {categoryBadge(row.category)}
                          </span>
                        </DataTableCell>,
                        <DataTableCell className="text-xs">
                          {riskBadge(row.risk_level, row.risk_reason)}
                          {row.risk_reason && row.risk_level !== "critical" && row.risk_level !== "warning" && (
                            <span className="text-muted-foreground ml-1 text-[10px]">{row.risk_reason}</span>
                          )}
                        </DataTableCell>,
                        <DataTableCell className="font-mono text-xs">{row.pid}</DataTableCell>,
                        <DataTableCell align="left" className="font-mono text-xs">
                          {row.process_name}
                        </DataTableCell>,
                        <DataTableCell align="right">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive"
                            data-agent-confirm={`结束进程 PID ${row.pid}（${row.process_name}）`}
                            disabled={row.pid < 100 || killMutation.isPending || previewing}
                            onClick={() => void handlePreviewKill(row)}
                          >
                            <Skull className="mr-1 size-3.5" />
                            结束进程
                          </Button>
                        </DataTableCell>,
                      ],
                      renderRow: (__gridCells: DataGridRowContent) => (
                        <DataTableRow variant={rowVariant} staggerIndex={rowIndex}>
                          {__gridCells}
                        </DataTableRow>
                      ),
                    };
                  })}
                  header={
                    <>
                      <DataGridHeader>
                        <DataTableHeaderRow>
                          <DataTableHead align="left">协议</DataTableHead>
                          <DataTableHead align="left">地址</DataTableHead>
                          <DataTableHead>端口</DataTableHead>
                          <DataTableHead>服务</DataTableHead>
                          <DataTableHead>风险</DataTableHead>
                          <DataTableHead>PID</DataTableHead>
                          <DataTableHead>进程名</DataTableHead>
                          <DataTableHead align="right">操作</DataTableHead>
                        </DataTableHeaderRow>
                      </DataGridHeader>
                    </>
                  }
                />
              </DataGridScrollRegion>
            )}
          </div>
        </DataTableCard>
        <KillProcessDialog
          key={killPreview?.confirm_token ?? "closed"}
          open={killTarget != null}
          listener={killTarget}
          preview={killPreview}
          onOpenChange={(open) => {
            if (!open) {
              setKillTarget(null);
              setKillPreview(null);
            }
          }}
          onConfirm={(force) => void handleKill(force)}
          killing={killMutation.isPending}
        />
      </div>
    </TooltipProvider>
  );
}

export default function PortsPage() {
  const [busy, setBusy] = useState(false);
  return (
    <PageShell wide>
      <ToolPageHead title="端口管理" />
      <Tabs defaultValue="listeners">
        <TabsList>
          <TabsTrigger value="listeners">监听列表</TabsTrigger>
          <TabsTrigger value="monitor" disabled={busy}>
            变化监测
          </TabsTrigger>
        </TabsList>
        <TabsContent value="listeners">
          <PortsListPanel onBusyChange={setBusy} />
        </TabsContent>
        <TabsContent value="monitor">
          <PortMonitorPanel />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
