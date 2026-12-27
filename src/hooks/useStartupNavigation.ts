import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { listenSafe } from "@/lib/tauri-events";
import { consumeStartupNavigation, consumeStartupOpenUrl, openUrl } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

export function useStartupNavigation() {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let disposed = false;
    const consume = async () => {
      try {
        const path = await consumeStartupNavigation();
        if (disposed) return;
        if (path) navigate(path);
        window.dispatchEvent(new Event("lml-open-pdf-pending"));
        const url = await consumeStartupOpenUrl();
        if (url) await openUrl(url);
      } catch {
        // ignore
      }
    };
    const stop = listenSafe(
      "single-instance",
      () => {
        void consume();
      },
      { onReady: consume },
    );

    return () => {
      disposed = true;
      stop();
    };
  }, [navigate]);
}
