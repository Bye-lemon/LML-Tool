import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { NavLink, Outlet } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { labTabClass } from "@/lib/lab-navigation";

export interface VisualHubTab {
  to: string;
  label: string;
  end?: boolean;
}

export interface VisualHubLayoutProps {
  title: string;
  tabs: readonly VisualHubTab[];
  /** Accessible name for the tab list. */
  navLabel: string;
}

const VisualHubActionsSlotContext = createContext<RefObject<HTMLDivElement | null> | null>(null);

/**
 * Renders hub child page actions into the hub tab row (tabs left, actions right).
 * Falls back to an inline toolbar when used outside a hub layout.
 */
export function VisualHubToolbar({ children }: { children: ReactNode }) {
  const slotRef = useContext(VisualHubActionsSlotContext);
  const [mounted, setMounted] = useState(false);

  useLayoutEffect(() => {
    setMounted(true);
  }, []);

  // Outside a hub: keep an inline toolbar for reuse / tests.
  if (!slotRef) {
    return <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>;
  }

  // Avoid a one-frame duplicate toolbar before the slot ref is ready.
  if (!mounted || !slotRef.current) return null;

  return createPortal(children, slotRef.current);
}

/**
 * Shared shell for visual toolbox “lab” hubs: PageShell + ToolPageHead + tab nav + Outlet.
 * Child routes must NOT wrap themselves in another PageShell; put actions in VisualHubToolbar.
 */
export function VisualHubLayout({ title, tabs, navLabel }: VisualHubLayoutProps) {
  const actionsSlotRef = useRef<HTMLDivElement | null>(null);

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead title={title} className="mb-3" underline={false} />
      <div className="animate-fade-in-up mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b pb-3 motion-reduce:animate-none">
        <nav
          aria-label={navLabel}
          className="bg-muted inline-flex min-h-10 min-w-0 flex-wrap items-center rounded-md p-1"
        >
          {tabs.map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => labTabClass(isActive)}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div ref={actionsSlotRef} className="flex flex-wrap items-center justify-end gap-2" />
      </div>
      <VisualHubActionsSlotContext.Provider value={actionsSlotRef}>
        <div className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
      </VisualHubActionsSlotContext.Provider>
    </PageShell>
  );
}

export default VisualHubLayout;
