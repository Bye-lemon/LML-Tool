import { useState } from "react";
import { toast } from "@/lib/toast";
import { ProfileCardsSkeleton } from "@/components/layout/PageSkeletons";
import { EmptyState } from "@/components/layout/EmptyState";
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
  removeLabel,
  onApply,
  onRemove,
  busy,
}: {
  name: string;
  path: string;
  integrated: boolean;
  applyLabel: string;
  removeLabel: string;
  onApply: () => void;
  onRemove: () => void;
  busy: boolean;
}) {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{name}</strong>
            <Badge variant={integrated ? "success" : "secondary"}>{integrated ? "已集成" : "未集成"}</Badge>
          </div>
          <code className="block truncate font-mono text-xs text-muted-foreground">{path}</code>
        </div>
        <div className="shrink-0">
          {integrated ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRemove}>
              {busy ? <Spinner size="xs" /> : removeLabel}
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={busy} onClick={onApply}>
              {busy ? <Spinner size="xs" /> : applyLabel}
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
  } = useSkillIntegrationTargetsQuery();
  const {
    data: mcpTargets,
    isLoading: mcpLoading,
    error: mcpError,
  } = useMcpIntegrationTargetsQuery();

  const skillMutation = useSkillIntegrationMutation();
  const mcpMutation = useMcpIntegrationMutation();

  const handleSkillAction = async (agentId: string, action: "apply" | "remove") => {
    setBusyId(agentId);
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
    setBusyId(agentId);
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
      return <EmptyState variant="error" title="加载失败" description={String(skillError)} className="py-8" />;
    }
    if (!skillTargets?.length) {
      return (
        <EmptyState
          title="暂无 Skill 集成目标"
          description="当前平台暂无预设 Skill 集成目标。"
          className="py-8"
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
        removeLabel="移除 Skill"
        busy={busyId === t.id}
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
      return <EmptyState variant="error" title="加载失败" description={String(mcpError)} className="py-8" />;
    }
    if (!mcpTargets?.length) {
      return (
        <EmptyState
          title="暂无 MCP 集成目标"
          description="当前平台暂无预设智能体配置路径。"
          className="py-8"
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
        removeLabel="注销"
        busy={busyId === t.id}
        onApply={() => void handleMcpAction(t.id, "apply")}
        onRemove={() => void handleMcpAction(t.id, "remove")}
      />
    ));
  };

  return (
    <>
      <ToolPageHead
        kicker="Integration"
        title="AI 集成"
        lead="集中管理 AI 对 lml-tool 的 Skill 与 MCP 一键集成。"
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="skill">Skill 一键集成</TabsTrigger>
          <TabsTrigger value="mcp">MCP 一键集成</TabsTrigger>
        </TabsList>

        <TabsContent value="skill" role="tabpanel" className="space-y-4">
          <p className="text-sm text-muted-foreground">
            将 lml CLI Skill 写入 Cursor、Codex、Hermes、Claude Code 的默认技能路径，帮助 AI 优先通过{" "}
            <code>lml-tool</code> 命令执行任务。
          </p>
          <div className="space-y-3">{renderSkillList()}</div>
        </TabsContent>

        <TabsContent value="mcp" role="tabpanel" className="space-y-4">
          <p className="text-sm text-muted-foreground">
            将本 MCP 服务写入 Cursor、Codex、Hermes、Claude Code、Claude Desktop 的配置文件，或从配置中注销。
          </p>
          <div className="space-y-3">{renderMcpList()}</div>
        </TabsContent>
      </Tabs>
    </>
  );
}
