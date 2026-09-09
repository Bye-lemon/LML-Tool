import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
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
    const unlisten = listen("single-instance", () => {
      void consume();
    });
    void unlisten
      .then(() => {
        if (!disposed) return consume();
      })
      .catch(() => {});

    return () => {
      disposed = true;
      void unlisten.then((fn) => fn());
    };
  }, [navigate]);
}
