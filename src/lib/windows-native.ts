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

export interface WindowsColorMode {
  appsDark: boolean;
  systemDark: boolean;
}

export function getWindowsColorMode(): Promise<WindowsColorMode> {
  return invoke("get_windows_color_mode");
}

/** 同时切换 Windows 的应用与系统（任务栏/开始菜单）亮暗色。 */
export function setWindowsColorMode(dark: boolean): Promise<WindowsColorMode> {
  return invoke("set_windows_color_mode", { dark });
}
