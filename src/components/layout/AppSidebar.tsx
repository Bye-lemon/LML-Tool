import type { RefObject } from "react";
import { NavLink, useMatch } from "react-router-dom";
import {
  Home,
  Server,
  Globe,
  Terminal,
  Link2,
  FileText,
  FileCode2,
  Settings,
  Mic,
  Database,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { TOOLS, type ToolDef } from "@/lib/tools";
import { pathFromToolId, ROUTES } from "@/lib/routes";

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  home: Home,
  ec2: Server,
  net: Globe,
  env: Terminal,
  nav: Link2,
  "pdf-viewer": FileText,
  "file-base64": FileCode2,
};

interface AppSidebarProps {
  expanded: boolean;
  enabledToolIds: Set<string>;
  settingsActive: boolean;
  pageAgentActive: boolean;
  queryDevtoolsOpen?: boolean;
  onToggleExpand: () => void;
  onTogglePageAgent: () => void;
  onToggleQueryDevtools?: () => void;
  pageAgentBtnRef?: RefObject<HTMLButtonElement | null>;
}

function navBtnClass(expanded: boolean, active: boolean) {
  return cn("w-full justify-start gap-3", !expanded && "justify-center px-0", active && "bg-secondary");
}

function SidebarNavItem({
  to,
  label,
  expanded,
  active,
  icon: Icon,
}: {
  to: string;
  label: string;
  expanded: boolean;
  active: boolean;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <Button asChild variant={active ? "secondary" : "ghost"} className={navBtnClass(expanded, active)}>
      <NavLink
        to={to}
        title={label}
        aria-label={label}
        className={cn("inline-flex items-center gap-3", !expanded && "justify-center")}
      >
        <Icon className="h-5 w-5 shrink-0" />
        {expanded && <span className="truncate">{label}</span>}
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

function ToolNavItem({
  to,
  label,
  expanded,
  settingsActive,
  icon,
}: {
  to: string;
  label: string;
  expanded: boolean;
  settingsActive: boolean;
  icon: React.ComponentType<{ className?: string }>;
}) {
  const match = useMatch({ path: to, end: true });
  return <SidebarNavItem to={to} label={label} expanded={expanded} active={!!match && !settingsActive} icon={icon} />;
}

export function AppSidebar({
  expanded,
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
  const navTools = TOOLS.filter((t) => t.id !== "home" && enabledToolIds.has(t.id));
  const homeMatch = useMatch({ path: ROUTES.home, end: true });

  return (
    <aside
      className={cn(
        "bg-card flex h-full shrink-0 flex-col border-r transition-[width] duration-200",
        expanded ? "w-[220px]" : "w-[76px]",
      )}
      style={{ width: expanded ? "var(--shell-sidebar-expanded-w)" : "var(--shell-sidebar-w)" }}
      aria-label="主导航"
    >
      <div className="p-3">
        <h2 className={cn("text-muted-foreground text-sm font-semibold", !expanded && "sr-only")}>工具</h2>
      </div>
      <nav className="flex flex-1 flex-col gap-1 px-2">
        <SidebarNavLink to={ROUTES.home} label="Home" expanded={expanded} icon={Home} active={!!homeMatch} />
        {navTools.map((t: ToolDef) => {
          const Icon = ICON_MAP[t.id] ?? Home;
          const to = pathFromToolId(t.id);
          return (
            <ToolNavItem
              key={t.id}
              to={to}
              label={t.label}
              expanded={expanded}
              settingsActive={settingsActive}
              icon={Icon}
            />
          );
        })}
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
          aria-pressed={expanded}
          title={expanded ? "收起导航" : "展开导航"}
        >
          {expanded ? <ChevronsLeft className="h-5 w-5" /> : <ChevronsRight className="h-5 w-5" />}
          {expanded && <span>{expanded ? "收起导航" : "展开导航"}</span>}
        </Button>
      </div>
    </aside>
  );
}
