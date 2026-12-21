import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { NavLink, useLocation, useMatch } from "react-router-dom";
import { motion } from "motion/react";
import {
  Database,
  Boxes,
  Workflow,
  ChevronsLeft,
  ChevronsRight,
  Wrench,
  Cloud,
  Monitor,
  Code2,
  ChevronDown,
  Braces,
  Folder,
  Eye,
  MousePointer2,
} from "@/components/ui/fluent-icons";
import { TOOL_ICONS } from "@/lib/tool-icons";
import { cn } from "@/lib/utils";
import { ShellHomeIcon as Home, ShellSettingsIcon as Settings } from "@/components/ui/shell-icon";
import { DURATION, EASE } from "@/lib/motion-tokens";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getVisibleNavGroups, isNavPathActive, type NavGroupDef, type NavItemDef } from "@/lib/nav-groups";
import { ROUTES } from "@/lib/routes";
import { loadSidebarGroupsExpanded, saveSidebarGroupsExpanded } from "@/lib/tools";
import { useDevelopmentIssueCount } from "@/hooks/useDevelopmentWorkbench";

const GROUP_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  "smart-input": Workflow,
  assets: Boxes,
  cloud: Cloud,
  nlp: Braces,
  system: Monitor,
  dev: Code2,
  tools: Wrench,
  visual: Eye,
};

interface AppSidebarProps {
  expanded: boolean;
  compact?: boolean;
  enabledToolIds: Set<string>;
  settingsActive: boolean;
  pageAgentActive: boolean;
  queryDevtoolsOpen?: boolean;
  onToggleExpand: () => void;
  onTogglePageAgent: () => void;
  onToggleQueryDevtools?: () => void;
  pageAgentBtnRef?: RefObject<HTMLButtonElement | null>;
}

function navBtnClass(expanded: boolean, _active: boolean) {
  return cn("w-full justify-start gap-3", !expanded && "justify-center px-0");
}

function SidebarNavItem({
  to,
  label,
  expanded,
  active,
  icon: Icon,
  indent = false,
  badge = 0,
}: {
  to: string;
  label: string;
  expanded: boolean;
  active: boolean;
  icon: React.ComponentType<{ className?: string }>;
  indent?: boolean;
  badge?: number;
}) {
  const reduceMotion = useWindowsReducedMotion();
  const accessibleLabel = badge > 0 ? `${label}，${badge} 项需处理` : label;

  return (
    <Button
      asChild
      tooltip={!expanded ? label : undefined}
      variant="ghost"
      size={indent ? "sm" : "default"}
      className={cn(navBtnClass(expanded, active), indent && expanded && "h-8 pl-9", "relative overflow-hidden")}
    >
      <NavLink
        to={to}
        aria-label={accessibleLabel}
        aria-current={active ? "page" : undefined}
        className={cn("inline-flex items-center gap-3", !expanded && "justify-center")}
      >
        {active && reduceMotion && (
          <span className="windows-nav-indicator absolute inset-0 rounded-md bg-[var(--selected)]" />
        )}
        {active && !reduceMotion && (
          <motion.span
            layoutId="sidebar-nav-active"
            className="windows-nav-indicator absolute inset-0 rounded-md bg-[var(--selected)]"
            transition={{ duration: DURATION.ui, ease: EASE.expoOut }}
          />
        )}
        <Icon className={cn("relative shrink-0", indent ? "h-4 w-4" : "h-5 w-5")} />
        {expanded && <span className="relative truncate">{label}</span>}
        {badge > 0 &&
          (expanded ? (
            <span className="text-warning bg-warning/15 relative ml-auto rounded-full px-1.5 text-[11px] font-semibold tabular-nums">
              {badge}
            </span>
          ) : (
            <span className="bg-warning absolute top-1.5 right-1.5 size-1.5 rounded-full" aria-hidden="true" />
          ))}
      </NavLink>
    </Button>
  );
}

function SidebarNavLink({
  to,
  label,
  expanded,
  icon,
  active,
}: {
  to: string;
  label: string;
  expanded: boolean;
  icon: React.ComponentType<{ className?: string }>;
  active: boolean;
}) {
  return <SidebarNavItem to={to} label={label} expanded={expanded} active={active} icon={icon} />;
}

