import { ChevronDown, Settings2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { navigationMenuTriggerStyle } from "@/components/ui/navigation-menu";
import { cn } from "@/lib/utils";
import {
  AGENT_INTEGRATION_SECTION_ID,
  ACTIVITY_LOG_SECTION_ID,
  CLI_PARITY_SECTION_ID,
  CONFIG_BACKUP_SECTION_ID,
  CONFIG_FEATURES,
  FEATURE_TOGGLE_SECTION_ID,
  GENERAL_SECTION_ID,
  HEALTH_CHECK_SECTION_ID,
  MCP_SECTION_ID,
  type SettingsSectionId,
} from "@/pages/settings/settingsConstants";

export interface NavGroup {
  key: string;
  title: string;
  items: { id: SettingsSectionId; label: string }[];
}

export const SETTINGS_NAV_GROUPS: NavGroup[] = [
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
    title: "应用配置",
    items: [
      { id: "nlp-cache", label: "NLP 缓存" },
      { id: "mirrors", label: "软件源与下载" },
      { id: CONFIG_BACKUP_SECTION_ID, label: "配置备份" },
      ...CONFIG_FEATURES.map((f) => ({ id: f.id as SettingsSectionId, label: f.label })),
    ],
  },
  {
    key: "features",
    title: "功能管理",
    items: [{ id: FEATURE_TOGGLE_SECTION_ID, label: "功能开关" }],
  },
  {
    key: "system",
    title: "系统",
    items: [
      { id: "network-proxy", label: "网络代理" },
      { id: HEALTH_CHECK_SECTION_ID, label: "健康检查" },
      { id: ACTIVITY_LOG_SECTION_ID, label: "操作日志" },
      { id: CLI_PARITY_SECTION_ID, label: "CLI 对照" },
    ],
  },
];

export function settingsSectionLabel(id: SettingsSectionId): string {
  for (const group of SETTINGS_NAV_GROUPS) {
    const item = group.items.find((i) => i.id === id);
    if (item) return item.label;
  }
  return "设置";
}

interface SettingsNavProps {
  activeSection: SettingsSectionId;
  onSelect: (id: SettingsSectionId) => void;
  className?: string;
  headerClassName?: string;
}

export function SettingsNav({ activeSection, onSelect, className, headerClassName }: SettingsNavProps) {
  const reduceMotion = useReducedMotion();

  return (
    <div className={cn("flex h-full flex-col", className)}>
      <div className={cn("flex items-center gap-2 border-b px-4 py-3", headerClassName)}>
        <Settings2 className="text-foreground h-4 w-4" />
        <h2 className="text-sm font-semibold">设置</h2>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto p-2">
        {SETTINGS_NAV_GROUPS.map((group) => (
          <Collapsible key={group.key} defaultOpen>
            <CollapsibleTrigger className="text-muted-foreground hover:bg-muted hover:text-foreground flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-semibold tracking-wide uppercase transition-colors [&[data-state=open]>svg:first-child]:rotate-0">
              <ChevronDown className="h-3.5 w-3.5 transition-transform [[data-state=closed]_&]:-rotate-90" />
              {group.title}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="ml-1 space-y-0.5 border-l pt-0.5 pl-2">
                {group.items.map((item) => {
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={cn(
                        navigationMenuTriggerStyle(),
                        "relative h-auto w-full justify-start overflow-hidden rounded-md px-3 py-2 text-left text-sm font-normal",
                        active && "text-foreground font-medium",
                      )}
                      onClick={() => onSelect(item.id)}
                    >
                      {active && !reduceMotion && (
                        <motion.span
                          layoutId="settings-nav-active"
                          className="bg-muted absolute inset-0 rounded-md"
                          transition={{ type: "spring", stiffness: 380, damping: 32 }}
                        />
                      )}
                      {active && reduceMotion && <span className="bg-muted absolute inset-0 rounded-md" />}
                      <span className="relative">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ))}
      </nav>
    </div>
  );
}
