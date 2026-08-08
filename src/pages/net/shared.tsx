import { RefreshCw, Shield, ShieldAlert } from "lucide-react";
import { BypassRulesDialogButton, parseProxyOverride } from "@/components/proxy/BypassRulesDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export interface ProxyState {
  enabled: boolean;
  server: string;
  proxy_override: string;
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
