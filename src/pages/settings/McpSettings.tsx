import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getDefaultMcpToolIdsFromLegacy, type GeneralSettingsPayload } from "./settingsUtils";

interface McpTool {
  id: string;
  name: string;
  description: string;
}

interface McpCategory {
  id: string;
  label: string;
  tools: McpTool[];
}

export default function McpSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [saveStatusColor, setSaveStatusColor] = useState("");
  const [categories, setCategories] = useState<McpCategory[]>([]);
  const [mcpEnabled, setMcpEnabled] = useState(false);
  const [mcpPort, setMcpPort] = useState(12806);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [currentMcpAuthToken, setCurrentMcpAuthToken] = useState<string | null>(null);
  const [enabledToolIds, setEnabledToolIds] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState("base");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let settings: GeneralSettingsPayload = {
        mcp_enabled: false,
        mcp_port: 12806,
        mcp_tool_ids: null,
        mcp_tools_ec2: true,
        mcp_tools_network: true,
        mcp_tools_proxy: true,
        mcp_auth_token: null,
      };
      let cats: McpCategory[] = [];

      try {
        const [cfg, rawCats] = await Promise.all([
          invoke<GeneralSettingsPayload>("get_general_settings"),
          invoke<McpCategory[]>("get_mcp_tool_categories"),
        ]);
        if (cfg && typeof cfg === "object") {
          settings = {
            mcp_enabled: !!cfg.mcp_enabled,
            mcp_port: typeof cfg.mcp_port === "number" ? cfg.mcp_port : 12806,
            mcp_tool_ids: Array.isArray(cfg.mcp_tool_ids) ? cfg.mcp_tool_ids : null,
            mcp_tools_ec2: cfg.mcp_tools_ec2 !== false,
            mcp_tools_network: cfg.mcp_tools_network !== false,
            mcp_tools_proxy: cfg.mcp_tools_proxy !== false,
            mcp_auth_token:
              typeof cfg.mcp_auth_token === "string" && cfg.mcp_auth_token ? cfg.mcp_auth_token : null,
          };
        }
        if (Array.isArray(rawCats)) cats = rawCats;
      } catch {
        /* keep defaults */
      }

      if (!cancelled) {
        const enabledSet = new Set(
          settings.mcp_tool_ids?.length
            ? settings.mcp_tool_ids
            : getDefaultMcpToolIdsFromLegacy(settings)
        );
        setMcpEnabled(!!settings.mcp_enabled);
        setMcpPort(typeof settings.mcp_port === "number" ? settings.mcp_port : 12806);
        setAuthEnabled(!!settings.mcp_auth_token);
        setCurrentMcpAuthToken(settings.mcp_auth_token ?? null);
        setEnabledToolIds(enabledSet);
        setCategories(cats);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const tabs = useMemo(
    () => [{ id: "base", label: "基础" }, ...categories.map((c) => ({ id: c.id, label: c.label }))],
    [categories]
  );

  const toggleTool = useCallback((toolId: string, checked: boolean) => {
    setEnabledToolIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(toolId);
      else next.delete(toolId);
      return next;
    });
  }, []);

  const setCategoryTools = useCallback((categoryId: string, action: "all" | "none") => {
    const cat = categories.find((c) => c.id === categoryId);
    if (!cat) return;
    setEnabledToolIds((prev) => {
      const next = new Set(prev);
      for (const t of cat.tools) {
        if (action === "all") next.add(t.id);
        else next.delete(t.id);
      }
      return next;
    });
  }, [categories]);

  const handleGenerateToken = async () => {
    try {
      const token = await invoke<string>("generate_mcp_auth_token");
      setCurrentMcpAuthToken(token);
      setSaveStatus("已生成新 Token，请复制保存；保存设置后生效。");
      setSaveStatusColor("var(--color-success)");
    } catch (e) {
      setSaveStatus(String(e));
      setSaveStatusColor("var(--color-danger)");
    }
  };

  const handleCopyToken = async () => {
    if (!currentMcpAuthToken) return;
    try {
      await navigator.clipboard.writeText(currentMcpAuthToken);
      setSaveStatus("已复制到剪贴板");
      setSaveStatusColor("var(--color-success)");
    } catch {
      setSaveStatus("复制失败");
      setSaveStatusColor("");
    }
  };

  const handleSave = async () => {
    let port = mcpPort;
    if (Number.isNaN(port) || port < 1 || port > 65535) port = 12806;

    setSaving(true);
    setSaveStatus("正在保存并应用…");
    setSaveStatusColor("var(--text-secondary)");

    try {
      const current = await invoke<GeneralSettingsPayload>("get_general_settings");
      const cfg = {
        ...current,
        mcp_enabled: mcpEnabled,
        mcp_port: port,
        mcp_tool_ids: Array.from(enabledToolIds),
        mcp_auth_token: authEnabled ? currentMcpAuthToken || current?.mcp_auth_token || null : null,
      };
      await invoke("save_mcp_settings_and_restart", { cfg });
      setSaveStatus("已保存，MCP 已应用");
      setSaveStatusColor("var(--color-success)");
    } catch (e) {
      setSaveStatus(String(e));
      setSaveStatusColor("var(--color-danger)");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <p className="loading">
        <span className="spinner" />
        加载中…
      </p>
    );
  }

  return (
    <>
      <header className="settings-console-head mcp-page-head">
        <span className="settings-console-kicker">mcp</span>
        <h1 className="settings-page-title">MCP 服务</h1>
        <p className="settings-console-lead mcp-page-hint">
          对外提供 Model Context Protocol，供 Cursor、Claude 等通过 JSON-RPC 调用本机能力。勾选要暴露的工具。
        </p>
        <p className="settings-console-note">
          服务默认仅监听 <code>127.0.0.1</code>；鉴权 Token 写入 <code>config.toml</code>
          ，一键集成时也会写入第三方客户端配置。共享机器或生产环境请务必启用 Token，并避免泄露配置文件。
        </p>
      </header>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="settings-inner-tabs">
        <TabsList className="net-tabs mcp-tabs h-auto flex-wrap justify-start bg-transparent p-0">
          {tabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id} className="net-tab mcp-tab data-[state=active]:active">
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="base" className="mcp-panel net-tab-panel" role="tabpanel">
          <div className="mcp-base-block">
            <div className="mcp-base-row flex items-center gap-3">
              <Switch id="mcp-enabled" checked={mcpEnabled} onCheckedChange={setMcpEnabled} />
              <Label htmlFor="mcp-enabled" className="settings-switch-label">
                启用 MCP 服务
              </Label>
            </div>
            <div className="mcp-base-row mcp-port-row">
              <div className="mcp-port-wrap">
                <span className="mcp-port-label" id="mcp-port-label">
                  端口
                </span>
                <span className="mcp-port-input-wrap">
                  <Input
                    type="number"
                    id="mcp-port"
                    min={1}
                    max={65535}
                    value={mcpPort}
                    className="mcp-port-input"
                    aria-labelledby="mcp-port-label"
                    onChange={(e) => setMcpPort(parseInt(e.target.value, 10) || 12806)}
                  />
                  <span className="mcp-port-suffix" aria-hidden="true">
                    1–65535
                  </span>
                </span>
              </div>
            </div>
            <div className="mcp-base-row mcp-auth-row flex items-center gap-3">
              <Switch id="mcp-auth-enabled" checked={authEnabled} onCheckedChange={setAuthEnabled} />
              <Label htmlFor="mcp-auth-enabled" className="settings-switch-label">
                MCP 鉴权（Token）
              </Label>
            </div>
            <div id="mcp-auth-block" className={`mcp-auth-block ${authEnabled ? "" : "hidden"}`}>
              <div className="mcp-auth-token-row">
                <span className="mcp-auth-label">Token</span>
                <code
                  id="mcp-auth-token-display"
                  className="mcp-auth-token-display cursor-pointer"
                  title={currentMcpAuthToken ? "点击复制" : ""}
                  onClick={handleCopyToken}
                >
                  {currentMcpAuthToken
                    ? `••••••••${currentMcpAuthToken.slice(-4)}`
                    : "未设置"}
                </code>
                <Button type="button" variant="outline" size="sm" onClick={handleGenerateToken}>
                  生成新 Token
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={handleCopyToken}>
                  复制
                </Button>
              </div>
              <p className="mcp-auth-hint">
                启用后，客户端需在请求头 <code>Authorization: Bearer &lt;token&gt;</code> 或{" "}
                <code>X-MCP-Auth</code> 中携带 Token；一键集成时会写入各客户端配置。
              </p>
            </div>
          </div>
          <p className="mcp-hint">保存后立即生效。鉴权开启时，请在一键集成中重新「集成」以写入 Token。</p>
        </TabsContent>

        {categories.map((cat) => (
          <TabsContent
            key={cat.id}
            value={cat.id}
            className="mcp-panel net-tab-panel"
            role="tabpanel"
          >
            <div className="mcp-tool-actions">
              <Button
                type="button"
                variant="link"
                className="mcp-tool-action h-auto p-0"
                onClick={() => setCategoryTools(cat.id, "all")}
              >
                全选
              </Button>
              <Button
                type="button"
                variant="link"
                className="mcp-tool-action h-auto p-0"
                onClick={() => setCategoryTools(cat.id, "none")}
              >
                取消
              </Button>
            </div>
            <ul className="mcp-tool-list" aria-label={`${cat.label} 工具`}>
              {cat.tools.map((t) => (
                <li key={t.id} className="mcp-tool-row">
                  <label className="mcp-tool-label flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mcp-tool-cb mt-1"
                      checked={enabledToolIds.has(t.id)}
                      onChange={(e) => toggleTool(t.id, e.target.checked)}
                    />
                    <span className="mcp-tool-id">{t.id}</span>
                    <span className="mcp-tool-name">{t.name}</span>
                    <span className="mcp-tool-desc">{t.description}</span>
                  </label>
                </li>
              ))}
            </ul>
          </TabsContent>
        ))}
      </Tabs>

      <div className="mcp-footer settings-console-foot">
        <Button type="button" disabled={saving} onClick={handleSave}>
          {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
          保存
        </Button>
        <span className="settings-save-status" style={{ color: saveStatusColor || undefined }}>
          {saveStatus}
        </span>
      </div>
    </>
  );
}
