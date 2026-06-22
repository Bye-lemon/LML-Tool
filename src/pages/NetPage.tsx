import { useCallback, useEffect, useState } from "react";
import { Globe, RefreshCw, Shield, ShieldAlert, Wifi } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { ProfileCardsSkeleton, TabsPageSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ActionProfileCard } from "@/components/layout/ActionProfileCard";
import { BypassRulesDialogButton, parseProxyOverride } from "@/components/proxy/BypassRulesDialog";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useApplyNetworkProfileMutation, useApplyProxyMutation, useDisableProxyMutation } from "@/hooks/useMutations";
import { useNetworkBundleQuery, useProxyConfigQuery, useProxyStateQuery } from "@/hooks/useQueries";
import { queryKeys } from "@/lib/query-client";
import { useQueryClient } from "@tanstack/react-query";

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

function networkProfileSummary(p: NetworkProfile): string {
  return p.mode === "dhcp" ? `DHCP，DNS ${p.dns_display}` : `${p.ip} / ${p.mask} / ${p.gateway}，DNS ${p.dns_display}`;
}

function ProxyStatusCard({
  state,
  refreshing,
  toggling,
  canEnable,
  onToggle,
  onRefresh,
}: {
  state: ProxyState | null;
  refreshing: boolean;
  toggling: boolean;
  canEnable: boolean;
  onToggle: (enabled: boolean) => void;
  onRefresh: () => void;
}) {
  const bypassEntries = state?.proxy_override ? parseProxyOverride(state.proxy_override) : [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div className="space-y-1">
          <CardTitle className="text-base">当前系统代理</CardTitle>
          <CardDescription>仅 Windows 可读取系统代理状态</CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {state != null ? (
            <div className="flex items-center gap-2">
              <Label htmlFor="proxy-master-switch" className="text-muted-foreground text-xs">
                总开关
              </Label>
              <Switch
                id="proxy-master-switch"
                checked={state.enabled}
                disabled={toggling || refreshing || (!state.enabled && !canEnable)}
                onCheckedChange={onToggle}
                aria-label={state.enabled ? "关闭系统代理" : "启用系统代理"}
              />
            </div>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8 shrink-0"
            title="重新查询当前系统代理状态"
            aria-label="刷新代理状态"
            disabled={refreshing || toggling}
            onClick={onRefresh}
          >
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {state == null ? (
          <p className="text-muted-foreground text-sm">当前系统代理状态不可用。</p>
        ) : state.enabled ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success">已启用</Badge>
            <span className="font-mono text-sm">{state.server}</span>
            {bypassEntries.length > 0 ? (
              <BypassRulesDialogButton
                title="当前系统代理排除"
                entries={bypassEntries}
                summary={`排除 ${bypassEntries.length} 条`}
                showSummary
              />
            ) : null}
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
  const [selectedServerProfile, setSelectedServerProfile] = useState("");
  const [selectedBypassProfiles, setSelectedBypassProfiles] = useState<string[]>([]);
  const [bypassLocal, setBypassLocal] = useState(false);
  const [applyingProxy, setApplyingProxy] = useState(false);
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

  const applyProxy = useApplyProxyMutation();
  const disableProxy = useDisableProxyMutation();
  const applyNetwork = useApplyNetworkProfileMutation();

  const serverProfiles = proxyCfg?.server_profiles ?? [];
  const bypassProfiles = proxyCfg?.bypass_profiles ?? [];

  useEffect(() => {
    if (serverProfiles.length === 0) return;
    setSelectedServerProfile((prev) => {
      if (prev && serverProfiles.some((p) => p.profile_id === prev)) return prev;
      const defaultId = proxyCfg?.default_server_profile;
      if (defaultId && serverProfiles.some((p) => p.profile_id === defaultId)) return defaultId;
      return serverProfiles[0].profile_id;
    });
  }, [serverProfiles, proxyCfg?.default_server_profile]);

  useEffect(() => {
    if (bypassProfiles.length === 0) {
      setSelectedBypassProfiles([]);
      return;
    }
    setSelectedBypassProfiles((prev) => {
      const valid = prev.filter((id) => bypassProfiles.some((p) => p.profile_id === id));
      if (valid.length > 0) return valid;
      const defaults = (proxyCfg?.default_bypass_profiles ?? []).filter((id) =>
        bypassProfiles.some((p) => p.profile_id === id),
      );
      if (defaults.length > 0) return defaults;
      return [bypassProfiles[0].profile_id];
    });
  }, [bypassProfiles, proxyCfg?.default_bypass_profiles]);

  useEffect(() => {
    if (proxyCfg) setBypassLocal(proxyCfg.bypass_local);
  }, [proxyCfg?.bypass_local]);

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

  const applyCurrentProxySelection = async (): Promise<string | null> => {
    if (!selectedServerProfile) {
      notifyOperationError("请选择配置", "请选择代理 Profile。");
      return null;
    }
    if (selectedBypassProfiles.length === 0 && !bypassLocal) {
      notifyOperationError("请选择配置", "请至少选择一个排除 Profile，或启用「本地地址不走代理」。");
      return null;
    }
    return applyProxy.mutateAsync({
      serverProfileId: selectedServerProfile,
      bypassProfileIds: selectedBypassProfiles,
      bypassLocal,
    });
  };

  const handleProxyToggle = async (enabled: boolean) => {
    if (enabled) {
      try {
        const msg = await applyCurrentProxySelection();
        if (msg) notifyOperationSuccess("已启用代理", msg);
      } catch (err) {
        notifyOperationError("启用代理失败", err);
      }
      return;
    }
    await handleDisableProxy();
  };

  const toggleBypassProfile = (profileId: string, enabled: boolean) => {
    setSelectedBypassProfiles((prev) => {
      if (enabled) return prev.includes(profileId) ? prev : [...prev, profileId];
      return prev.filter((id) => id !== profileId);
    });
  };

  const handleApplyProxy = async () => {
    setApplyingProxy(true);
    try {
      const msg = await applyCurrentProxySelection();
      if (msg) {
        notifyOperationSuccess("应用结果", msg);
        void qc.invalidateQueries({ queryKey: queryKeys.net.proxyState });
      }
    } catch (err) {
      notifyOperationError("应用失败", err);
    } finally {
      setApplyingProxy(false);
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

  const selectedServer = serverProfiles.find((p) => p.profile_id === selectedServerProfile);
  const canApplyProxy = serverProfiles.length > 0 && (selectedBypassProfiles.length > 0 || bypassLocal);
  const proxyToggling = disableProxy.isPending || applyProxy.isPending;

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
          <ProxyStatusCard
            state={proxyState ?? null}
            refreshing={proxyStateFetching}
            toggling={proxyToggling}
            canEnable={canApplyProxy}
            onToggle={(enabled) => void handleProxyToggle(enabled)}
            onRefresh={refreshProxyState}
          />

          <Card>
            <CardContent className="grid gap-4 p-4 lg:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="proxy-server-profile">代理 Profile</Label>
                <Select
                  value={selectedServerProfile || undefined}
                  onValueChange={setSelectedServerProfile}
                  disabled={serverProfiles.length === 0}
                >
                  <SelectTrigger id="proxy-server-profile">
                    <SelectValue placeholder={serverProfiles.length === 0 ? "未配置" : "选择代理 Profile"} />
                  </SelectTrigger>
                  <SelectContent>
                    {serverProfiles.map((p) => (
                      <SelectItem key={p.profile_id} value={p.profile_id}>
                        {p.name || p.profile_id} ({p.server})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedServer && <p className="text-muted-foreground font-mono text-xs">{selectedServer.server}</p>}
              </div>

              <div className="space-y-3">
                <Label>排除 Profile（可多选组合）</Label>
                {bypassProfiles.length === 0 ? (
                  <p className="text-muted-foreground text-sm">未配置排除 Profile。</p>
                ) : (
                  <div className="space-y-2">
                    {bypassProfiles.map((p) => (
                      <div
                        key={p.profile_id}
                        className="flex flex-row items-center justify-between rounded-lg border p-3"
                      >
                        <div className="min-w-0 pr-3">
                          <p className="font-medium">{p.name || p.profile_id}</p>
                          <p className="text-muted-foreground text-xs">{p.entries.length} 条排除规则</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <BypassRulesDialogButton title={p.name || p.profile_id} entries={p.entries} />
                          <Switch
                            checked={selectedBypassProfiles.includes(p.profile_id)}
                            onCheckedChange={(checked) => toggleBypassProfile(p.profile_id, checked)}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex flex-row items-center justify-between p-4">
              <div className="space-y-0.5">
                <Label htmlFor="proxy-bypass-local" className="font-medium">
                  本地(Intranet)地址不走代理
                </Label>
                <p className="text-muted-foreground text-xs">独立于排除 Profile，应用时写入系统代理排除列表。</p>
              </div>
              <Switch id="proxy-bypass-local" checked={bypassLocal} onCheckedChange={setBypassLocal} />
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={!canApplyProxy || applyingProxy} onClick={() => void handleApplyProxy()}>
              {applyingProxy ? (
                <>
                  <Spinner size="sm" />
                  应用中…
                </>
              ) : (
                "应用"
              )}
            </Button>
            <p className="text-muted-foreground text-sm">
              配置来自 <code>~/.lml-tool/config.toml</code> 的 [proxy] 段；在设置中分别管理两类 Profile。
            </p>
          </div>

          {serverProfiles.length === 0 && (
            <EmptyState title="未配置代理 Profile" description="请在 设置 → 配置文件管理 → 代理 中配置代理 Profile。" />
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
