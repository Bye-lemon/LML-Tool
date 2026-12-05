import {
  ChromeClose,
  ChromeMaximize,
  ChromeMinimize,
  ChromeRestore,
  Home,
  Settings,
  type FluentIconComponent,
} from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

const icons: Record<"home" | "settings" | "minimize" | "maximize" | "restore" | "close", FluentIconComponent> = {
  home: Home,
  settings: Settings,
  minimize: ChromeMinimize,
  maximize: ChromeMaximize,
  restore: ChromeRestore,
  close: ChromeClose,
};

/** Segoe Fluent identities for shell navigation and window controls. */
export function ShellIcon({ name, className }: { name: keyof typeof icons; className?: string }) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" className={cn("size-5 shrink-0", className)} />;
}

export function ShellHomeIcon({ className }: { className?: string }) {
  return <ShellIcon name="home" className={className} />;
}
export function ShellSettingsIcon({ className }: { className?: string }) {
  return <ShellIcon name="settings" className={className} />;
}
