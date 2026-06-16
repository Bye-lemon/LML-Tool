import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2, RefreshCw } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

interface ProxyProfile {
  profile_id: string;
  name: string;
  server: string;
  bypass_display: string;
  bypass_local: boolean;
}

interface ProxyConfig {
  default_profile: string;
  profiles: ProxyProfile[];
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

interface NetworkConfig {
  default_interface: string;
  profiles: NetworkProfile[];
}

type AdminStatus = "loading" | "elevated" | "normal" | "unknown" | "failed";

function proxyProfileSummary(p: ProxyProfile): string {
  return `${p.server}${p.bypass_display ? `，排除：${p.bypass_display}` : ""}${p.bypass_local ? "，本地地址不走代理" : ""}`;
}

function networkProfileSummary(p: NetworkProfile): string {
  return p.mode === "dhcp" ? `DHCP，DNS ${p.dns_display}` : `${p.ip} / ${p.mask} / ${p.gateway}，DNS ${p.dns_display}`;
}

function ProxyStateDisplay({ state }: { state: ProxyState | null }) {
  if (state == null) {
    return <p className="text-sm text-muted-foreground">当前系统代理状态不可用（仅 Windows 可读取）。</p>;
  }
  if (state.enabled) {
    return (
      <p className="text-sm text-green-600 dark:text-green-400">
        当前代理：<strong>{state.server}</strong>
        {state.proxy_override ? `，排除：${state.proxy_override}` : ""}
      </p>
    );
  }
  return <p className="text-sm text-muted-foreground">当前未启用本地代理。</p>;
}

export default function NetPage() {
  const { showAlert } = useModals();
  const [initialLoading, setInitialLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [proxyCfg, setProxyCfg] = useState<ProxyConfig | null>(null);
  const [proxyState, setProxyState] = useState<ProxyState | null>(null);
  const [proxyRefreshing, setProxyRefreshing] = useState(false);
  const [proxyDisabling, setProxyDisabling] = useState(false);
  const [applyingProxyId, setApplyingProxyId] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState("proxy");
  const [ipTabLoaded, setIpTabLoaded] = useState(false);
  const [ipTabLoading, setIpTabLoading] = useState(false);
  const [ipTabError, setIpTabError] = useState<string | null>(null);
  const [networkProfiles, setNetworkProfiles] = useState<NetworkProfile[]>([]);
  const [interfaces, setInterfaces] = useState<string[]>([]);
  const [selectedInterface, setSelectedInterface] = useState("");
  const [adminStatus, setAdminStatus] = useState<AdminStatus>("loading");
  const [applyingNetworkId, setApplyingNetworkId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setInitialLoading(true);
      setInitError(null);
      try {
        const [pxCfg, pxState] = await Promise.all([
          invoke<ProxyConfig>("load_proxy_config").catch(() => ({ default_profile: "", profiles: [] })),
          invoke<ProxyState>("get_current_proxy_state").catch(() => null),
        ]);
        if (cancelled) return;
        setProxyCfg(pxCfg);
        setProxyState(pxState);
      } catch (e) {
        if (!cancelled) setInitError(String(e));
      } finally {
        if (!cancelled) setInitialLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshProxyState = useCallback(async () => {
    setProxyRefreshing(true);
    try {
      const state = await invoke<ProxyState>("get_current_proxy_state").catch(() => null);
      setProxyState(state);
    } finally {
      setProxyRefreshing(false);
    }
  }, []);

  const handleDisableProxy = async () => {
    setProxyDisabling(true);
    try {
      const msg = await invoke<string>("disable_proxy");
      await showAlert("已关闭代理", msg);
      await refreshProxyState();
    } catch (err) {
      await showAlert("关闭代理失败", String(err));
    } finally {
      setProxyDisabling(false);
    }
  };

  const handleApplyProxy = async (profileId: string) => {
    setApplyingProxyId(profileId);
    try {
      const msg = await invoke<string>("apply_proxy_profile", { profileId });
      await showAlert("应用结果", msg);
      await refreshProxyState();
    } catch (err) {
      await showAlert("应用失败", String(err));
    } finally {
      setApplyingProxyId(null);
    }
  };

  const loadIpTab = useCallback(async () => {
    if (ipTabLoaded || ipTabLoading) return;
    setIpTabLoading(true);
    setIpTabError(null);
    setAdminStatus("loading");
    try {
      const [netCfg, ifaces] = await Promise.all([
        invoke<NetworkConfig>("load_network_config").catch(() => null),
        invoke<string[]>("list_network_interfaces").catch(() => []),
      ]);
      setNetworkProfiles(netCfg?.profiles ?? []);
      setInterfaces(ifaces ?? []);
      setSelectedInterface("");
      setIpTabLoaded(true);

      invoke<boolean>("is_process_elevated")
        .then((elevated) => setAdminStatus(elevated ? "elevated" : "normal"))
        .catch(() => setAdminStatus("unknown"));
    } catch (e) {
      setIpTabError(String(e));
      setAdminStatus("failed");
    } finally {
      setIpTabLoading(false);
    }
  }, [ipTabLoaded, ipTabLoading]);

  useEffect(() => {
    if (activeTab === "ip") void loadIpTab();
  }, [activeTab, loadIpTab]);

  const handleApplyNetwork = async (profileId: string) => {
    const iface = selectedInterface.trim();
    if (!iface) {
      await showAlert("请选择网卡", "请先在上方选择要应用该 profile 的网卡。");
      return;
    }
    setApplyingNetworkId(profileId);
    try {
      const msg = await invoke<string>("apply_network_profile", { profileId, interfaceOverride: iface });
      await showAlert("应用结果", msg);
    } catch (err) {
      await showAlert("应用失败", String(err));
    } finally {
      setApplyingNetworkId(null);
    }
  };

  const adminStatusText =
    adminStatus === "loading"
      ? "权限：加载中…"
      : adminStatus === "elevated"
        ? "当前权限：管理员"
        : adminStatus === "normal"
          ? "当前权限：普通用户"
          : adminStatus === "failed"
            ? "权限：加载失败"
            : "当前权限：未知";

  if (initialLoading) {
    return (
      <div className="mx-auto flex max-w-6xl items-center gap-2 p-6 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        加载中…
      </div>
    );
  }

  if (initError) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <ToolPageHead kicker="Network" title="网络" lead="切换本地代理 profile，或为网卡应用 DHCP / 固定 IP。" />
        <p className="text-sm text-destructive">{initError}</p>
      </div>
    );
  }

  const proxyProfiles = proxyCfg?.profiles ?? [];

  return (
    <div className="mx-auto max-w-6xl p-6">
      <ToolPageHead kicker="Network" title="网络" lead="切换本地代理 profile，或为网卡应用 DHCP / 固定 IP 配置。" />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList aria-label="网络与代理">
          <TabsTrigger value="proxy">本地代理</TabsTrigger>
          <TabsTrigger value="ip">网络 IP</TabsTrigger>
        </TabsList>

        <TabsContent value="proxy" className="space-y-4">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <ProxyStateDisplay state={proxyState} />
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-8 w-8 shrink-0"
              title="重新查询当前系统代理状态"
              aria-label="刷新代理状态"
              disabled={proxyRefreshing}
              onClick={() => void refreshProxyState()}
            >
              <RefreshCw className={cn("h-4 w-4", proxyRefreshing && "animate-spin")} />
            </Button>
          </div>

          {proxyState?.enabled && (
            <Button type="button" variant="outline" disabled={proxyDisabling} onClick={() => void handleDisableProxy()}>
              {proxyDisabling ? "关闭中…" : "关闭代理"}
            </Button>
          )}

          <p className="text-sm text-muted-foreground">
            应用下方某一配置将启用对应代理；配置来自 <code>~/.lml-tool/config.toml</code> 的 [proxy] 段，可在设置中编辑。
          </p>

          {proxyProfiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              未配置代理 profile。在 设置 → 配置文件管理 → 代理 中用默认模板写入 <code>config.toml</code> 的 [proxy] 段。
            </p>
          ) : (
            <div className="space-y-3">
              {proxyProfiles.map((p) => (
                <div key={p.profile_id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
                  <div className="min-w-0">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-sm text-muted-foreground">{proxyProfileSummary(p)}</p>
                  </div>
                  <Button
                    type="button"
                    disabled={applyingProxyId !== null}
                    onClick={() => void handleApplyProxy(p.profile_id)}
                  >
                    {applyingProxyId === p.profile_id ? "应用中…" : "应用"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="ip" className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="net-interface-select" className="shrink-0">
              选择网卡：
            </Label>
            <Select
              value={selectedInterface || undefined}
              onValueChange={setSelectedInterface}
              disabled={ipTabLoading || interfaces.length === 0}
            >
              <SelectTrigger id="net-interface-select" className="w-[280px]">
                <SelectValue placeholder={ipTabLoading ? "加载中…" : interfaces.length === 0 ? "无可用网卡" : "请选择网卡"} />
              </SelectTrigger>
              <SelectContent>
                {interfaces.map((iface) => (
                  <SelectItem key={iface} value={iface}>
                    {iface}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span
              className={cn(
                "text-sm",
                adminStatus === "elevated" && "text-green-600 dark:text-green-400",
                adminStatus === "normal" && "text-muted-foreground",
                adminStatus === "unknown" && "text-amber-600 dark:text-amber-400"
              )}
              title="当前进程是否以管理员/root 运行"
            >
              {adminStatusText}
            </span>
          </div>

          <p className="text-sm text-muted-foreground">
            应用 profile 时将使用上方所选网卡。点击「应用」会请求管理员权限（若当前非管理员）。
          </p>

          {ipTabLoading ? (
            <div className="flex items-center gap-2 py-4 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : ipTabError ? (
            <p className="text-sm text-destructive">{ipTabError}</p>
          ) : networkProfiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              未配置 profile。在 设置 → 配置文件管理 → 网络 中用默认模板写入 <code>config.toml</code> 的 [network] 段。
            </p>
          ) : (
            <div className="space-y-3">
              {networkProfiles.map((p) => (
                <div key={p.profile_id} className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4">
                  <div className="min-w-0">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-sm text-muted-foreground">{networkProfileSummary(p)}</p>
                  </div>
                  <Button
                    type="button"
                    disabled={applyingNetworkId !== null}
                    onClick={() => void handleApplyNetwork(p.profile_id)}
                  >
                    {applyingNetworkId === p.profile_id ? "应用中…" : "应用"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
