import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { consumeStartupNavigation, consumeStartupOpenUrl, openUrl } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";

function parseDeepLinkArg(args: string[]): string | null {
  for (const arg of args) {
    if (arg.startsWith("--deep-link=")) {
      const p = arg.slice("--deep-link=".length).trim().replace(/^\/+/, "");
      return p ? `/${p}` : null;
    }
    if (arg === "--show") return "/home";
  }
  return null;
}

export function useStartupNavigation() {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isTauriRuntime()) return;

    void (async () => {
      try {
        const path = await consumeStartupNavigation();
        if (path) navigate(path, { replace: true });
        const url = await consumeStartupOpenUrl();
        if (url) await openUrl(url);
      } catch {
        // ignore
      }
    })();

    const unlisten = listen<string[]>("single-instance", (event) => {
      const path = parseDeepLinkArg(event.payload ?? []);
      if (path) navigate(path);
      for (const arg of event.payload ?? []) {
        if (arg.startsWith("--open-url=")) {
          void openUrl(arg.slice("--open-url=".length));
        }
      }
    });

    return () => {
      void unlisten.then((fn) => fn());
    };
  }, [navigate]);
}
