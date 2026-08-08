import { NavLink, Outlet } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { cn } from "@/lib/utils";

export interface VisualHubTab {
  to: string;
  label: string;
  end?: boolean;
}

export interface VisualHubLayoutProps {
  title: string;
  description: string;
  tabs: readonly VisualHubTab[];
  /** Accessible name for the tab list. */
  navLabel: string;
}

/**
 * Shared shell for visual toolbox “lab” hubs: PageShell + ToolPageHead + tab nav + Outlet.
 * Child routes must NOT wrap themselves in another PageShell.
 */
export function VisualHubLayout({ title, description, tabs, navLabel }: VisualHubLayoutProps) {
  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead title={title} lead={description} className="mb-4" />
      <nav
        aria-label={navLabel}
        className="animate-fade-in-up mb-4 flex flex-wrap gap-1 border-b pb-3 motion-reduce:animate-none"
      >
        {tabs.map(({ to, label, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                isActive
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="flex min-h-0 flex-1 flex-col">
        <Outlet />
      </div>
    </PageShell>
  );
}

export default VisualHubLayout;
