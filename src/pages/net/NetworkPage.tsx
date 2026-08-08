import { useState } from "react";
import { FadeIn, StaggerList } from "@/components/layout/motion";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { ProfileCardsSkeleton } from "@/components/layout/PageSkeletons";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ActionProfileCard } from "@/components/layout/ActionProfileCard";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApplyNetworkProfileMutation } from "@/hooks/useMutations";
import { useNetworkBundleQuery } from "@/hooks/useQueries";
import { AdminBadge, networkProfileSummary, type AdminStatus, type NetworkProfile } from "./shared";

export default function NetworkPage() {
  const [selectedInterface, setSelectedInterface] = useState("");
  const [applyingNetworkId, setApplyingNetworkId] = useState<string | null>(null);

  const {
    data: networkBundle,
    isLoading: networkLoading,
    error: networkError,
    refetch: refetchNetwork,
  } = useNetworkBundleQuery(true);

  const applyNetwork = useApplyNetworkProfileMutation();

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

  return (
    <>
      <ToolPageHead kicker="Network" title="网卡配置" lead="为指定网卡应用 DHCP 或静态 IP profile。" />

      <div className="space-y-4">
        <FadeIn>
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
        </FadeIn>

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
          <StaggerList className="space-y-3">
            {networkProfiles.map((p) => (
              <ActionProfileCard
                key={p.profile_id}
                name={p.name}
                summary={networkProfileSummary(p)}
                badge={
                  p.mode === "dhcp" ? <Badge variant="secondary">DHCP</Badge> : <Badge variant="outline">静态 IP</Badge>
                }
                loading={applyingNetworkId === p.profile_id}
                disabled={applyingNetworkId !== null && applyingNetworkId !== p.profile_id}
                onAction={() => void handleApplyNetwork(p.profile_id)}
              />
            ))}
          </StaggerList>
        )}
      </div>
    </>
  );
}
