import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface IntegrationTarget {
  id: string;
  name: string;
  config_path: string;
  integrated: boolean;
}

interface SkillIntegrationTarget {
  id: string;
  name: string;
  skill_path: string;
  integrated: boolean;
}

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
    <div className="mcp-integration-row">
      <div className="mcp-integration-info">
        <strong>{name}</strong>
        <span className="mcp-integration-path">{path}</span>
        <span className={`mcp-integration-status ${integrated ? "is-integrated" : ""}`}>
          {integrated ? "已集成" : "未集成"}
        </span>
      </div>
      <div className="mcp-integration-actions">
        {integrated ? (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRemove}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : removeLabel}
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={busy} onClick={onApply}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : applyLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

export default function AgentIntegrationSettings() {
  const [activeTab, setActiveTab] = useState("skill");
  const [skillTargets, setSkillTargets] = useState<SkillIntegrationTarget[] | null>(null);
  const [mcpTargets, setMcpTargets] = useState<IntegrationTarget[] | null>(null);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [skillStatus, setSkillStatus] = useState("");
  const [skillStatusColor, setSkillStatusColor] = useState("");
  const [mcpStatus, setMcpStatus] = useState("");
  const [mcpStatusColor, setMcpStatusColor] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadSkillList = useCallback(async () => {
    try {
      const targets = await invoke<SkillIntegrationTarget[]>("get_skill_integration_targets");
      setSkillTargets(targets ?? []);
      setSkillError(null);
    } catch (e) {
      setSkillTargets([]);
      setSkillError(String(e));
    }
  }, []);

  const loadMcpList = useCallback(async () => {
    try {
      const targets = await invoke<IntegrationTarget[]>("get_integration_targets");
      setMcpTargets(targets ?? []);
      setMcpError(null);
    } catch (e) {
      setMcpTargets([]);
      setMcpError(String(e));
    }
  }, []);

  useEffect(() => {
    loadSkillList();
    loadMcpList();
  }, [loadSkillList, loadMcpList]);

  const handleSkillAction = async (agentId: string, action: "apply" | "remove") => {
    setBusyId(agentId);
    try {
      if (action === "apply") await invoke("skill_integration_apply", { agentId });
      else await invoke("skill_integration_remove", { agentId });
      await loadSkillList();
      setSkillStatus(action === "apply" ? "Skill 已集成" : "Skill 已移除");
      setSkillStatusColor("var(--color-success)");
    } catch (e) {
      setSkillStatus(String(e));
      setSkillStatusColor("var(--color-danger)");
    } finally {
      setBusyId(null);
    }
  };

  const handleMcpAction = async (agentId: string, action: "apply" | "remove") => {
    setBusyId(agentId);
    try {
      if (action === "apply") await invoke("integration_apply", { agentId });
      else await invoke("integration_remove", { agentId });
      await loadMcpList();
      setMcpStatus("");
    } catch (e) {
      setMcpStatus(String(e));
      setMcpStatusColor("var(--color-danger)");
    } finally {
      setBusyId(null);
    }
  };

  const renderSkillList = () => {
    if (skillTargets === null) {
      return <span className="loading">加载中…</span>;
    }
    if (skillError) {
      return <p className="error">{skillError}</p>;
    }
    if (skillTargets.length === 0) {
      return <p className="empty">当前平台暂无预设 Skill 集成目标。</p>;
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
        onApply={() => handleSkillAction(t.id, "apply")}
        onRemove={() => handleSkillAction(t.id, "remove")}
      />
    ));
  };

  const renderMcpList = () => {
    if (mcpTargets === null) {
      return <span className="loading">加载中…</span>;
    }
    if (mcpError) {
      return <p className="error">{mcpError}</p>;
    }
    if (mcpTargets.length === 0) {
      return <p className="empty">当前平台暂无预设智能体配置路径。</p>;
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
        onApply={() => handleMcpAction(t.id, "apply")}
        onRemove={() => handleMcpAction(t.id, "remove")}
      />
    ));
  };

  return (
    <>
      <header className="settings-console-head settings-page-head">
        <span className="settings-console-kicker">integration</span>
        <h1 className="settings-page-title">AI 集成</h1>
        <p className="settings-console-lead mcp-integration-hint">
          集中管理 AI 对 <code>lml-tool</code> 的集成能力。
        </p>
      </header>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="settings-inner-tabs">
        <TabsList className="net-tabs h-auto flex-wrap justify-start bg-transparent p-0">
          <TabsTrigger value="skill" className="net-tab data-[state=active]:active">
            Skill 一键集成
          </TabsTrigger>
          <TabsTrigger value="mcp" className="net-tab data-[state=active]:active">
            MCP 一键集成
          </TabsTrigger>
        </TabsList>

        <TabsContent value="skill" className="net-tab-panel" role="tabpanel">
          <p className="mcp-integration-hint">
            将 lml CLI Skill 写入 Cursor、Codex、Hermes、Claude Code 的默认技能路径，帮助 AI 优先通过{" "}
            <code>lml-tool</code> 命令执行任务。
          </p>
          <div className="mcp-integration-list">{renderSkillList()}</div>
          <p
            className="settings-save-status"
            style={{ color: skillStatusColor || undefined }}
            aria-live="polite"
          >
            {skillStatus}
          </p>
        </TabsContent>

        <TabsContent value="mcp" className="net-tab-panel" role="tabpanel">
          <p className="mcp-integration-hint">
            将本 MCP 服务写入 Cursor、Codex、Hermes、Claude Code、Claude Desktop 的配置文件，或从配置中注销。仅修改{" "}
            <code>lml-tool</code> 条目。Codex 集成后可在会话中运行 <code>/mcp</code> 验证；Hermes 集成后运行{" "}
            <code>/reload-mcp</code>。
          </p>
          <div className="mcp-integration-list">{renderMcpList()}</div>
          <p
            className="settings-save-status"
            style={{ color: mcpStatusColor || undefined }}
            aria-live="polite"
          >
            {mcpStatus}
          </p>
        </TabsContent>
      </Tabs>
    </>
  );
}
