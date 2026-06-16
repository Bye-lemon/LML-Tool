import { useCallback, useState } from "react";
import GeneralSettings from "./GeneralSettings";
import McpSettings from "./McpSettings";
import AgentIntegrationSettings from "./AgentIntegrationSettings";
import FeatureToggle from "./FeatureToggle";
import ConfigEditorPanel from "./ConfigEditorPanel";
import {
  AGENT_INTEGRATION_SECTION_ID,
  CONFIG_FEATURES,
  FEATURE_TOGGLE_SECTION_ID,
  GENERAL_SECTION_ID,
  MCP_SECTION_ID,
  type SettingsSectionId,
} from "./settingsConstants";

export interface SettingsPageProps {
  enabledToolIds: Set<string>;
  onChangeEnabledTools: (ids: Set<string>) => void;
}

interface NavGroup {
  key: string;
  title: string;
  items: { id: SettingsSectionId; label: string }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    key: "general",
    title: "通用",
    items: [{ id: GENERAL_SECTION_ID, label: "通用" }],
  },
  {
    key: "agent",
    title: "Agent 服务",
    items: [
      { id: MCP_SECTION_ID, label: "MCP 服务" },
      { id: AGENT_INTEGRATION_SECTION_ID, label: "AI 集成" },
    ],
  },
  {
    key: "config",
    title: "配置文件管理",
    items: CONFIG_FEATURES.map((f) => ({ id: f.id as SettingsSectionId, label: f.label })),
  },
  {
    key: "features",
    title: "功能管理",
    items: [{ id: FEATURE_TOGGLE_SECTION_ID, label: "功能开关" }],
  },
];

export default function SettingsPage({ enabledToolIds, onChangeEnabledTools }: SettingsPageProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(CONFIG_FEATURES[0].id as SettingsSectionId);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    general: true,
    agent: true,
    config: true,
    features: true,
  });

  const toggleGroup = useCallback((key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const renderContent = () => {
    if (activeSection === GENERAL_SECTION_ID) return <GeneralSettings />;
    if (activeSection === MCP_SECTION_ID) return <McpSettings />;
    if (activeSection === AGENT_INTEGRATION_SECTION_ID) return <AgentIntegrationSettings />;
    if (activeSection === FEATURE_TOGGLE_SECTION_ID) {
      return (
        <FeatureToggle enabledToolIds={enabledToolIds} onChangeEnabledTools={onChangeEnabledTools} />
      );
    }
    const feature = CONFIG_FEATURES.find((f) => f.id === activeSection);
    if (feature) return <ConfigEditorPanel feature={feature} />;
    return null;
  };

  return (
    <div className="settings-view">
      <aside className="settings-sidebar">
        <h2 className="settings-sidebar-title">设置</h2>
        <nav className="settings-nav">
          {NAV_GROUPS.map((group) => {
            const expanded = expandedGroups[group.key] !== false;
            return (
              <div key={group.key} className="settings-nav-group settings-nav-group-expandable">
                <button
                  type="button"
                  className="settings-nav-group-title"
                  aria-expanded={expanded}
                  onClick={() => toggleGroup(group.key)}
                >
                  <span className="settings-nav-group-icon">{expanded ? "▼" : "▶"}</span>
                  {group.title}
                </button>
                <div
                  className={`settings-nav-group-children ${expanded ? "" : "settings-nav-group-collapsed"}`}
                >
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`settings-nav-btn ${activeSection === item.id ? "active" : ""}`}
                      onClick={() => setActiveSection(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
      </aside>
      <section className="settings-content" id="settings-content">
        {renderContent()}
      </section>
    </div>
  );
}
