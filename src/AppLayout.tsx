import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import { Toaster } from "sonner";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { TitleBar } from "@/components/layout/TitleBar";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { FetchProgressBar } from "@/components/layout/FetchProgressBar";
import { PageTransition } from "@/components/layout/PageTransition";
import { QueryDevtools } from "@/components/QueryDevtools";
import { ConfirmProvider, useModals } from "@/components/layout/ConfirmProvider";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { RouteFallbackSkeleton } from "@/components/layout/PageSkeletons";
import { SkipLink } from "@/components/layout/SkipLink";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useConfigChangeInvalidation } from "@/hooks/useConfigChangeListener";
import { useAppShell } from "@/hooks/useAppShell";
import { useStartupNavigation } from "@/hooks/useStartupNavigation";
import { isTauriRuntime } from "@/lib/tools";

function AppLayoutInner() {
  useConfigChangeInvalidation();
  useStartupNavigation();
  const modals = useModals();
  const shell = useAppShell(modals);

  return (
    <div className="bg-background flex h-dvh flex-col overflow-hidden">
      <TitleBar />
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <SkipLink />
        <FetchProgressBar />
        {shell.shortcutsHelp}
        <CommandPalette
          open={shell.commandOpen}
          onOpenChange={shell.setCommandOpen}
          enabledToolIds={shell.enabledToolIds}
        />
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
              <PageTransition>
                <Outlet
                  context={{
                    enabledToolIds: shell.enabledToolIds,
                    onChangeEnabledTools: shell.handleEnabledToolsChange,
                    onOpenTool: shell.switchTool,
                  }}
                />
              </PageTransition>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <Toaster
        richColors
        position="top-center"
        offset={isTauriRuntime() ? 40 : 0}
        closeButton
        toastOptions={{
          classNames: {
            toast: "border shadow-lg",
            title: "font-medium",
            description: "text-muted-foreground",
          },
        }}
      />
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
