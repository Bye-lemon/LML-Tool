import { isTauriRuntime } from "@/lib/tools-constants";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export async function installWindowChrome() {
  if (isTauriRuntime()) await wrapSpectaVoid(spectaCommands.installWindowChrome());
}

export async function showWindowSystemMenu(atCursor = false) {
  if (isTauriRuntime()) await wrapSpectaVoid(spectaCommands.showWindowSystemMenu(atCursor));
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
  return wrapSpecta(spectaCommands.getWindowsPreferences()) as Promise<WindowsPreferences>;
}

export interface WindowsColorMode {
  appsDark: boolean;
  systemDark: boolean;
}

export function getWindowsColorMode(): Promise<WindowsColorMode> {
  return wrapSpecta(spectaCommands.getWindowsColorMode());
}

/** 同时切换 Windows 的应用与系统（任务栏/开始菜单）亮暗色。 */
export function setWindowsColorMode(dark: boolean): Promise<WindowsColorMode> {
  return wrapSpecta(spectaCommands.setWindowsColorMode(dark));
}
