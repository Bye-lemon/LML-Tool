import { UnsavedChangesProvider } from "@/components/settings/UnsavedChangesProvider";
import { lazy, Suspense, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { OverlayHost } from "@ui-sdk/react/overlays";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { TitleBar } from "@/components/layout/TitleBar";
import { WorkbenchKeyboard } from "@/components/layout/WorkbenchKeyboard";
import { WorkspaceRecovery } from "@/components/layout/WorkspaceRecovery";
import { MicaBackdrop } from "@/components/layout/MicaBackdrop";
import { SwarmRebuild } from "@/components/easter-egg/swarm-rebuild";
import { FetchProgressBar } from "@/components/layout/FetchProgressBar";
import { PageTransition } from "@/components/layout/PageTransition";
import { QueryDevtools } from "@/components/QueryDevtools";
import { ConfirmProvider, useModals } from "@/components/layout/ConfirmProvider";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { RouteFallbackSkeleton } from "@/components/layout/PageSkeletons";
import { SkipLink } from "@/components/layout/SkipLink";
import { TooltipProvider } from "@/components/ui/tooltip";
import { renderFluentToast } from "@/components/ui/toast";
import { useNativeSystemChanges } from "@/hooks/useNativeSystemChanges";
import { useConfigChangeInvalidation } from "@/hooks/useConfigChangeListener";
import { useDevelopmentOperationMonitor } from "@/hooks/useDevelopmentWorkbench";
import { useAppShell } from "@/hooks/useAppShell";
import { useStartupNavigation } from "@/hooks/useStartupNavigation";
import { useDesktopDestinations } from "@/hooks/useDesktopDestinations";
import { RouteAccessibility } from "@/components/layout/RouteAccessibility";
import { isTauriRuntime } from "@/lib/tools";
import { visualToolAtPath } from "@/lib/visual/workbenches";

const VisualResourceDialog = lazy(() =>
  import("@/components/visual/VisualResourceDialog").then((m) => ({ default: m.VisualResourceDialog })),
);

const CommandPalette = lazy(() =>
  import("@/components/layout/CommandPalette").then((m) => ({ default: m.CommandPalette })),
);

function StartupShellReady() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname !== "/") document.dispatchEvent(new Event("lml-startup-shell-ready"));
  }, [pathname]);
  return null;
}

function AppLayoutInner() {
  useDevelopmentOperationMonitor();
  useConfigChangeInvalidation();
  const nativeChangesError = useNativeSystemChanges();
  useStartupNavigation();
  useDesktopDestinations();
  const modals = useModals();
  const shell = useAppShell(modals);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const resourceSharingAvailable = pathname === "/nlp" || pathname.startsWith("/nlp/") || !!visualToolAtPath(pathname);
  const [commandPaletteMounted, setCommandPaletteMounted] = useState(false);

  if (shell.commandOpen && !commandPaletteMounted) setCommandPaletteMounted(true);

  useEffect(() => {
    document.dispatchEvent(new CustomEvent("lml-startup-stage", { detail: "导航已就绪，加载工具界面" }));
  }, []);

  return (
    <div className="app-shell bg-background flex h-dvh flex-col overflow-hidden">
      <MicaBackdrop />
      <SwarmRebuild />
      <TitleBar />
      <WorkbenchKeyboard />
      {nativeChangesError && (
        <p role="status" className="text-muted-foreground px-4 py-1 text-xs">
          系统变更通知不可用，切回窗口时将刷新系统状态。
        </p>
      )}
      <RouteAccessibility />
      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <SkipLink />
        <FetchProgressBar />
        {shell.shortcutsHelp}
        {resourceSharingAvailable && (
          <Suspense fallback={null}>
            <VisualResourceDialog enabledToolIds={shell.enabledToolIds} />
          </Suspense>
        )}
        {commandPaletteMounted ? (
          <Suspense fallback={null}>
            <CommandPalette
              open={shell.commandOpen}
              onOpenChange={shell.setCommandOpen}
              enabledToolIds={shell.enabledToolIds}
            />
          </Suspense>
        ) : null}
        <AppSidebar
          expanded={shell.sidebarExpanded && !shell.compactWindow}
          compact={shell.compactWindow}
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
        <main
          id="main-content"
          data-focus-region="页面"
          aria-label="页面内容"
          tabIndex={-1}
          className="app-content min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <WorkspaceRecovery />
          <StartupShellReady />
          <ErrorBoundary
            resetKey={pathname}
            onError={() => document.dispatchEvent(new Event("lml-startup-error"))}
            onGoHome={() => navigate("/home")}
          >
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
      <OverlayHost
        toast={{
          side: "top",
          align: "center",
          "aria-label": "通知",
          className: "w-[22rem] max-w-[calc(100vw-2rem)] px-4",
          style: { top: isTauriRuntime() ? 40 : 16 },
          children: renderFluentToast,
        }}
      />
    </div>
  );
}

export default function AppLayout() {
  return (
    <TooltipProvider delayDuration={300}>
      <ConfirmProvider>
        <UnsavedChangesProvider>
          <AppLayoutInner />
        </UnsavedChangesProvider>
      </ConfirmProvider>
    </TooltipProvider>
  );
}

export interface AppOutletContext {
  enabledToolIds: Set<string>;
  onChangeEnabledTools: (ids: Set<string>) => void;
  onOpenTool: (id: string) => void;
}
