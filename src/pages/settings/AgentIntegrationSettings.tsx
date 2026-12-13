import { useState } from "react";
import { toast } from "@/lib/toast";
import { ProfileCardsSkeleton } from "@/components/layout/PageSkeletons";
import { EmptyState } from "@/components/layout/EmptyState";
import { MissingArt } from "@/components/layout/state-art";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { STATE_COPY } from "@/lib/state-copy";
import { Spinner } from "@/components/ui/spinner";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMcpIntegrationTargetsQuery, useSkillIntegrationTargetsQuery } from "@/hooks/useQueries";
import { useMcpIntegrationMutation, useSkillIntegrationMutation } from "@/hooks/useMutations";

function IntegrationRow({
  name,
  path,
  integrated,
  applyLabel,
  busyLabel,
  removeLabel,
  onApply,
  onRemove,
  busy,
  disabled,
}: {
  name: string;
  path: string;
  integrated: boolean;
  applyLabel: string;
  busyLabel: string;
  removeLabel: string;
  onApply: () => void;
  onRemove: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{name}</strong>
            <Badge variant={integrated ? "success" : "secondary"}>{integrated ? "已集成" : "未集成"}</Badge>
          </div>
          <code className="text-muted-foreground block truncate font-mono text-xs">{path}</code>
        </div>
        <div className="shrink-0">
          {integrated ? (
            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onRemove}>
              {busy ? <Spinner size="xs" /> : null}
              {busy ? busyLabel : removeLabel}
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={disabled} onClick={onApply}>
              {busy ? <Spinner size="xs" /> : null}
              {busy ? busyLabel : applyLabel}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export default function AgentIntegrationSettings() {
  const [activeTab, setActiveTab] = useState("skill");
  const [busyId, setBusyId] = useState<string | null>(null);

  const {
    data: skillTargets,
    isLoading: skillLoading,
    error: skillError,
    refetch: refetchSkillTargets,
  } = useSkillIntegrationTargetsQuery();
  const {
    data: mcpTargets,
    isLoading: mcpLoading,
    error: mcpError,
    refetch: refetchMcpTargets,
  } = useMcpIntegrationTargetsQuery();

  const skillMutation = useSkillIntegrationMutation();
  const mcpMutation = useMcpIntegrationMutation();

  const handleSkillAction = async (agentId: string, action: "apply" | "remove") => {
    setBusyId(`skill:${agentId}`);
    try {
      await skillMutation.mutateAsync({ agentId, action });
      toast.success(action === "apply" ? "Skill 已集成" : "Skill 已移除");
    } catch (e) {
      toast.error("Skill 操作失败", String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleMcpAction = async (agentId: string, action: "apply" | "remove") => {
    setBusyId(`mcp:${agentId}`);
    try {
      await mcpMutation.mutateAsync({ agentId, action });
      toast.success(action === "apply" ? "MCP 已集成" : "MCP 已注销");
    } catch (e) {
      toast.error("MCP 操作失败", String(e));
    } finally {
      setBusyId(null);
    }
  };

  const renderSkillList = () => {
    if (skillLoading) {
      return <ProfileCardsSkeleton count={2} />;
    }
    if (skillError) {
      return (
        <QueryErrorState
          title="加载 Skill 集成目标失败"
          error={skillError}
          className="py-8"
          onRetry={() => void refetchSkillTargets()}
        />
      );
    }
    if (!skillTargets?.length) {
      return (
        <EmptyState
          className="py-8"
          illustration={<MissingArt className="w-[160px]" />}
          title={STATE_COPY.missing.title}
          description="本机没有找到 Skill 目录，装好对应工具后刷新本页。"
          quote={STATE_COPY.missing.quote}
          quoteBy={STATE_COPY.missing.quoteBy}
        />
      );
    }
    return skillTargets.map((t) => (
      <IntegrationRow
        key={t.id}
        name={t.name}
        path={t.skill_path}
        integrated={t.integrated}
        applyLabel="集成 Skill"
        busyLabel={t.integrated ? "正在移除 Skill" : "正在集成 Skill"}
        removeLabel="移除 Skill"
        busy={busyId === `skill:${t.id}`}
        disabled={busyId !== null}
        onApply={() => void handleSkillAction(t.id, "apply")}
        onRemove={() => void handleSkillAction(t.id, "remove")}
      />
    ));
  };

  const renderMcpList = () => {
    if (mcpLoading) {
      return <ProfileCardsSkeleton count={2} />;
    }
    if (mcpError) {
      return (
        <QueryErrorState
          title="加载 MCP 集成目标失败"
          error={mcpError}
          className="py-8"
          onRetry={() => void refetchMcpTargets()}
        />
      );
    }
    if (!mcpTargets?.length) {
      return (
        <EmptyState
          className="py-8"
          illustration={<MissingArt className="w-[160px]" />}
          title={STATE_COPY.missing.title}
          description="本机没有找到 MCP 配置文件，装好对应工具后刷新本页。"
          quote={STATE_COPY.missing.quote}
          quoteBy={STATE_COPY.missing.quoteBy}
        />
      );
    }
    return mcpTargets.map((t) => (
      <IntegrationRow
        key={t.id}
        name={t.name}
        path={t.config_path}
        integrated={t.integrated}
        applyLabel="集成"
        busyLabel={t.integrated ? "正在注销 MCP" : "正在集成 MCP"}
        removeLabel="注销"
        busy={busyId === `mcp:${t.id}`}
        disabled={busyId !== null}
        onApply={() => void handleMcpAction(t.id, "apply")}
        onRemove={() => void handleMcpAction(t.id, "remove")}
      />
    ));
  };

  return (
    <>
      <ToolPageHead headingLevel={2} title="外部客户端接入" />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="skill">Skill 一键集成</TabsTrigger>
          <TabsTrigger value="mcp">MCP 一键集成</TabsTrigger>
        </TabsList>

        <TabsContent value="skill" role="tabpanel" className="space-y-4">
          <div className="responsive-panels">{renderSkillList()}</div>
        </TabsContent>

        <TabsContent value="mcp" role="tabpanel" className="space-y-4">
          <div className="responsive-panels">{renderMcpList()}</div>
        </TabsContent>
      </Tabs>
    </>
  );
}
