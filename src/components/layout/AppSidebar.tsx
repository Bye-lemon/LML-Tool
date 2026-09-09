import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";
import { NavLink, useLocation, useMatch } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import {
  Server,
  Globe,
  Terminal,
  Link2,
  FileText,
  FileCode2,
  Mic,
  Database,
  ChevronsLeft,
  ChevronsRight,
  Wrench,
  Layers,
  Cloud,
  Monitor,
  Code2,
  ChevronDown,
  Braces,
  FlaskConical,
  GitBranch,
  Folder,
  Wifi,
  Scan,
  Eye,
  ChartColumn,
  Images,
  Shapes,
  Palette,
  BoxSelect,
  Diff,
  Aperture,
  Blend,
  Move,
  ChartScatter,
  Camera,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { WindowsHomeIcon as Home, WindowsSettingsIcon as Settings } from "@/components/ui/windows-glyph";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getVisibleNavGroups, isNavPathActive, type NavGroupDef, type NavItemDef } from "@/lib/nav-groups";
import { ROUTES } from "@/lib/routes";
import { loadSidebarGroupsExpanded, saveSidebarGroupsExpanded } from "@/lib/tools";

const ITEM_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  ec2: Server,
  "net-proxy": Globe,
  "net-interface": Wifi,
  env: Terminal,
  "toolchains-node": Braces,
  "toolchains-python": FlaskConical,
  "toolchains-bun": Braces,
  "toolchains-git": GitBranch,
  mirrors: Layers,
  nav: Link2,
  "pdf-viewer": FileText,
  nlp: FileCode2,
  "nlp-unicode": Braces,
  "nlp-diff": Diff,
  "nlp-regex": Braces,
  "file-base64": FileCode2,
  "code-stats": ChartColumn,
  "look-scanned": Scan,
  "color-lab": Palette,
  "analytics-lab": ChartColumn,
  "segment-lab": Shapes,
  "geom-lab": Move,
  morphology: Aperture,
  "filter-lab": Blend,
  "detect-lab": ChartScatter,
  "template-match": BoxSelect,
  "image-diff": Diff,
  "webcam-capture": Camera,
  "cv-bench": Images,
};

const GROUP_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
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
}: {
  to: string;
  label: string;
  expanded: boolean;
  active: boolean;
  icon: React.ComponentType<{ className?: string }>;
  indent?: boolean;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <Button
      asChild
      variant={active && reduceMotion ? "secondary" : "ghost"}
      size={indent ? "sm" : "default"}
      className={cn(navBtnClass(expanded, active), indent && expanded && "h-8 pl-9", "relative overflow-hidden")}
    >
      <NavLink
        to={to}
        title={label}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        className={cn("inline-flex items-center gap-3", !expanded && "justify-center")}
      >
        {active && !reduceMotion && (
          <motion.span
            layoutId="sidebar-nav-active"
            className="windows-nav-indicator absolute inset-0 rounded-md bg-[var(--selected)]"
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
          />
        )}
        <Icon className={cn("relative shrink-0", indent ? "h-4 w-4" : "h-5 w-5")} />
        {expanded && <span className="relative truncate">{label}</span>}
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
}: {
  item: NavItemDef;
  expanded: boolean;
  settingsActive: boolean;
}) {
  const location = useLocation();
  const Icon = ITEM_ICON_MAP[item.id] ?? Folder;
  const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
  return <SidebarNavItem to={item.path} label={item.label} expanded={expanded} active={active} icon={Icon} indent />;
}

function CollapsedGroupFlyout({ group, settingsActive }: { group: NavGroupDef; settingsActive: boolean }) {
  const location = useLocation();
  const GroupIcon = GROUP_ICON_MAP[group.key] ?? Folder;
  const hasActiveChild = group.items.some((item) => isNavPathActive(location.pathname, item.path));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant={hasActiveChild ? "secondary" : "ghost"}
          className="w-full justify-center px-0"
          title={group.title}
          aria-label={group.title}
        >
          <GroupIcon className="h-5 w-5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-52 p-1.5">
        <p className="text-muted-foreground px-2 py-1.5 text-xs font-semibold tracking-wide uppercase">{group.title}</p>
        <div className="flex flex-col gap-0.5">
          {group.items.map((item) => {
            const Icon = ITEM_ICON_MAP[item.id] ?? Folder;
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
}: {
  group: NavGroupDef;
  expanded: boolean;
  settingsActive: boolean;
  groupsExpanded: Record<string, boolean>;
  onGroupExpandedChange: (key: string, open: boolean) => void;
}) {
  const location = useLocation();
  const GroupIcon = GROUP_ICON_MAP[group.key] ?? Folder;
  const hasActiveChild = group.items.some((item) => isNavPathActive(location.pathname, item.path));
  const isOpen = groupsExpanded[group.key] ?? true;

  if (!expanded) {
    if (group.items.length === 1 && !group.keepGroup) {
      const item = group.items[0];
      const Icon = ITEM_ICON_MAP[item.id] ?? GroupIcon;
      const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
      return <SidebarNavItem to={item.path} label={item.label} expanded={expanded} active={active} icon={Icon} />;
    }
    return <CollapsedGroupFlyout group={group} settingsActive={settingsActive} />;
  }

  if (group.items.length === 1 && !group.keepGroup) {
    const item = group.items[0];
    const Icon = ITEM_ICON_MAP[item.id] ?? GroupIcon;
    const active = isNavPathActive(location.pathname, item.path) && !settingsActive;
    return <SidebarNavItem to={item.path} label={item.label} expanded={expanded} active={active} icon={Icon} />;
  }

  return (
    <Collapsible open={isOpen || hasActiveChild} onOpenChange={(open) => onGroupExpandedChange(group.key, open)}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className={cn(
            "text-muted-foreground hover:text-foreground h-9 w-full justify-start gap-2 px-3 font-medium",
            hasActiveChild && "text-foreground",
          )}
          aria-expanded={isOpen || hasActiveChild}
        >
          <ChevronDown
            className={cn("h-4 w-4 shrink-0 transition-transform", !(isOpen || hasActiveChild) && "-rotate-90")}
          />
          <GroupIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">{group.title}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5 pt-0.5">
        {group.items.map((item) => (
          <SidebarNavChild key={item.id} item={item} expanded={expanded} settingsActive={settingsActive} />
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
        "app-sidebar bg-card flex h-full shrink-0 flex-col border-r transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]",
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
          />
        ))}
      </nav>
      <div className="flex flex-col gap-1 border-t p-2">
        {import.meta.env.DEV && onToggleQueryDevtools && (
          <Button
            variant={queryDevtoolsOpen ? "secondary" : "ghost"}
            className={cn("justify-start gap-3", !expanded && "justify-center px-0")}
            title="Query 调试"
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
          title="页面自动化"
          aria-pressed={pageAgentActive}
          onClick={onTogglePageAgent}
        >
          <Mic className="h-5 w-5 shrink-0" />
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
          title={compact ? "窄窗口使用紧凑导航" : expanded ? "收起导航" : "展开导航"}
        >
          {expanded ? <ChevronsLeft className="h-5 w-5" /> : <ChevronsRight className="h-5 w-5" />}
          {expanded && <span>{expanded ? "收起导航" : "展开导航"}</span>}
        </Button>
      </div>
    </aside>
  );
}
