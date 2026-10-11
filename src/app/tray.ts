import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/tools";

/** Window restoration belongs to the native tray; the WebView only handles navigation. */
export async function setupTray(navigate: (path: string) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("tray-navigate", (event) => navigate(event.payload));
}
