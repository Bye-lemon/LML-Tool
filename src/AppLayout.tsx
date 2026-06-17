import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import { Toaster } from "sonner";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { QueryDevtools } from "@/components/QueryDevtools";
import { ConfirmProvider, useModals } from "@/components/layout/ConfirmProvider";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { RouteFallbackSkeleton } from "@/components/layout/PageSkeletons";
import { SkipLink } from "@/components/layout/SkipLink";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useConfigChangeInvalidation } from "@/hooks/useConfigChangeListener";
import { useAppShell } from "@/hooks/useAppShell";

function AppLayoutInner() {
  useConfigChangeInvalidation();
  const modals = useModals();
  const shell = useAppShell(modals);

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <SkipLink />
      {shell.shortcutsHelp}
      <AppSidebar
        expanded={shell.sidebarExpanded}
        enabledToolIds={shell.enabledToolIds}
        settingsActive={shell.settingsActive}
        pageAgentActive={shell.pageAgentActive}
        queryDevtoolsOpen={shell.queryDevtoolsOpen}
        pageAgentBtnRef={shell.pageAgentBtnRef}
        onToggleExpand={shell.toggleSidebar}
        onTogglePageAgent={shell.togglePageAgent}
        onToggleQueryDevtools={shell.toggleQueryDevtools}
      />
      {import.meta.env.DEV && (
        <QueryDevtools open={shell.queryDevtoolsOpen} onOpenChange={shell.setQueryDevtoolsOpen} />
      )}
      <main id="main-content" className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
        <ErrorBoundary>
          <Suspense fallback={<RouteFallbackSkeleton />}>
            <Outlet
              context={{
                enabledToolIds: shell.enabledToolIds,
                onChangeEnabledTools: shell.handleEnabledToolsChange,
                onOpenTool: shell.switchTool,
              }}
            />
          </Suspense>
        </ErrorBoundary>
      </main>
      <Toaster richColors position="top-center" closeButton />
    </div>
  );
}

export default function AppLayout() {
  return (
    <TooltipProvider delayDuration={300}>
      <ConfirmProvider>
        <AppLayoutInner />
      </ConfirmProvider>
    </TooltipProvider>
  );
}

export interface AppOutletContext {
  enabledToolIds: Set<string>;
  onChangeEnabledTools: (ids: Set<string>) => void;
  onOpenTool: (id: string) => void;
}
