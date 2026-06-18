import { useCallback, useState } from "react";
import { Globe, RefreshCw, Shield, ShieldAlert, Wifi } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { ProfileCardsSkeleton, TabsPageSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ActionProfileCard } from "@/components/layout/ActionProfileCard";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  useApplyNetworkProfileMutation,
  useApplyProxyProfileMutation,
  useDisableProxyMutation,
} from "@/hooks/useMutations";
import { useNetworkBundleQuery, useProxyConfigQuery, useProxyStateQuery } from "@/hooks/useQueries";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-client";

interface ProxyProfile {
  profile_id: string;
  name: string;
  server: string;
  bypass_display: string;
  bypass_local: boolean;
}

interface ProxyState {
  enabled: boolean;
  server: string;
  proxy_override: string;
}

interface NetworkProfile {
  profile_id: string;
  name: string;
  mode: string;
  ip: string;
  mask: string;
  gateway: string;
  dns_display: string;
}

type AdminStatus = "loading" | "elevated" | "normal" | "unknown" | "failed";

function proxyProfileSummary(p: ProxyProfile): string {
  return `${p.server}${p.bypass_display ? `，排除：${p.bypass_display}` : ""}${p.bypass_local ? "，本地地址不走代理" : ""}`;
}

function networkProfileSummary(p: NetworkProfile): string {
  return p.mode === "dhcp" ? `DHCP，DNS ${p.dns_display}` : `${p.ip} / ${p.mask} / ${p.gateway}，DNS ${p.dns_display}`;
}

function ProxyStatusCard({
  state,
  refreshing,
  onRefresh,
}: {
  state: ProxyState | null;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div className="space-y-1">
          <CardTitle className="text-base">当前系统代理</CardTitle>
          <CardDescription>仅 Windows 可读取系统代理状态</CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-8 w-8 shrink-0"
          title="重新查询当前系统代理状态"
          aria-label="刷新代理状态"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
        </Button>
      </CardHeader>
      <CardContent>
        {state == null ? (
          <p className="text-muted-foreground text-sm">当前系统代理状态不可用。</p>
        ) : state.enabled ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success">已启用</Badge>
            <span className="font-mono text-sm">{state.server}</span>
            {state.proxy_override && (
              <span className="text-muted-foreground text-sm">排除：{state.proxy_override}</span>
            )}
          </div>
        ) : (
          <Badge variant="secondary">未启用本地代理</Badge>
        )}
      </CardContent>
    </Card>
  );
}

function AdminBadge({ status }: { status: AdminStatus }) {
  if (status === "loading") return <Badge variant="outline">权限检测中…</Badge>;
  if (status === "elevated")
    return (
      <Badge variant="success" className="gap-1">
        <Shield className="h-3 w-3" />
        管理员
      </Badge>
    );
  if (status === "normal")
    return (
      <Badge variant="secondary" className="gap-1">
        <Shield className="h-3 w-3" />
        普通用户
      </Badge>
    );
  if (status === "failed")
    return (
      <Badge variant="destructive" className="gap-1">
        <ShieldAlert className="h-3 w-3" />
        权限检测失败
      </Badge>
    );
  return (
    <Badge variant="warning" className="gap-1">
      <ShieldAlert className="h-3 w-3" />
      权限未知
    </Badge>
  );
}

