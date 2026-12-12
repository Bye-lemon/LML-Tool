import { RefreshCw, Shield, ShieldAlert } from "@/components/ui/fluent-icons";
import { BypassRulesDialogButton, parseProxyOverride } from "@/components/proxy/BypassRulesDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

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

/** Read-only summary of the Windows system proxy, kept to one compact row above the editors. */
export function ProxyStatusStrip({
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
    <Card
      as="section"
      aria-label="当前系统代理"
      className="fluent-card text-card-foreground flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 text-sm"
    >
      <span className="text-muted-foreground shrink-0 text-xs">当前生效</span>
      {state == null ? (
        <p className="text-muted-foreground">{refreshing ? "正在读取系统代理…" : "当前系统代理状态不可用。"}</p>
      ) : (
        <dl className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-center gap-2">
            <dt className="text-muted-foreground shrink-0">手动代理</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge variant={state.enabled ? "success" : "secondary"}>{state.enabled ? "开启" : "关闭"}</Badge>
              {state.enabled && <span className="font-mono break-all">{state.server}</span>}
              {state.enabled && bypassEntries.length > 0 && (
                <BypassRulesDialogButton
                  title="当前系统代理排除"
                  entries={bypassEntries}
                  summary={`排除 ${bypassEntries.length} 条`}
                  showSummary
                />
              )}
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <dt className="text-muted-foreground shrink-0">PAC 设置脚本</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge
                variant={state.use_setup_script ? "success" : "secondary"}
                aria-label={`设置脚本${state.use_setup_script ? "开启" : "关闭"}`}
              >
                {state.use_setup_script ? "开启" : "关闭"}
              </Badge>
              {state.use_setup_script && <span className="font-mono break-all">{state.setup_script_url}</span>}
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <dt className="text-muted-foreground shrink-0">自动检测</dt>
            <dd className="flex items-center gap-2">
              <Badge variant="secondary">{state.auto_detect ? "开启" : "关闭"}</Badge>
              <span className="text-muted-foreground text-xs">本页不修改</span>
            </dd>
          </div>
        </dl>
      )}
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="ml-auto shrink-0"
        tooltip="重新查询当前系统代理状态"
        aria-label="刷新代理状态"
        disabled={refreshing || toggling}
        onClick={onRefresh}
      >
        <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
      </Button>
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
