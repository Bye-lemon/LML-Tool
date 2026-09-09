import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/tools-constants";

export async function installWindowChrome() {
  if (isTauriRuntime()) await invoke("install_window_chrome");
}

export async function showWindowSystemMenu(atCursor = false) {
  if (isTauriRuntime()) await invoke("show_window_system_menu", { atCursor });
}

export interface WindowsPreferences {
  accent: string;
  transparency: boolean;
  highContrast: boolean;
  batterySaver: boolean;
  animations: boolean;
  autoHideScrollbars: boolean;
  textScale: number;
}

export function getWindowsPreferences(): Promise<WindowsPreferences> {
  return invoke("get_windows_preferences");
}