export default function NetPage() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState("proxy");
  const [selectedInterface, setSelectedInterface] = useState("");
  const [applyingProxyId, setApplyingProxyId] = useState<string | null>(null);
  const [applyingNetworkId, setApplyingNetworkId] = useState<string | null>(null);

  const {
    data: proxyCfg,
    isLoading: proxyCfgLoading,
    error: proxyCfgError,
    refetch: refetchProxyCfg,
  } = useProxyConfigQuery();
  const { data: proxyState, isFetching: proxyStateFetching, refetch: refetchProxyState } = useProxyStateQuery();
  const ipTabActive = activeTab === "ip";
  const {
    data: networkBundle,
    isLoading: networkLoading,
    error: networkError,
    refetch: refetchNetwork,
  } = useNetworkBundleQuery(ipTabActive);

  const applyProxy = useApplyProxyProfileMutation();
  const disableProxy = useDisableProxyMutation();
  const applyNetwork = useApplyNetworkProfileMutation();

  const refreshProxyState = useCallback(() => {
    void refetchProxyState();
  }, [refetchProxyState]);

  const handleDisableProxy = async () => {
    try {
      const msg = await disableProxy.mutateAsync();
      notifyOperationSuccess("已关闭代理", msg);
    } catch (err) {
      notifyOperationError("关闭代理失败", err);
    }
  };

  const handleApplyProxy = async (profileId: string) => {
    setApplyingProxyId(profileId);
    try {
      const msg = await applyProxy.mutateAsync(profileId);
      notifyOperationSuccess("应用结果", msg);
      void qc.invalidateQueries({ queryKey: queryKeys.net.proxyState });
    } catch (err) {
      notifyOperationError("应用失败", err);
    } finally {
      setApplyingProxyId(null);
    }
  };

  const handleApplyNetwork = async (profileId: string) => {
    const iface = selectedInterface.trim();
    if (!iface) {
      notifyOperationError("请选择网卡", "请先在上方选择要应用该 profile 的网卡。");
      return;
    }
    setApplyingNetworkId(profileId);
    try {
      const msg = await applyNetwork.mutateAsync({ profileId, interfaceOverride: iface });
      notifyOperationSuccess("应用结果", msg);
    } catch (err) {
      notifyOperationError("应用失败", err);
    } finally {
      setApplyingNetworkId(null);
    }
  };

  const initialLoading = proxyCfgLoading;
  const initError = proxyCfgError ?? null;

  const networkProfiles = (networkBundle?.network?.profiles ?? []) as NetworkProfile[];
  const interfaces = networkBundle?.interfaces ?? [];
  const adminStatus: AdminStatus = networkLoading
    ? "loading"
    : networkError
      ? "failed"
      : networkBundle?.elevated
        ? "elevated"
        : networkBundle
          ? "normal"
          : "unknown";

  if (initialLoading) {
    return (
      <PageShell noEnter>
        <TabsPageSkeleton />
      </PageShell>
    );
  }

  if (initError) {
    return (
      <PageShell>
        <ToolPageHead kicker="Network" title="网络" lead="切换本地代理 profile，或为网卡应用 DHCP / 固定 IP。" />
        <QueryErrorState title="初始化失败" error={initError} onRetry={() => void refetchProxyCfg()} />
      </PageShell>
    );
  }

  const proxyProfiles = proxyCfg?.profiles ?? [];

  return (
    <PageShell>
      <ToolPageHead kicker="Network" title="网络" lead="切换本地代理 profile，或为网卡应用 DHCP / 固定 IP 配置。" />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="proxy" className="gap-2">
            <Globe className="h-4 w-4" />
            本地代理
          </TabsTrigger>
          <TabsTrigger value="ip" className="gap-2">
            <Wifi className="h-4 w-4" />
            网络 IP
          </TabsTrigger>
        </TabsList>

        <TabsContent value="proxy" className="mt-0 space-y-4">
          <ProxyStatusCard state={proxyState ?? null} refreshing={proxyStateFetching} onRefresh={refreshProxyState} />

          {proxyState?.enabled && (
            <Button
              type="button"
              variant="outline"
              disabled={disableProxy.isPending}
              onClick={() => void handleDisableProxy()}
            >
              {disableProxy.isPending ? (
                <>
                  <Spinner size="sm" />
                  关闭中…
                </>
              ) : (
                "关闭代理"
              )}
            </Button>
          )}

          <p className="text-muted-foreground text-sm">
            应用下方配置将启用对应代理；配置来自 <code>~/.lml-tool/config.toml</code> 的 [proxy] 段。
          </p>

          {proxyProfiles.length === 0 ? (
            <EmptyState
              title="未配置代理 profile"
              description="在 设置 → 配置文件管理 → 代理 中用默认模板写入 config.toml 的 [proxy] 段。"
            />
          ) : (
            <div className="space-y-3">
              {proxyProfiles.map((p) => (
                <ActionProfileCard
                  key={p.profile_id}
                  name={p.name}
                  summary={proxyProfileSummary(p as ProxyProfile)}
                  active={proxyCfg?.default_profile === p.profile_id}
                  loading={applyingProxyId === p.profile_id}
                  disabled={applyingProxyId !== null && applyingProxyId !== p.profile_id}
                  onAction={() => void handleApplyProxy(p.profile_id)}
                />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="ip" className="mt-0 space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 p-4">
              <Label htmlFor="net-interface-select" className="shrink-0 text-sm font-medium">
                目标网卡
              </Label>
              <Select
                value={selectedInterface || undefined}
                onValueChange={setSelectedInterface}
                disabled={networkLoading || interfaces.length === 0}
              >
                <SelectTrigger id="net-interface-select" className="w-full max-w-sm">
                  <SelectValue
                    placeholder={networkLoading ? "加载中…" : interfaces.length === 0 ? "无可用网卡" : "请选择网卡"}
                  />
                </SelectTrigger>
                <SelectContent>
                  {interfaces.map((iface) => (
                    <SelectItem key={iface} value={iface}>
                      {iface}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <AdminBadge status={adminStatus} />
            </CardContent>
          </Card>

          <p className="text-muted-foreground text-sm">
            应用 profile 时将使用上方所选网卡。点击「应用」会请求管理员权限（若当前非管理员）。
          </p>

          {networkLoading ? (
            <ProfileCardsSkeleton count={2} />
          ) : networkError ? (
            <QueryErrorState
              title="加载失败"
              error={networkError}
              onRetry={() => void refetchNetwork()}
              className="py-8"
            />
          ) : networkProfiles.length === 0 ? (
            <EmptyState
              title="未配置网络 profile"
              description="在 设置 → 配置文件管理 → 网络 中用默认模板写入 config.toml 的 [network] 段。"
            />
          ) : (
            <div className="space-y-3">
              {networkProfiles.map((p) => (
                <ActionProfileCard
                  key={p.profile_id}
                  name={p.name}
                  summary={networkProfileSummary(p)}
                  badge={
                    p.mode === "dhcp" ? (
                      <Badge variant="secondary">DHCP</Badge>
                    ) : (
                      <Badge variant="outline">静态 IP</Badge>
                    )
                  }
                  loading={applyingNetworkId === p.profile_id}
                  disabled={applyingNetworkId !== null && applyingNetworkId !== p.profile_id}
                  onAction={() => void handleApplyNetwork(p.profile_id)}
                />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
