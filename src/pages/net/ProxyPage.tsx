import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { DataGridColumns, DataGridCaption, DataGridRow, DataGridHead, DataGridCell } from "@/components/ui/data-grid";
import { useCallback, useMemo, useRef, useState } from "react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { FadeIn, StaggerList } from "@/components/layout/motion";
import { TabsPageSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { EmptyState } from "@/components/layout/EmptyState";
import { SlotArt } from "@/components/layout/state-art";
import { BypassRulesDialogButton } from "@/components/proxy/BypassRulesDialog";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { HelpTooltip } from "@/components/ui/tooltip";
import { ChevronDown } from "@/components/ui/fluent-icons";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { useApplyProxyMutation } from "@/hooks/useMutations";
import { useProxyConfigQuery, useProxyStateQuery } from "@/hooks/useQueries";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { ProxyStatusStrip } from "./shared";
import { Link } from "react-router-dom";
import { proxyOverridePreview, setupScriptAddressError } from "@/lib/proxy-preview";

export default function ProxyPage({ embedded = false }: { embedded?: boolean }) {
  const [selectedServerProfile, setSelectedServerProfile] = useState("");
  const [selectedBypassProfiles, setSelectedBypassProfiles] = useState<string[]>([]);
  const [bypassLocal, setBypassLocal] = useState(false);
  const [applyingProxy, setApplyingProxy] = useState(false);
  const [manualEnabled, setManualEnabled] = useState(false);
  const [useSetupScript, setUseSetupScript] = useState(false);
  const [setupScriptUrl, setSetupScriptUrl] = useState("");
  const [edited, setEdited] = useState({ manual: false, script: false });
  const dirty = edited.manual || edited.script;
  useUnsavedChanges(dirty);
  const markManualEdited = () => setEdited((current) => ({ ...current, manual: true }));
  const markScriptEdited = () => setEdited((current) => ({ ...current, script: true }));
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
  const actualKey =
    proxyState && !proxyStateError
      ? JSON.stringify([
          proxyState.enabled,
          proxyState.server,
          proxyState.proxy_override,
          proxyState.use_setup_script,
          proxyState.setup_script_url,
        ])
      : null;
  const [previousActual, setPreviousActual] = useState<string | null>(null);
  if (actualKey !== null && actualKey !== previousActual && proxyState) {
    setPreviousActual(actualKey);
    setManualEnabled(proxyState.enabled);
    setUseSetupScript(proxyState.use_setup_script ?? false);
    setSetupScriptUrl(proxyState.setup_script_url ?? "");
    setEdited({ manual: false, script: false });
  }

  const serverProfiles = useMemo(() => proxyCfg?.server_profiles ?? [], [proxyCfg?.server_profiles]);
  const bypassProfiles = useMemo(() => proxyCfg?.bypass_profiles ?? [], [proxyCfg?.bypass_profiles]);

  const selectionKey = JSON.stringify([
    serverProfiles.map((p) => p.profile_id),
    bypassProfiles.map((p) => p.profile_id),
    proxyCfg?.default_server_profile,
    proxyCfg?.default_bypass_profiles,
    proxyCfg?.bypass_local,
  ]);
  const [previousConfig, setPreviousConfig] = useState<string | null>(null);
  if (previousConfig !== selectionKey) {
    setPreviousConfig(selectionKey);
    if (!serverProfiles.some((p) => p.profile_id === selectedServerProfile)) {
      const defaultId = proxyCfg?.default_server_profile;
      setSelectedServerProfile(
        serverProfiles.find((p) => p.profile_id === defaultId)?.profile_id ?? serverProfiles[0]?.profile_id ?? "",
      );
    }
    const valid = selectedBypassProfiles.filter((id) => bypassProfiles.some((p) => p.profile_id === id));
    const defaults = (proxyCfg?.default_bypass_profiles ?? []).filter((id) =>
      bypassProfiles.some((p) => p.profile_id === id),
    );
    setSelectedBypassProfiles(valid.length ? valid : defaults);
    if (proxyCfg) setBypassLocal(proxyCfg.bypass_local);
  }

  const refreshProxyState = useCallback(() => {
    void refetchProxyState();
  }, [refetchProxyState]);

  const runProxyOperation = async (
    operation: () => Promise<string | null>,
    successTitle: string,
    errorTitle: string,
  ) => {
    if (operationLock.current || applyProxy.isPending || proxyStateFetching || proxyStateError || !proxyState) return;
    operationLock.current = true;
    setApplyingProxy(true);
    try {
      const msg = await operation();
      if (msg !== null) {
        setEdited({ manual: false, script: false });
        notifyOperationSuccess(successTitle, msg);
      }
    } catch (err) {
      notifyOperationError(errorTitle, err);
    } finally {
      // A failed write may have partially applied; read actual state before another write.
      try {
        const result = await refetchProxyState();
        if (result.error) notifyOperationError("读取代理状态失败", result.error);
      } catch (err) {
        notifyOperationError("读取代理状态失败", err);
      } finally {
        operationLock.current = false;
        setApplyingProxy(false);
      }
    }
  };

  const applyCurrentProxySelection = async (): Promise<string | null> => {
    if (!edited.manual && !edited.script) return null;
    if (edited.manual && manualEnabled && !selectedServerProfile) {
      notifyOperationError("请选择配置", "请选择代理 Profile。");
      return null;
    }
    const scriptError = edited.script && useSetupScript ? setupScriptAddressError(setupScriptUrl) : null;
    if (scriptError) {
      notifyOperationError("脚本地址无效", scriptError);
      return null;
    }
    return applyProxy.mutateAsync({
      serverProfileId: selectedServerProfile,
      bypassProfileIds: selectedBypassProfiles,
      bypassLocal,
      settings: {
        enabled: manualEnabled,
        use_setup_script: useSetupScript,
        setup_script_url: setupScriptUrl.trim(),
        apply_manual: edited.manual,
        apply_setup_script: edited.script,
      },
    });
  };

  const toggleBypassProfile = (profileId: string, enabled: boolean) => {
    markManualEdited();
    setSelectedBypassProfiles((prev) => {
      if (enabled) return prev.includes(profileId) ? prev : [...prev, profileId];
      return prev.filter((id) => id !== profileId);
    });
  };

  const handleApplyProxy = () => runProxyOperation(applyCurrentProxySelection, "应用结果", "应用失败");

  const selectedServer = serverProfiles.find((p) => p.profile_id === selectedServerProfile);
  const desiredOverride = proxyOverridePreview(bypassProfiles, selectedBypassProfiles, bypassLocal);
  const scriptError = edited.script && useSetupScript ? setupScriptAddressError(setupScriptUrl) : null;
  const canApplyProxy =
    !!proxyState &&
    !proxyStateError &&
    !proxyStateFetching &&
    (edited.manual || edited.script) &&
    (!edited.manual || !manualEnabled || !!selectedServer) &&
    !scriptError;
  const proxyToggling = applyingProxy || applyProxy.isPending;
  const editingLocked = proxyToggling || !proxyState || !!proxyStateError || proxyStateFetching;
  const pendingSummary = useMemo(() => {
    const sections: string[] = [];
    if (edited.manual) sections.push("手动代理");
    if (edited.script) sections.push("设置脚本");
    return sections.length ? `将应用：${sections.join("、")}` : "没有待应用的更改";
  }, [edited.manual, edited.script]);
  const selectedBypassNames = bypassProfiles
    .filter((profile) => selectedBypassProfiles.includes(profile.profile_id))
    .map((profile) => profile.name || profile.profile_id);

  if (proxyCfgLoading) {
    return <TabsPageSkeleton />;
  }

  if (proxyCfgError) {
    return (
      <>
        {!embedded && <ToolPageHead title="本地代理" />}
        <QueryErrorState title="初始化失败" error={proxyCfgError} onRetry={() => void refetchProxyCfg()} />
      </>
    );
  }

  return (
    <>
      {!embedded && (
        <ToolPageHead
          title="本地代理"
          help="修改当前 Windows 用户的系统代理。仅遵循系统代理的应用受影响；NLP 模型下载代理请在设置 → 数据与存储中配置。"
        />
      )}

      <div className="@container/proxy mx-auto w-full max-w-[100rem] space-y-4">
        {proxyStateError && (
          <QueryErrorState title="读取代理状态失败" error={proxyStateError} onRetry={refreshProxyState} />
        )}
        <FadeIn>
          <ProxyStatusStrip
            state={proxyStateError ? null : (proxyState ?? null)}
            refreshing={proxyStateFetching}
            toggling={proxyToggling}
            onRefresh={refreshProxyState}
          />
        </FadeIn>
        <fieldset disabled={editingLocked} className="space-y-4">
          <div className="grid items-stretch gap-4 @min-[52rem]/proxy:grid-cols-2">
            <FadeIn delay={40}>
              <Card className="h-full">
                <CardContent className="flex h-full flex-col gap-4 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold">使用代理服务器</h2>
                      <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                        关闭后应用会停用系统手动代理。
                      </p>
                    </div>
                    <Switch
                      id="proxy-manual-enabled"
                      aria-label="使用代理服务器"
                      checked={manualEnabled}
                      onCheckedChange={(value) => {
                        markManualEdited();
                        setManualEnabled(value);
                      }}
                    />
                  </div>
                  <fieldset disabled={!manualEnabled} className="max-w-xl space-y-2">
                    <Label htmlFor="proxy-server-profile">代理 Profile</Label>
                    <Select
                      value={selectedServerProfile}
                      onValueChange={(value) => {
                        markManualEdited();
                        setSelectedServerProfile(value);
                      }}
                      disabled={serverProfiles.length === 0 || !manualEnabled || proxyToggling}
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
                    {serverProfiles.length === 0 && (
                      <Button variant="link" className="h-auto px-0" asChild>
                        <Link to="/net/proxy/manage">配置代理 Profile</Link>
                      </Button>
                    )}
                  </fieldset>
                </CardContent>
              </Card>
            </FadeIn>
            <FadeIn delay={80}>
              <Card className="h-full">
                <CardContent className="flex h-full flex-col gap-4 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2">
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold">使用设置脚本</h2>
                        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                          关闭后应用会停用系统设置脚本。
                        </p>
                      </div>
                      <HelpTooltip label="PAC 设置脚本">
                        PAC 根据访问地址自动选择代理；手动排除规则不覆盖脚本规则。
                      </HelpTooltip>
                    </div>
                    <Switch
                      id="proxy-setup-script"
                      aria-label="使用设置脚本"
                      checked={useSetupScript}
                      onCheckedChange={(value) => {
                        markScriptEdited();
                        setUseSetupScript(value);
                      }}
                    />
                  </div>
                  <fieldset disabled={!useSetupScript} className="max-w-2xl space-y-2">
                    <Label htmlFor="proxy-script-url">脚本地址</Label>
                    <Input
                      id="proxy-script-url"
                      type="url"
                      value={setupScriptUrl}
                      placeholder="HTTP 或 HTTPS 地址"
                      aria-describedby={scriptError ? "proxy-script-error" : undefined}
                      aria-invalid={!!scriptError}
                      onChange={(event) => {
                        markScriptEdited();
                        setSetupScriptUrl(event.target.value);
                      }}
                    />
                    {scriptError && (
                      <p id="proxy-script-error" className="text-destructive text-sm">
                        {scriptError}
                      </p>
                    )}
                  </fieldset>
                </CardContent>
              </Card>
            </FadeIn>
          </div>
          <FadeIn delay={120}>
            <Card>
              <CardContent className="space-y-4 p-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold">排除规则</h2>
                  <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                    仅在使用代理服务器时生效；命中规则的地址直连。两者同时开启时，Windows 优先使用设置脚本。
                  </p>
                </div>
                <fieldset disabled={!manualEnabled} className="space-y-4">
                  <details className="group">
                    <summary
                      aria-label="选择排除规则"
                      className="focus-windows cursor-pointer list-none [&::-webkit-details-marker]:hidden"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">排除 Profile</h3>
                        <span className="text-muted-foreground flex items-center gap-2 text-xs tabular-nums">
                          已选 {selectedBypassProfiles.length} 组
                          <ChevronDown className="duration-ui h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                        </span>
                      </div>
                      <p className="text-muted-foreground mt-1 truncate text-sm">
                        {selectedBypassNames.join("、") || "未选择排除 Profile"}
                      </p>
                    </summary>
                    <div role="group" aria-label="排除 Profile（可多选组合）" className="mt-2">
                      {bypassProfiles.length === 0 ? (
                        <EmptyState
                          className="mt-3 py-6"
                          illustration={<SlotArt className="w-[112px]" />}
                          title={STATE_COPY.unconfigured.title}
                          description="先在代理管理里建一组排除规则，这里就能选用。"
                          quote={STATE_COPY.unconfigured.quote}
                          quoteBy={STATE_COPY.unconfigured.quoteBy}
                          action={
                            <Button variant="link" className="h-auto px-0" asChild>
                              <a href="#/net/proxy/manage">{STATE_COPY.unconfigured.action}</a>
                            </Button>
                          }
                        />
                      ) : (
                        <StaggerList className="divide-y">
                          {bypassProfiles.map((p) => (
                            <div key={p.profile_id} className="flex items-center justify-between gap-3 py-3">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium">{p.name || p.profile_id}</p>
                                <p className="text-muted-foreground text-sm">{p.entries.length} 条规则</p>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <BypassRulesDialogButton title={p.name || p.profile_id} entries={p.entries} />
                                <Switch
                                  checked={selectedBypassProfiles.includes(p.profile_id)}
                                  aria-label={`使用排除 Profile ${p.name || p.profile_id}`}
                                  onCheckedChange={(checked) => toggleBypassProfile(p.profile_id, checked)}
                                />
                              </div>
                            </div>
                          ))}
                        </StaggerList>
                      )}
                    </div>
                  </details>
                  <div className="flex items-center justify-between gap-3 border-t pt-4">
                    <div className="flex min-w-0 items-center gap-2">
                      <Label htmlFor="proxy-bypass-local">本地(Intranet)地址不走代理</Label>
                      <HelpTooltip label="本地地址排除规则">
                        使用 Windows 的 &lt;local&gt; 规则，排除不含点的主机名；其他内网地址由排除 Profile 决定。
                      </HelpTooltip>
                    </div>
                    <Switch
                      id="proxy-bypass-local"
                      checked={bypassLocal}
                      onCheckedChange={(value) => {
                        markManualEdited();
                        setBypassLocal(value);
                      }}
                    />
                  </div>
                </fieldset>
              </CardContent>
            </Card>
          </FadeIn>
        </fieldset>
        <details className="group rounded-lg border">
          <summary className="focus-windows flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
            查看应用前后对照
            <ChevronDown className="duration-ui h-4 w-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="overflow-x-auto border-t">
            <DataGridRecords
              unwrapped
              aria-label="系统代理实际值与待应用值"
              className="w-full table-fixed text-left text-sm"
              records={[
                [
                  "使用代理服务器",
                  proxyState?.enabled ? "开启" : "关闭",
                  (edited.manual ? manualEnabled : proxyState?.enabled) ? "开启" : "关闭",
                ],
                [
                  "代理服务器",
                  proxyState?.server || "未设置",
                  edited.manual && manualEnabled ? selectedServer?.server || "未选择" : proxyState?.server || "未设置",
                ],
                [
                  "排除规则",
                  proxyState?.proxy_override || "无",
                  edited.manual && manualEnabled ? desiredOverride || "无" : proxyState?.proxy_override || "无",
                ],
                [
                  "使用设置脚本",
                  proxyState?.use_setup_script ? "开启" : "关闭",
                  (edited.script ? useSetupScript : proxyState?.use_setup_script) ? "开启" : "关闭",
                ],
                [
                  "脚本地址",
                  proxyState?.setup_script_url || "未设置",
                  (edited.script ? setupScriptUrl.trim() : proxyState?.setup_script_url) || "未设置",
                ],
              ].map(([label, actual, desired], __gridIndex) => {
                return {
                  id: String(label),
                  cells: [
                    <DataGridHead scope="row" className="h-auto p-3 font-medium">
                      {label}
                    </DataGridHead>,
                    <DataGridCell className="p-3 break-all">
                      {proxyStateError || !proxyState ? "状态未知" : actual}
                    </DataGridCell>,
                    <DataGridCell className="p-3 break-all">
                      {desired}
                      {!proxyStateError && proxyState && actual !== desired && (
                        <span className="text-muted-foreground ml-2 text-sm">有变更</span>
                      )}
                    </DataGridCell>,
                  ],
                  renderRow: (__gridCells: DataGridRowContent) => (
                    <DataGridRow className="border-b last:border-0">{__gridCells}</DataGridRow>
                  ),
                };
              })}
              header={
                <>
                  <DataGridCaption className="sr-only">当前系统设置与待应用设置</DataGridCaption>
                  <DataGridColumns
                    rowClassName="border-b"
                    headClassName="p-3"
                    labels={["项目", "当前实际值", "待应用值"]}
                  />
                </>
              }
            />
          </div>
        </details>
        <SettingsSaveBar
          saving={proxyToggling}
          disabled={!canApplyProxy}
          onSave={() => void handleApplyProxy()}
          saveLabel="应用"
          extra={
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {dirty ? <Badge variant="outline">未保存</Badge> : null}
              <span className="text-muted-foreground">{pendingSummary}</span>
              {proxyToggling ? (
                <span role="status" className="text-muted-foreground">
                  正在应用并确认系统状态…
                </span>
              ) : null}
            </div>
          }
        />
      </div>
    </>
  );
}
