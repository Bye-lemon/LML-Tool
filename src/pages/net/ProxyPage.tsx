import { Table, TableCaption, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { FadeIn, StaggerList } from "@/components/layout/motion";
import { TabsPageSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { BypassRulesDialogButton } from "@/components/proxy/BypassRulesDialog";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApplyProxyMutation, useDisableProxyMutation } from "@/hooks/useMutations";
import { useProxyConfigQuery, useProxyStateQuery } from "@/hooks/useQueries";
import { ProxyStatusCard } from "./shared";
import { Link } from "react-router-dom";
import { proxyOverridePreview } from "@/lib/proxy-preview";

export default function ProxyPage({ embedded = false }: { embedded?: boolean }) {
  const [selectedServerProfile, setSelectedServerProfile] = useState("");
  const [selectedBypassProfiles, setSelectedBypassProfiles] = useState<string[]>([]);
  const [bypassLocal, setBypassLocal] = useState(false);
  const [applyingProxy, setApplyingProxy] = useState(false);
  const operationLock = useRef(false);

  const {
    data: proxyCfg,
    isLoading: proxyCfgLoading,
    error: proxyCfgError,
    refetch: refetchProxyCfg,
  } = useProxyConfigQuery();
  const {
    data: proxyState,
    isFetching: proxyStateFetching,
    error: proxyStateError,
    refetch: refetchProxyState,
  } = useProxyStateQuery();

  const applyProxy = useApplyProxyMutation();
  const disableProxy = useDisableProxyMutation();

  const serverProfiles = useMemo(() => proxyCfg?.server_profiles ?? [], [proxyCfg?.server_profiles]);
  const bypassProfiles = useMemo(() => proxyCfg?.bypass_profiles ?? [], [proxyCfg?.bypass_profiles]);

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
  }, [proxyCfg]);

  const refreshProxyState = useCallback(() => {
    void refetchProxyState();
  }, [refetchProxyState]);

  const runProxyOperation = async (
    operation: () => Promise<string | null>,
    successTitle: string,
    errorTitle: string,
  ) => {
    if (operationLock.current || applyProxy.isPending || disableProxy.isPending) return;
    operationLock.current = true;
    setApplyingProxy(true);
    try {
      const msg = await operation();
      if (msg !== null) notifyOperationSuccess(successTitle, msg);
    } catch (err) {
      notifyOperationError(errorTitle, err);
    } finally {
      // A failed write may have partially applied; read actual state before another write.
      try {
        await refetchProxyState();
      } catch (err) {
        notifyOperationError("读取代理状态失败", err);
      } finally {
        operationLock.current = false;
        setApplyingProxy(false);
      }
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

  const handleProxyToggle = (enabled: boolean) =>
    runProxyOperation(
      enabled ? applyCurrentProxySelection : () => disableProxy.mutateAsync(),
      enabled ? "已启用代理" : "已关闭代理",
      enabled ? "启用代理失败" : "关闭代理失败",
    );

  const toggleBypassProfile = (profileId: string, enabled: boolean) => {
    setSelectedBypassProfiles((prev) => {
      if (enabled) return prev.includes(profileId) ? prev : [...prev, profileId];
      return prev.filter((id) => id !== profileId);
    });
  };

  const handleApplyProxy = () => runProxyOperation(applyCurrentProxySelection, "应用结果", "应用失败");

  const selectedServer = serverProfiles.find((p) => p.profile_id === selectedServerProfile);
  const desiredOverride = proxyOverridePreview(bypassProfiles, selectedBypassProfiles, bypassLocal);
  const canApplyProxy = serverProfiles.length > 0 && (selectedBypassProfiles.length > 0 || bypassLocal);
  const proxyToggling = applyingProxy || disableProxy.isPending || applyProxy.isPending;

  if (proxyCfgLoading) {
    return <TabsPageSkeleton />;
  }

  if (proxyCfgError) {
    return (
      <>
        {!embedded && <ToolPageHead kicker="Proxy" title="本地代理" />}
        <QueryErrorState title="初始化失败" error={proxyCfgError} onRetry={() => void refetchProxyCfg()} />
      </>
    );
  }

  return (
    <>
      {!embedded && (
        <ToolPageHead
          kicker="Proxy"
          title="本地代理"
          help="修改当前 Windows 用户的系统代理。仅遵循系统代理的应用受影响；NLP 模型下载代理请在设置 → 数据与存储中配置。"
        />
      )}

      <div className="space-y-4">
        {proxyStateError && (
          <QueryErrorState title="读取代理状态失败" error={proxyStateError} onRetry={refreshProxyState} />
        )}
        <FadeIn>
          <ProxyStatusCard
            state={proxyStateError ? null : (proxyState ?? null)}
            refreshing={proxyStateFetching}
            toggling={proxyToggling}
            canEnable={canApplyProxy}
            onToggle={(enabled) => void handleProxyToggle(enabled)}
            onRefresh={refreshProxyState}
          />
        </FadeIn>

        <div className="overflow-x-auto rounded-lg border">
          <Table unwrapped className="w-full table-fixed text-left text-sm">
            <TableCaption className="text-muted-foreground p-3 text-left">
              实际状态与点击「应用」后的目标值；修改选择不会立即写入系统。
            </TableCaption>
            <TableHeader>
              <TableRow className="border-b">
                <TableHead className="p-3">项目</TableHead>
                <TableHead className="p-3">当前实际值</TableHead>
                <TableHead className="p-3">待应用值</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[
                ["状态", proxyState?.enabled ? "启用" : "关闭", "启用"],
                ["代理服务器", proxyState?.server || "未设置", selectedServer?.server || "未选择"],
                ["排除规则", proxyState?.proxy_override || "无", desiredOverride || "无"],
              ].map(([label, actual, desired]) => (
                <TableRow key={label} className="border-b last:border-0">
                  <TableHead className="p-3 font-medium">{label}</TableHead>
                  <TableCell className="p-3 break-all">
                    {proxyStateError || !proxyState ? "状态未知" : actual}
                  </TableCell>
                  <TableCell className="p-3 break-all">
                    {desired}
                    {!proxyStateError && proxyState && actual !== desired && (
                      <span className="text-muted-foreground ml-2 text-xs">有变更</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <FadeIn delay={40}>
          <Card>
            <CardContent className="grid gap-4 p-4 lg:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="proxy-server-profile">代理 Profile</Label>
                <Select
                  value={selectedServerProfile}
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
                  <StaggerList className="space-y-2">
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
                  </StaggerList>
                )}
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        <FadeIn delay={80}>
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
        </FadeIn>

        <FadeIn delay={120}>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" disabled={!canApplyProxy || proxyToggling} onClick={() => void handleApplyProxy()}>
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
        </FadeIn>

        {serverProfiles.length === 0 && (
          <EmptyState
            title="未配置代理 Profile"
            action={
              <Button asChild>
                <Link to="/net/proxy/manage">配置代理 Profile</Link>
              </Button>
            }
          />
        )}
      </div>
    </>
  );
}
