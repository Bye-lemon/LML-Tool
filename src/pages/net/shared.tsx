import { RefreshCw, Shield, ShieldAlert } from "@/components/ui/fluent-icons";
import { BypassRulesDialogButton, parseProxyOverride } from "@/components/proxy/BypassRulesDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface ProxyState {
  enabled: boolean;
  server: string;
  proxy_override: string;
  use_setup_script: boolean;
  setup_script_url: string;
  auto_detect: boolean;
}

export interface NetworkProfile {
  profile_id: string;
  name: string;
  mode: string;
  ip: string;
  mask: string;
  gateway: string;
  dns_display: string;
}

export type AdminStatus = "loading" | "elevated" | "normal" | "unknown" | "failed";

export function networkProfileSummary(p: NetworkProfile): string {
  return p.mode === "dhcp" ? `DHCP，DNS ${p.dns_display}` : `${p.ip} / ${p.mask} / ${p.gateway}，DNS ${p.dns_display}`;
}

export function ProxyStatusCard({
  state,
  refreshing,
  toggling,
  onRefresh,
}: {
  state: ProxyState | null;
  refreshing: boolean;
  toggling: boolean;
  onRefresh: () => void;
}) {
  const bypassEntries = state?.proxy_override ? parseProxyOverride(state.proxy_override) : [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
        <div className="space-y-1">
          <CardTitle className="text-base">当前系统代理</CardTitle>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="shrink-0"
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
          <p className="text-muted-foreground text-sm">
            {refreshing ? "正在读取系统代理…" : "当前系统代理状态不可用。"}
          </p>
        ) : (
          <dl className="grid grid-cols-2 gap-4 text-sm @min-[48rem]/proxy:grid-cols-3">
            <div className="min-w-0 space-y-1">
              <dt className="text-muted-foreground">手动代理</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <Badge variant={state.enabled ? "success" : "secondary"}>{state.enabled ? "开启" : "关闭"}</Badge>
                {state.enabled && (
                  <>
                    <span className="font-mono break-all">{state.server}</span>
                    {bypassEntries.length > 0 && (
                      <BypassRulesDialogButton
                        title="当前系统代理排除"
                        entries={bypassEntries}
                        summary={`排除 ${bypassEntries.length} 条`}
                        showSummary
                      />
                    )}
                  </>
                )}
              </dd>
            </div>
            <div className="min-w-0 space-y-1">
              <dt className="text-muted-foreground">PAC 设置脚本</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={state.use_setup_script ? "success" : "secondary"}
                  aria-label={`设置脚本${state.use_setup_script ? "开启" : "关闭"}`}
                >
                  {state.use_setup_script ? "开启" : "关闭"}
                </Badge>
                {state.use_setup_script && <span className="font-mono break-all">{state.setup_script_url}</span>}
              </dd>
            </div>
            <div className="col-span-2 flex items-center gap-2 @min-[48rem]/proxy:col-span-1 @min-[48rem]/proxy:block @min-[48rem]/proxy:space-y-1">
              <dt className="text-muted-foreground">自动检测设置</dt>
              <dd>{state.auto_detect ? "开启" : "关闭"} · 保持不变</dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

export function AdminBadge({ status }: { status: AdminStatus }) {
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
