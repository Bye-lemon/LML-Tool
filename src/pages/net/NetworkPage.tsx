import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { FadeIn, StaggerList } from "@/components/layout/motion";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToolTab } from "@/hooks/useToolTab";
import { ToolConfigContent } from "../ToolConfigPage";
import { NetworkDiagnosticsPanel } from "@/components/network/NetworkDiagnosticsPanel";
import { ProfileCardsSkeleton } from "@/components/layout/PageSkeletons";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SlotArt } from "@/components/layout/state-art";
import { ActionProfileCard } from "@/components/layout/ActionProfileCard";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { STATE_COPY } from "@/lib/state-copy";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApplyNetworkProfileMutation } from "@/hooks/useMutations";
import { useNetworkBundleQuery } from "@/hooks/useQueries";
import { previewNetworkProfile, type NetworkPreviewDto } from "@/lib/tauri-commands";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogBody,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AdminBadge, networkProfileSummary, type AdminStatus, type NetworkProfile } from "./shared";

function NetworkProfilePanel({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) {
  const [searchParams] = useSearchParams();
  const intendedProfileId = searchParams.get("profile");
  const [selectedInterface, setSelectedInterface] = useState("");
  const [applyingNetworkId, setApplyingNetworkId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ interfaceName: string; data: NetworkPreviewDto } | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    onBusyChange(applyingNetworkId !== null || preview !== null);
  }, [applyingNetworkId, preview, onBusyChange]);

  const {
    data: networkBundle,
    isLoading: networkLoading,
    error: networkError,
    refetch: refetchNetwork,
  } = useNetworkBundleQuery(true);

  const applyNetwork = useApplyNetworkProfileMutation();

  const handleApplyNetwork = async (profileId: string) => {
    if (busy.current) return;
    const iface = selectedInterface.trim();
    if (!iface) {
      notifyOperationError("请选择网卡", "请先在上方选择要应用该 profile 的网卡。");
      return;
    }
    busy.current = true;
    setApplyingNetworkId(profileId);
    setOperationError(null);
    try {
      const data = await previewNetworkProfile(profileId, iface);
      setPreview({ interfaceName: iface, data });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setOperationError(message);
      notifyOperationError("无法预览，未修改网络", err);
    } finally {
      busy.current = false;
      setApplyingNetworkId(null);
    }
  };

  const confirmApplyNetwork = async () => {
    if (!preview || busy.current) return;
    const confirmed = preview;
    setPreview(null);
    busy.current = true;
    setApplyingNetworkId(confirmed.data.target.profile_id);
    setOperationError(null);
    try {
      const msg = await applyNetwork.mutateAsync({
        profileId: confirmed.data.target.profile_id,
        interfaceOverride: confirmed.interfaceName,
        expectedPreview: confirmed.data.snapshot_token,
      });
      notifyOperationSuccess("应用结果", msg);
    } catch (err) {
      setOperationError(err instanceof Error ? err.message : String(err));
      notifyOperationError("应用失败", err);
    } finally {
      busy.current = false;
      setApplyingNetworkId(null);
    }
  };

  const networkProfiles = (networkBundle?.network?.profiles ?? []) as NetworkProfile[];
  const interfaces = networkBundle?.interfaces ?? [];
  const selectedDetails =
    networkError || networkBundle?.detailsError
      ? undefined
      : networkBundle?.details?.find((item) => item.name === selectedInterface);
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
      <div className="space-y-4">
        <FadeIn>
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 p-4">
              <Label htmlFor="net-interface-select" className="shrink-0 text-sm font-medium">
                目标网卡
              </Label>
              <Select
                value={selectedInterface}
                onValueChange={setSelectedInterface}
                disabled={networkLoading || interfaces.length === 0 || applyingNetworkId !== null || preview !== null}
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
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                disabled={networkLoading || applyingNetworkId !== null}
                onClick={() => void refetchNetwork()}
              >
                刷新状态
              </Button>
            </CardContent>
            {networkBundle?.detailsError && (
              <p role="alert" className="text-destructive px-4 pb-4 text-sm">
                读取网卡详情失败：{networkBundle.detailsError}
              </p>
            )}
            {selectedInterface && !selectedDetails && (
              <p className="text-muted-foreground px-4 pb-4 text-sm">当前网卡详情未知，请刷新状态。</p>
            )}
            {selectedDetails && (
              <dl className="responsive-fields gap-2 px-4 pb-4 text-sm">
                <div>
                  <dt className="text-muted-foreground">连接状态</dt>
                  <dd>{selectedDetails.status}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">设备</dt>
                  <dd>{selectedDetails.description}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">当前 IPv4 / 前缀</dt>
                  <dd>{selectedDetails.ipv4.join("，") || "未分配"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">当前 IPv4 DNS</dt>
                  <dd>{selectedDetails.dns.join("，") || "未配置"}</dd>
                </div>
              </dl>
            )}
          </Card>
        </FadeIn>

        <p className="text-muted-foreground text-sm">
          更改 IP 或 DNS 可能中断网络、远程桌面与下载；先预览，确认后请求管理员权限。
        </p>

        {operationError && (
          <p role="alert" className="text-destructive text-sm whitespace-pre-wrap">
            {operationError}
          </p>
        )}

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
            className="py-6"
            illustration={<SlotArt className="w-[200px]" />}
            title={STATE_COPY.unconfigured.title}
            description="先建一个网络方案，再回来切换 IP 与 DNS。"
            quote={STATE_COPY.unconfigured.quote}
            quoteBy={STATE_COPY.unconfigured.quoteBy}
            action={
              <Button asChild>
                <Link to="/net/interface/manage">{STATE_COPY.unconfigured.action}</Link>
              </Button>
            }
          />
        ) : (
          <StaggerList className="space-y-3">
            {networkProfiles.map((p) => (
              <ActionProfileCard
                key={p.profile_id}
                name={p.name}
                summary={networkProfileSummary(p)}
                badge={
                  <>
                    {p.profile_id === intendedProfileId && <Badge variant="outline">待预览</Badge>}
                    {p.mode === "dhcp" ? (
                      <Badge variant="secondary">DHCP</Badge>
                    ) : (
                      <Badge variant="outline">静态 IP</Badge>
                    )}
                  </>
                }
                loading={applyingNetworkId === p.profile_id}
                disabled={applyingNetworkId !== null || preview !== null}
                onAction={() => void handleApplyNetwork(p.profile_id)}
              />
            ))}
          </StaggerList>
        )}
      </div>

      <AlertDialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认网卡变更</AlertDialogTitle>
            <AlertDialogDescription>
              将修改网卡「{preview?.interfaceName}」的 IPv4 地址、网关和 DNS，可能中断网络、远程桌面及下载。
              失败时会尝试恢复原配置；恢复失败时将显示手动恢复信息。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody>
            {preview && (
              <div className="space-y-3 text-sm">
                <div>
                  <p className="font-medium">当前配置</p>
                  <p className="break-words">
                    {networkProfileSummary({ ...preview.data.current, profile_id: "", name: "" })}
                  </p>
                </div>
                <div>
                  <p className="font-medium">应用后：{preview.data.target.name}</p>
                  <p className="break-words">{networkProfileSummary(preview.data.target as NetworkProfile)}</p>
                </div>
                <p className="text-muted-foreground">确认前若网卡状态或配置内容变化，操作将终止并要求重新预览。</p>
              </div>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmApplyNetwork()}>确认应用</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default function NetworkPage() {
  const [profileBusy, setProfileBusy] = useState(false);
  const [activeTab, setActiveTab] = useToolTab("/net/interface", "profiles", { manage: "/net/interface/manage" }, [
    "diagnostics",
  ]);
  return (
    <PageShell wide>
      <ToolPageHead
        title="网卡配置"
        help="DHCP 自动获取地址；静态 IP 使用所选 profile 的地址、网关和 DNS。诊断中的目标探测需要单独发起。"
      />
      <Tabs activationMode="manual" value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start" aria-label="网卡配置">
          <TabsTrigger value="profiles">网络配置</TabsTrigger>
          <TabsTrigger value="diagnostics" disabled={profileBusy}>
            网络诊断
          </TabsTrigger>
          <TabsTrigger value="manage" disabled={profileBusy}>
            网络方案管理
          </TabsTrigger>
        </TabsList>
        <TabsContent value="profiles">
          <NetworkProfilePanel onBusyChange={setProfileBusy} />
        </TabsContent>
        <TabsContent value="diagnostics">
          <NetworkDiagnosticsPanel />
        </TabsContent>
        <TabsContent value="manage">
          <ToolConfigContent featureId="network" />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
