import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useEc2Tracking } from "@/hooks/useEc2Tracking";
import {
  MoreHorizontal,
  Power,
  PowerOff,
  RefreshCw,
  RotateCw,
  Search,
  ServerCrash,
  Info,
  Network,
  Terminal,
} from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { TablePageSkeleton, TableRowsSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt, SlotArt } from "@/components/layout/state-art";
import { Ec2InstanceTable, type Ec2InstanceRow } from "@/components/ec2/Ec2InstanceTable";
import { Ec2SshBindDialog } from "@/components/ec2/Ec2SshBindDialog";
import { Ec2SshBindingCell } from "@/components/ec2/Ec2SshBindingCell";
import { DiagnosticsDialog } from "@/components/diagnostics/DiagnosticsDialog";
import { StatusBadge } from "@/components/layout/StatusBadge";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEc2RebootMutation, useEc2StartMutation, useEc2StopMutation } from "@/hooks/useMutations";
import { useEc2Instances, useEc2Tenants } from "@/hooks/useQueries";
import {
  useBindEc2Ssh,
  useCreateEc2SshHost,
  useEc2SshBindings,
  useSyncAllEc2Ssh,
  useSyncEc2Ssh,
  useUnbindEc2Ssh,
} from "@/hooks/useEc2Ssh";
import { useSshConfigQuery } from "@/hooks/useSshConfigQueries";
import { summarizeSync } from "@/lib/ec2-ssh";
import { watchEc2SshAfterStart } from "@/lib/ec2-ssh-api";
import { openSshSession } from "@/lib/ssh-session-api";
import { directiveOf, parseSshConfig } from "@/lib/ssh-config";
import type { Ec2SshBinding } from "@/types/ec2-ssh";
import { getEc2InstanceDetail } from "@/lib/tauri-commands";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import { parseConnectionError } from "@/lib/connection-error";
import { getAlwaysShowTableActions } from "@/lib/toolbox-storage";
import { cn } from "@/lib/utils";
import { STATE_COPY } from "@/lib/state-copy";
import type { Ec2Detail } from "@/types/modals";

function safeState(s: string | null | undefined): string {
  const v = String(s ?? "").toLowerCase();
  const t = v.replace(/[^a-z0-9_-]/g, "");
  return t || "unknown";
}