function SidebarNavChild({
  item,
  expanded,
  settingsActive,
  badge,
}: {
  item: NavItemDef;
  expanded: boolean;
  settingsActive: boolean;
  badge?: number;
}) {
  const location = useLocation();
  const Icon = TOOL_ICONS[item.id] ?? Folder;
  const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
  return (
    <SidebarNavItem
      to={item.path}
      label={item.label}
      expanded={expanded}
      active={active}
      icon={Icon}
      badge={badge}
      indent
    />
  );
}

function CollapsedGroupFlyout({
  group,
  settingsActive,
  badges,
}: {
  group: NavGroupDef;
  settingsActive: boolean;
  badges: Record<string, number>;
}) {
  const location = useLocation();
  const GroupIcon = GROUP_ICON_MAP[group.key] ?? Folder;
  const hasActiveChild = group.items.some((item) => isNavPathActive(location.pathname, item.path));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant={hasActiveChild ? "secondary" : "ghost"}
          className="w-full justify-center px-0"
          tooltip={group.title}
          aria-label={group.title}
        >
          <GroupIcon className="h-5 w-5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-52 p-1.5">
        <p className="text-muted-foreground px-2 py-1.5 text-xs font-semibold tracking-wide uppercase">{group.title}</p>
        <div className="flex flex-col gap-0.5">
          {group.items.map((item) => {
            const Icon = TOOL_ICONS[item.id] ?? Folder;
            const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
            return (
              <Button
                key={item.id}
                asChild
                variant={active ? "secondary" : "ghost"}
                size="sm"
                className="w-full justify-start gap-2"
              >
                <NavLink to={item.path} aria-current={active ? "page" : undefined}>
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {(badges[item.id] ?? 0) > 0 && (
                    <span className="text-warning bg-warning/15 ml-auto rounded-full px-1.5 text-[11px] font-semibold tabular-nums">
                      {badges[item.id]}
                    </span>
                  )}
                </NavLink>
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SidebarNavGroup({
  group,
  expanded,
  settingsActive,
  groupsExpanded,
  onGroupExpandedChange,
  badges,
}: {
  group: NavGroupDef;
  expanded: boolean;
  settingsActive: boolean;
  groupsExpanded: Record<string, boolean>;
  onGroupExpandedChange: (key: string, open: boolean) => void;
  badges: Record<string, number>;
}) {
  const location = useLocation();
  const GroupIcon = GROUP_ICON_MAP[group.key] ?? Folder;
  const hasActiveChild = group.items.some((item) => isNavPathActive(location.pathname, item.path));
  const isOpen = groupsExpanded[group.key] ?? true;

  useEffect(() => {
    if (hasActiveChild) onGroupExpandedChange(group.key, true);
  }, [location.pathname, hasActiveChild, group.key, onGroupExpandedChange]);

  if (!expanded) {
    if (group.items.length === 1 && !group.keepGroup) {
      const item = group.items[0];
      const Icon = TOOL_ICONS[item.id] ?? GroupIcon;
      const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
      return (
        <SidebarNavItem
          to={item.path}
          label={item.label}
          expanded={expanded}
          active={active}
          icon={Icon}
          badge={badges[item.id]}
        />
      );
    }
    return <CollapsedGroupFlyout group={group} settingsActive={settingsActive} badges={badges} />;
  }

  if (group.items.length === 1 && !group.keepGroup) {
    const item = group.items[0];
    const Icon = TOOL_ICONS[item.id] ?? GroupIcon;
    const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
    return (
      <SidebarNavItem
        to={item.path}
        label={item.label}
        expanded={expanded}
        active={active}
        icon={Icon}
        badge={badges[item.id]}
      />
    );
  }

  return (
    <Collapsible open={isOpen} onOpenChange={(open) => onGroupExpandedChange(group.key, open)}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className={cn(
            "text-muted-foreground hover:text-foreground h-9 w-full justify-start gap-2 px-3 font-medium",
            hasActiveChild && "text-foreground",
          )}
          aria-expanded={isOpen}
        >
          <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", !isOpen && "-rotate-90")} />
          <GroupIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">{group.title}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5 pt-0.5">
        {group.items.map((item) => (
          <SidebarNavChild
            key={item.id}
            item={item}
            expanded={expanded}
            settingsActive={settingsActive}
            badge={badges[item.id]}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function AppSidebar({
  expanded,
  compact = false,
  enabledToolIds,
  settingsActive,
  pageAgentActive,
  queryDevtoolsOpen = false,
  onToggleExpand,
  onTogglePageAgent,
  onToggleQueryDevtools,
  pageAgentBtnRef,
}: AppSidebarProps) {
  const settingsMatch = useMatch({ path: "/settings/:section", end: false });
  const homeMatch = useMatch({ path: ROUTES.home, end: true });
  const navGroups = useMemo(() => getVisibleNavGroups(enabledToolIds), [enabledToolIds]);
  const issueCount = useDevelopmentIssueCount(enabledToolIds.has("toolchains"));
  const badges = useMemo<Record<string, number>>(() => {
    const next: Record<string, number> = {};
    if (issueCount > 0) next["toolchains-env"] = issueCount;
    return next;
  }, [issueCount]);
  const [groupsExpanded, setGroupsExpanded] = useState(loadSidebarGroupsExpanded);

  useEffect(() => {
    saveSidebarGroupsExpanded(groupsExpanded);
  }, [groupsExpanded]);

  const onGroupExpandedChange = useCallback((key: string, open: boolean) => {
    setGroupsExpanded((prev) => ({ ...prev, [key]: open }));
  }, []);

  return (
    <aside
      data-focus-region="导航"
      tabIndex={-1}
      className={cn(
        "app-sidebar bg-card duration-ui ease-fluent flex h-full shrink-0 flex-col border-r transition-[width]",
        expanded ? "w-[220px]" : "w-[76px]",
      )}
      style={{ width: expanded ? "var(--shell-sidebar-expanded-w)" : "var(--shell-sidebar-w)" }}
      aria-label="主导航"
    >
      <div className="p-3">
        <h2 className={cn("text-muted-foreground text-sm font-semibold", !expanded && "sr-only")}>工具</h2>
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 [&>*]:shrink-0">
        <SidebarNavLink to={ROUTES.home} label="工作台" expanded={expanded} icon={Home} active={!!homeMatch} />
        {navGroups.map((group) => (
          <SidebarNavGroup
            key={group.key}
            group={group}
            expanded={expanded}
            settingsActive={settingsActive}
            groupsExpanded={groupsExpanded}
            onGroupExpandedChange={onGroupExpandedChange}
            badges={badges}
          />
        ))}
      </nav>
      <div className="flex flex-col gap-1 border-t p-2">
        {import.meta.env.DEV && onToggleQueryDevtools && (
          <Button
            variant={queryDevtoolsOpen ? "secondary" : "ghost"}
            className={cn("justify-start gap-3", !expanded && "justify-center px-0")}
            tooltip="Query 调试"
            aria-pressed={queryDevtoolsOpen}
            onClick={onToggleQueryDevtools}
          >
            <Database className="h-5 w-5 shrink-0" />
            {expanded && <span>Query</span>}
          </Button>
        )}
        <Button
          ref={pageAgentBtnRef}
          variant={pageAgentActive ? "secondary" : "ghost"}
          className={cn("justify-start gap-3", !expanded && "justify-center px-0")}
          tooltip={pageAgentActive ? "隐藏页面自动化" : "页面自动化"}
          aria-label={pageAgentActive ? "隐藏页面自动化面板" : "显示页面自动化面板"}
          aria-pressed={pageAgentActive}
          onClick={onTogglePageAgent}
        >
          <MousePointer2 className="h-5 w-5 shrink-0" />
          {expanded && <span>页面自动化</span>}
        </Button>
        <SidebarNavLink
          to={ROUTES.settingsSection("general")}
          label="设置"
          expanded={expanded}
          icon={Settings}
          active={settingsActive || !!settingsMatch}
        />
        <Button
          variant="ghost"
          className={cn("justify-start gap-3", !expanded && "justify-center px-0")}
          onClick={onToggleExpand}
          disabled={compact}
          aria-pressed={expanded}
          tooltip={compact ? "窄窗口使用紧凑导航" : expanded ? "收起导航" : "展开导航"}
        >
          {expanded ? <ChevronsLeft className="h-5 w-5" /> : <ChevronsRight className="h-5 w-5" />}
          {expanded && <span>{expanded ? "收起导航" : "展开导航"}</span>}
        </Button>
      </div>
    </aside>
  );
}
