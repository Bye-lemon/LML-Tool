import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Ec2Detail } from "@/types/modals";
import { cn } from "@/lib/utils";

interface Ec2Tenant {
  tenant_id: string;
  aws: { alias: string };
}

interface Ec2InstanceRow {
  id: string;
  alias: string;
  type: string;
  state: string;
  ip: string;
}

function safeState(s: string | null | undefined): string {
  const v = String(s ?? "").toLowerCase();
  const t = v.replace(/[^a-z0-9_-]/g, "");
  return t || "unknown";
}

export default function Ec2Page() {
  const { showConfirm, showAlert, showEc2Detail } = useModals();
  const [initialLoading, setInitialLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [tenants, setTenants] = useState<Ec2Tenant[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [instances, setInstances] = useState<Ec2InstanceRow[]>([]);
  const [tableLoading, setTableLoading] = useState(false);
  const [actionKey, setActionKey] = useState<string | null>(null);

  const loadInstances = useCallback(async (tenantId: string) => {
    setTableLoading(true);
    try {
      const rows = await invoke<Ec2InstanceRow[]>("list_ec2_instances", { tenantId });
      setInstances(rows);
      setListError(null);
      return rows;
    } catch (e) {
      setInstances([]);
      setListError(String(e));
      return [];
    } finally {
      setTableLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setInitialLoading(true);
      setConfigError(null);
      try {
        const loaded = await invoke<Ec2Tenant[]>("load_ec2_config");
        if (cancelled) return;
        setTenants(loaded);
        if (loaded.length > 0) {
          const tid = loaded[0].tenant_id;
          setSelectedTenantId(tid);
          await loadInstances(tid);
        }
      } catch (e) {
        if (!cancelled) setConfigError(String(e));
      } finally {
        if (!cancelled) setInitialLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadInstances]);

  const refreshTable = () => {
    if (selectedTenantId) void loadInstances(selectedTenantId);
  };

  const onTenantChange = (tid: string) => {
    setSelectedTenantId(tid);
    void loadInstances(tid);
  };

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
        const detail = await invoke<Ec2Detail>("get_ec2_instance_detail", { tenantId, instanceId });
        await showEc2Detail(detail);
      } catch (err) {
        await showAlert("获取详情失败", String(err));
      }
    });

  const handleStart = (tenantId: string, instanceId: string) =>
    withAction(`${instanceId}:start`, async () => {
      try {
        await invoke("start_ec2_instance", { tenantId, instanceId });
        await loadInstances(tenantId);
      } catch (err) {
        await showAlert("开机失败", String(err));
      }
    });

  const handleStop = async (tenantId: string, instanceId: string, alias: string, force: boolean) => {
    const action = force ? "强制关机" : "关机";
    const ok = await showConfirm("确认操作", `确定要${action}实例「${alias}」（${instanceId}）吗？`);
    if (!ok) return;
    await withAction(`${instanceId}:${force ? "force" : "stop"}`, async () => {
      try {
        await invoke("stop_ec2_instance", { tenantId, instanceId, force });
        await loadInstances(tenantId);
      } catch (err) {
        await showAlert("操作失败", String(err));
      }
    });
  };

  const handleReboot = async (tenantId: string, instanceId: string, alias: string) => {
    const ok = await showConfirm("确认重启", `确定要重启实例「${alias}」（${instanceId}）吗？`);
    if (!ok) return;
    await withAction(`${instanceId}:reboot`, async () => {
      try {
        await invoke("reboot_ec2_instance", { tenantId, instanceId });
        await loadInstances(tenantId);
      } catch (err) {
        await showAlert("重启失败", String(err));
      }
    });
  };

  if (initialLoading) {
    return (
      <div className="mx-auto flex max-w-6xl items-center gap-2 p-6 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载中…
      </div>
    );
  }

  if (configError) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <ToolPageHead kicker="EC2" title="EC2 机器" lead="管理 config.toml 中 [tenants] 段的 AWS 租户与实例。" />
        <p className="text-sm text-destructive">{configError}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          请确保已在 ~/.lml-tool/config.toml 中配置 EC2（[tenants] 段，参见项目配置规范）
        </p>
      </div>
    );
  }

  if (tenants.length === 0) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <ToolPageHead kicker="EC2" title="EC2 机器" lead="管理 config.toml 中 [tenants] 段的 AWS 租户与实例。" />
        <p className="text-sm text-muted-foreground">未找到租户配置，请在 ~/.lml-tool/config.toml 的 [tenants] 段中配置</p>
      </div>
    );
  }

  const tenantOptions = tenants.map((t) => ({
    id: t.tenant_id,
    label: t.aws?.alias || t.tenant_id,
  }));

  return (
    <div className="mx-auto max-w-6xl p-6">
      <ToolPageHead
        kicker="EC2"
        title="EC2 机器"
        lead="切换租户查看实例列表，支持启停、重启与详情查看。"
        actions={
          <>
            <Select value={selectedTenantId} onValueChange={onTenantChange}>
              <SelectTrigger className="w-[200px]" aria-label="选择租户">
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
            <Button type="button" variant="outline" onClick={refreshTable} disabled={tableLoading}>
              {tableLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  刷新中…
                </>
              ) : (
                "刷新"
              )}
            </Button>
          </>
        }
      />

      {listError && <p className="mb-4 text-sm text-destructive">{listError}</p>}

      {tableLoading ? (
        <div className="flex items-center gap-2 py-8 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载中…
        </div>
      ) : instances.length === 0 ? (
        <p className="text-sm text-muted-foreground">该租户下暂无实例或无法拉取</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>别名</TableHead>
              <TableHead>实例 ID</TableHead>
              <TableHead>类型</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>IP</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {instances.map((row) => {
              const state = safeState(row.state);
              const busy = (suffix: string) => actionKey === `${row.id}:${suffix}`;
              return (
                <TableRow key={row.id}>
                  <TableCell className="max-w-[160px] truncate" title={row.alias}>
                    {row.alias}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{row.id}</TableCell>
                  <TableCell>{row.type}</TableCell>
                  <TableCell>
                    <span className={cn(`status-${state}`)}>{state}</span>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{row.ip}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!actionKey}
                        onClick={() => handleDetail(selectedTenantId, row.id)}
                      >
                        {busy("detail") ? "加载中…" : "详情"}
                      </Button>
                      {row.state === "stopped" && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={!!actionKey}
                          onClick={() => handleStart(selectedTenantId, row.id)}
                        >
                          {busy("start") ? "请求中…" : "开机"}
                        </Button>
                      )}
                      {row.state === "running" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!!actionKey}
                            onClick={() => handleStop(selectedTenantId, row.id, row.alias, false)}
                          >
                            {busy("stop") ? "请求中…" : "关机"}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={!!actionKey}
                            onClick={() => handleStop(selectedTenantId, row.id, row.alias, true)}
                          >
                            {busy("force") ? "请求中…" : "强制关机"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!!actionKey}
                            onClick={() => handleReboot(selectedTenantId, row.id, row.alias)}
                          >
                            {busy("reboot") ? "请求中…" : "重启"}
                          </Button>
                        </>
                      )}
                      {row.state === "stopping" && (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={!!actionKey}
                          onClick={() => handleStop(selectedTenantId, row.id, row.alias, true)}
                        >
                          {busy("force") ? "请求中…" : "强制关机"}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
