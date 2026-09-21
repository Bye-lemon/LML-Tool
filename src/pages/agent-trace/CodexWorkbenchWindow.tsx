import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { Toaster } from "sonner";
import { useTheme } from "next-themes";
import { MicaBackdrop } from "@/components/layout/MicaBackdrop";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { TRACE_WORKBENCH_EVENT, workbenchContext } from "@/lib/agent-trace/workbench";
import { isTauriRuntime } from "@/lib/tools";
import { invokeCommand } from "@/lib/command-error";
import CodexTracePage from "./CodexTracePage";

/** A dedicated shell: no global navigation, startup redirects or toolbox shortcuts. */
export default function CodexWorkbenchWindow() {
  const [, setParams] = useSearchParams();
  const updateParams = useRef(setParams);
  useEffect(() => {
    updateParams.current = setParams;
  }, [setParams]);
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    document.title = "Codex 工作台";
    document.dispatchEvent(new Event("lml-startup-ready"));
    if (!isTauriRuntime()) return;
    let disposed = false;
    let receivedContext = false;
    const listening = listen<string>(TRACE_WORKBENCH_EVENT, ({ payload }) => {
      receivedContext = true;
      if (!disposed) updateParams.current(workbenchContext(new URLSearchParams(payload)), { replace: true });
    });
    // Catch context changes received while the new WebView was still loading.
    void listening
      .then(async () => {
        const query = await invokeCommand<string | null>("codex_workbench_context");
        if (!disposed && !receivedContext && query != null)
          updateParams.current(workbenchContext(new URLSearchParams(query)), { replace: true });
      })
      .catch(() => {});
    return () => {
      disposed = true;
      void listening.then((off) => off()).catch(() => {});
    };
  }, []);
  return (
    <TooltipProvider delayDuration={300}>
      <div className="app-shell bg-background flex h-dvh flex-col overflow-hidden">
        <MicaBackdrop />
        <main id="main-content" className="app-content min-h-0 flex-1 overflow-auto" aria-label="Codex 独立工作台">
          <ErrorBoundary>
            <CodexTracePage standalone />
          </ErrorBoundary>
        </main>
        <Toaster theme={resolvedTheme === "dark" ? "dark" : "light"} richColors closeButton />
      </div>
    </TooltipProvider>
  );
}