export default function Ec2Page({ embedded = false }: { embedded?: boolean }) {
  const Container = embedded ? Fragment : PageShell;
  const { showConfirm, showEc2Detail } = useModals();
  const startMutation = useEc2StartMutation();
  const stopMutation = useEc2StopMutation();
  const rebootMutation = useEc2RebootMutation();
  const { data: tenants, isLoading: tenantsLoading, error: tenantsError } = useEc2Tenants();
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [instanceQuery, setInstanceQuery] = useState("");
  const tracked = useEc2Tracking(selectedTenantId);
  const {
    data: instances = [],
    isLoading: instancesLoading,
    isFetching: instancesFetching,
    error: instancesError,
    refetch: refetchInstances,
  } = useEc2Instances(selectedTenantId);
  const visibleInstances = useMemo(() => {
    const query = instanceQuery.trim().toLowerCase();
    if (!query) return instances;
    return instances.filter((instance) =>
      [instance.alias, instance.id, instance.type, instance.state, instance.ip].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  }, [instances, instanceQuery]);
  const [actionKey, setActionKey] = useState<string | null>(null);
  const alwaysShowActions = getAlwaysShowTableActions();

  const sshBindings = useEc2SshBindings();
  const sshConfig = useSshConfigQuery(null);
  const bindSsh = useBindEc2Ssh();
  const unbindSsh = useUnbindEc2Ssh();
  const syncSsh = useSyncEc2Ssh();
  const syncAllSsh = useSyncAllEc2Ssh();
  const createSshHost = useCreateEc2SshHost();
  const [bindRow, setBindRow] = useState<Ec2InstanceRow | null>(null);
  const [bindOpen, setBindOpen] = useState(false);
  const [diagAlias, setDiagAlias] = useState("");
  const [diagOpen, setDiagOpen] = useState(false);

  const sshContent = sshConfig.data?.content ?? "";
  const sshHosts = useMemo(() => {
    if (!sshContent) return [];
    const seen = new Set<string>();
    for (const host of parseSshConfig(sshContent).hosts) {
      for (const pattern of host.patterns) {
        if (pattern && !/[*?!]/.test(pattern)) seen.add(pattern);
      }
    }
    return [...seen];
  }, [sshContent]);
  const hostNameMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!sshContent) return map;
    for (const host of parseSshConfig(sshContent).hosts) {
      const value = directiveOf(host, "HostName")?.value;
      if (!value) continue;
      for (const pattern of host.patterns) map.set(pattern, value);
    }
    return map;
  }, [sshContent]);
  const bindingMap = useMemo(() => {
    const map = new Map<string, Ec2SshBinding>();
    for (const binding of sshBindings.data ?? []) {
      if (binding.tenantId === selectedTenantId) map.set(binding.machineKey, binding);
    }
    return map;
  }, [sshBindings.data, selectedTenantId]);

  // 操作跟踪从「页面上的裸文本」改成 toast：一次操作只提示一次，最终结果仍然明确。
  const seenOps = useRef(new Map<string, string>());
  useEffect(() => {
    for (const op of tracked) {
      const key = `${op.instanceId}:${op.phase}:${op.startedAt}`;
      if (seenOps.current.get(op.instanceId) === key) continue;
      seenOps.current.set(op.instanceId, key);
      const label = op.target === "running" ? "运行" : "停止";
      if (op.phase === "complete") {
        notifyOperationSuccess("实例状态已确认", `${op.instanceId}：已确认${label}`);
      } else if (op.phase === "timeout") {
        notifyOperationError("两分钟内未确认目标状态", `${op.instanceId}：请刷新核实，勿重复提交操作。`);
      } else {
        toast.info("操作请求已受理", `${op.instanceId}：正在查询实际状态…`);
      }
    }
  }, [tracked]);

  const handleDiagnostics = (row: Ec2InstanceRow) => {
    const binding = bindingMap.get(row.key);
    if (!binding) {
      toast.info("先绑定 SSH 主机", "在「SSH 绑定」列选择要诊断的 Host");
      return;
    }
    setDiagAlias(binding.sshHost);
    setDiagOpen(true);
  };

  const handleOpenTerminal = async (row: Ec2InstanceRow) => {
    const binding = bindingMap.get(row.key);
    if (!binding) {
      toast.info("先绑定 SSH 主机", "在「SSH 绑定」列选择要连接的 Host");
      return;
    }
    try {
      await openSshSession(binding.sshHost);
    } catch (error) {
      notifyOperationError("打开终端失败", error);
    }
  };

  const handleSyncRow = async (row: Ec2InstanceRow) => {
    try {
      const result = await syncSsh.mutateAsync({ tenantId: selectedTenantId, machineKey: row.key });
      if (result.ok) notifyOperationSuccess(result.sshHost, result.message);
      else notifyOperationError("同步失败", result.message);
    } catch (error) {
      notifyOperationError("同步失败", error);
    }
  };

  if (tenants && !tenants.some((tenant) => tenant.tenant_id === selectedTenantId)) {
    const next = tenants[0]?.tenant_id ?? "";
    if (next !== selectedTenantId) {
      setSelectedTenantId(next);
      setInstanceQuery("");
    }
  }

  const withAction = async (key: string, fn: () => Promise<void>) => {
    setActionKey(key);
    try {
      await fn();
    } finally {
      setActionKey(null);
    }
  };

  const handleDetail = (tenantId: string, instanceId: string) =>
    withAction(`${instanceId}:detail`, async () => {
      try {
        const detail = await getEc2InstanceDetail(tenantId, instanceId);
        await showEc2Detail(detail as Ec2Detail);
      } catch (err) {
        notifyOperationError("获取详情失败", err);
      }
    });

  const handleStart = (tenantId: string, row: Ec2InstanceRow) =>
    withAction(`${row.id}:start`, async () => {
      try {
        await startMutation.mutateAsync({ tenantId, instanceId: row.id });
        const binding = bindingMap.get(row.key);
        if (binding?.autoSync) void watchEc2SshAfterStart(tenantId, row.key);
      } catch (err) {
        notifyOperationError("开机失败", err);
      }
    });

  const handleStop = async (tenantId: string, instanceId: string, alias: string, force: boolean) => {
    const action = force ? "强制关机" : "关机";
    const ok = await showConfirm("确认操作", `确定要${action}实例「${alias}」（${instanceId}）吗？`);
    if (!ok) return;
    await withAction(`${instanceId}:${force ? "force" : "stop"}`, async () => {
      try {
        await stopMutation.mutateAsync({ tenantId, instanceId, force });
      } catch (err) {
        notifyOperationError("操作失败", err);
      }
    });
  };

  const handleReboot = async (tenantId: string, instanceId: string, alias: string) => {
    const ok = await showConfirm("确认重启", `确定要重启实例「${alias}」（${instanceId}）吗？`);
    if (!ok) return;
    await withAction(`${instanceId}:reboot`, async () => {
      try {
        await rebootMutation.mutateAsync({ tenantId, instanceId });
        toast.info("重启请求已受理", `实例「${alias}」已提交，稍后刷新查看状态。`);
      } catch (err) {
        notifyOperationError("重启失败", err);
      }
    });
  };

  const configError = tenantsError ? parseConnectionError(tenantsError, "ec2") : null;
  const listError = instancesError ? parseConnectionError(instancesError, "ec2") : null;
  const tableLoading = instancesLoading || instancesFetching;

  if (tenantsLoading) {
    return (
      <Container>
        <TablePageSkeleton />
      </Container>
    );
  }

  if (configError) {
    return (
      <Container>
        {!embedded && <ToolPageHead title="EC2 机器" />}
        <EmptyState
          icon={ServerCrash}
          variant="error"
          title={configError.title}
          description={
            <>
              {configError.description}
              <br />
              请确保已在 <code>~/.lml-tool/config.toml</code> 中配置 EC2（[tenants] 段）
            </>
          }
        />
      </Container>
    );
  }

  if (!tenants?.length) {
    return (
      <Container>
        {!embedded && <ToolPageHead title="EC2 机器" />}
        <EmptyState
          className="py-6"
          illustration={<SlotArt className="w-[200px]" />}
          title={STATE_COPY.unconfigured.title}
          description="先添加一个 AWS 租户，填好密钥与区域才能读取实例。"
          quote={STATE_COPY.unconfigured.quote}
          quoteBy={STATE_COPY.unconfigured.quoteBy}
          action={
            <Button asChild>
              <Link to="/ec2/manage">{STATE_COPY.unconfigured.action}</Link>
            </Button>
          }
        />
      </Container>
    );
  }

  const tenantOptions = tenants.map((t) => ({
    id: t.tenant_id,
    label: t.aws?.alias || t.tenant_id,
  }));

  const busy = (id: string, suffix: string) => actionKey === `${id}:${suffix}`;
  const selectedTenant = tenants.find((tenant) => tenant.tenant_id === selectedTenantId);
  const tenantMeta = (
    <>
      租户 <span className="font-mono">{selectedTenantId}</span> · 区域{" "}
      <span className="font-mono">{selectedTenant?.aws?.region || "未配置"}</span>
    </>
  );

  const actions = (
    <>
      <Select
        value={selectedTenantId}
        onValueChange={(tenantId) => {
          setSelectedTenantId(tenantId);
          setInstanceQuery("");
        }}
      >
        <SelectTrigger className="w-[220px]" aria-label="选择租户">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {tenantOptions.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {(sshBindings.data ?? []).some((binding) => binding.tenantId === selectedTenantId) && (
        <Button
          type="button"
          variant="outline"
          disabled={syncAllSsh.isPending}
          onClick={async () => {
            try {
              const results = await syncAllSsh.mutateAsync();
              notifyOperationSuccess("同步完成", summarizeSync(results));
            } catch (error) {
              notifyOperationError("同步失败", error);
            }
          }}
        >
          {syncAllSsh.isPending ? <Spinner size="sm" /> : null}
          同步全部
        </Button>
      )}
      <Button type="button" variant="outline" onClick={() => void refetchInstances()} disabled={tableLoading}>
        {tableLoading ? (
          <>
            <Spinner size="sm" />
            刷新中…
          </>
        ) : (
          <>
            <RefreshCw className="h-4 w-4" />
            刷新
          </>
        )}
      </Button>
    </>
  );

  return (
    <Container>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
          <span className="text-muted-foreground text-xs">{tenantMeta}</span>
        </div>
      ) : (
        <ToolPageHead title="EC2 机器" note={tenantMeta} actions={actions} />
      )}

      {listError && (
        <EmptyState
          variant="error"
          title={listError.title}
          description={
            instances.length > 0
              ? `${listError.description} 当前显示上次成功结果，请刷新成功后再操作。`
              : listError.description
          }
          className="mb-4 py-8"
        />
      )}

      {tableLoading && instances.length === 0 ? (
        <TableRowsSkeleton rows={4} />
      ) : instances.length === 0 && !listError ? (
        <EmptyState
          illustration={<DrawerArt className="w-[200px]" />}
          title={STATE_COPY.empty.title}
          description="选中租户并同步后，实例会列在这里。"
          quote={STATE_COPY.empty.quote}
          quoteBy={STATE_COPY.empty.quoteBy}
        />
      ) : instances.length > 0 ? (
        <Card className="relative overflow-hidden">
          <CardContent className="p-0">
            <div className="flex flex-wrap items-end justify-between gap-3 p-3">
              <div className="max-w-xl min-w-[14rem] flex-1 space-y-2">
                <Label htmlFor="ec2-instance-search">搜索实例</Label>
                <div className="relative">
                  <Search className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
                  <Input
                    id="ec2-instance-search"
                    value={instanceQuery}
                    onChange={(event) => setInstanceQuery(event.target.value)}
                    placeholder="按别名、实例 ID、类型、状态或 IP 搜索…"
                    className="pl-9"
                  />
                </div>
              </div>
              <span role="status" className="text-muted-foreground pb-2 text-xs">
                显示 {visibleInstances.length} / {instances.length} 台
              </span>
            </div>
            {visibleInstances.length === 0 ? (
              <EmptyState
                className="mx-4 my-5"
                illustration={<SearchArt className="w-[160px]" />}
                title={STATE_COPY["no-results"].title}
                description={STATE_COPY["no-results"].description}
                quote={STATE_COPY["no-results"].quote}
                quoteBy={STATE_COPY["no-results"].quoteBy}
                action={
                  <Button type="button" size="sm" variant="outline" onClick={() => setInstanceQuery("")}>
                    {STATE_COPY["no-results"].action}
                  </Button>
                }
              />
            ) : (
              <Ec2InstanceTable
                instances={visibleInstances}
                renderStatus={(row) => <StatusBadge state={safeState(row.state)} />}
                renderSshBinding={(row) => {
                  const binding = bindingMap.get(row.key);
                  return (
                    <Ec2SshBindingCell
                      binding={binding}
                      row={row}
                      hostName={binding ? (hostNameMap.get(binding.sshHost) ?? null) : null}
                      onOpen={() => {
                        setBindRow(row);
                        setBindOpen(true);
                      }}
                    />
                  );
                }}
                renderActions={(row) => {
                  const isRunning = row.state === "running";
                  const isStopped = row.state === "stopped";
                  const isStopping = row.state === "stopping";
                  return (
                    <div
                      className={cn(
                        "duration-ui inline-flex items-center justify-center gap-1.5 transition-opacity",
                        alwaysShowActions || actionKey
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 [&:has([data-open])]:opacity-100",
                      )}
                    >
                      {isStopped && (
                        <Button
                          type="button"
                          size="sm"
                          className="h-8 shrink-0 px-2.5"
                          disabled={!!actionKey || !!listError}
                          onClick={() => handleStart(selectedTenantId, row)}
                        >
                          {busy(row.id, "start") ? <Spinner size="xs" /> : <Power className="h-3.5 w-3.5" />}
                          开机
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            disabled={!!actionKey || !!listError}
                            aria-label="更多操作"
                          >
                            {actionKey?.startsWith(`${row.id}:`) ? (
                              <Spinner size="xs" />
                            ) : (
                              <MoreHorizontal className="h-4 w-4" />
                            )}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="center">
                          {isRunning && (
                            <>
                              <DropdownMenuItem onClick={() => handleDiagnostics(row)}>
                                <Network className="h-4 w-4" />
                                远程诊断
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => void handleOpenTerminal(row)}>
                                <Terminal className="h-4 w-4" />
                                打开终端
                              </DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => handleDetail(selectedTenantId, row.id)}>
                            <Info className="h-4 w-4" />
                            查看详情
                          </DropdownMenuItem>
                          {isRunning && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onClick={() => handleStop(selectedTenantId, row.id, row.alias, false)}>
                                <PowerOff className="h-4 w-4" />
                                关机
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => handleReboot(selectedTenantId, row.id, row.alias)}>
                                <RotateCw className="h-4 w-4" />
                                重启
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => handleStop(selectedTenantId, row.id, row.alias, true)}
                              >
                                强制关机
                              </DropdownMenuItem>
                            </>
                          )}
                          {isStopping && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => handleStop(selectedTenantId, row.id, row.alias, true)}
                              >
                                强制关机
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                }}
              />
            )}
          </CardContent>
        </Card>
      ) : null}

      <DiagnosticsDialog open={diagOpen} onOpenChange={setDiagOpen} alias={diagAlias} />

      <Ec2SshBindDialog
        open={bindOpen}
        onOpenChange={(next) => {
          setBindOpen(next);
          if (!next) setBindRow(null);
        }}
        tenantId={selectedTenantId}
        row={bindRow}
        binding={bindRow ? bindingMap.get(bindRow.key) : undefined}
        hosts={sshHosts}
        busy={bindSsh.isPending || createSshHost.isPending}
        onBind={async (input) => bindSsh.mutateAsync(input)}
        onCreateHost={async (input) => createSshHost.mutateAsync(input)}
        onUnbind={async () => {
          if (bindRow) await unbindSsh.mutateAsync({ tenantId: selectedTenantId, machineKey: bindRow.key });
        }}
        onSynced={() => {
          if (bindRow) void handleSyncRow(bindRow);
        }}
      />
    </Container>
  );
}
