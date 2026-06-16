import type { RefObject } from "react";
import {
  Home,
  Server,
  Globe,
  Terminal,
  Link2,
  FileText,
  Settings,
  Mic,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { TOOLS, type ToolDef } from "@/lib/tools";

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  home: Home,
  ec2: Server,
  net: Globe,
  env: Terminal,
  nav: Link2,
  "pdf-viewer": FileText,
};

interface AppSidebarProps {
  activeTool: string;
  expanded: boolean;
  enabledToolIds: Set<string>;
  settingsActive: boolean;
  pageAgentActive: boolean;
  onToggleExpand: () => void;
  onSelectTool: (id: string) => void;
  onOpenSettings: () => void;
  onTogglePageAgent: () => void;
  pageAgentBtnRef?: RefObject<HTMLButtonElement | null>;
}

export function AppSidebar({
  activeTool,
  expanded,
  enabledToolIds,
  settingsActive,
  pageAgentActive,
  onToggleExpand,
  onSelectTool,
  onOpenSettings,
  onTogglePageAgent,
  pageAgentBtnRef,
}: AppSidebarProps) {
  const navTools = TOOLS.filter((t) => t.id !== "home" && enabledToolIds.has(t.id));

  return (
    <aside
      className={cn(
        "flex h-dvh flex-col border-r bg-card transition-[width] duration-200",
        expanded ? "w-[220px]" : "w-[76px]"
      )}
      style={{ width: expanded ? "var(--shell-sidebar-expanded-w)" : "var(--shell-sidebar-w)" }}
    >
      <div className="p-3">
        <h2 className={cn("text-sm font-semibold text-muted-foreground", !expanded && "sr-only")}>工具</h2>
      </div>
      <nav className="flex flex-1 flex-col gap-1 px-2">
        {navTools.map((t: ToolDef) => {
          const Icon = ICON_MAP[t.id] ?? Home;
          const active = !settingsActive && activeTool === t.id;
          return (
            <Button
              key={t.id}
              variant={active ? "secondary" : "ghost"}
              className={cn("justify-start gap-3", !expanded && "justify-center px-0")}
              title={t.label}
              aria-label={t.label}
              onClick={() => onSelectTool(t.id)}
            >
              <Icon className="h-5 w-5 shrink-0" />
              {expanded && <span className="truncate">{t.label}</span>}
            </Button>
          );
        })}
      </nav>
      <div className="flex flex-col gap-1 border-t p-2">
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
        <Button
          variant={settingsActive ? "secondary" : "ghost"}
          className={cn("justify-start gap-3", !expanded && "justify-center px-0")}
          title="设置"
          onClick={onOpenSettings}
        >
          <Settings className="h-5 w-5 shrink-0" />
          {expanded && <span>设置</span>}
        </Button>
        <Button variant="ghost" className={cn("justify-start gap-3", !expanded && "justify-center px-0")} onClick={onToggleExpand} aria-pressed={expanded}>
          {expanded ? <ChevronsLeft className="h-5 w-5" /> : <ChevronsRight className="h-5 w-5" />}
          {expanded && <span>{expanded ? "收起导航" : "展开导航"}</span>}
        </Button>
      </div>
    </aside>
  );
}
