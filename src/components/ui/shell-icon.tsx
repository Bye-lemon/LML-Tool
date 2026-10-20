import { Home, Settings, Minus, Square, Copy, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const icons: Record<"home" | "settings" | "minimize" | "maximize" | "restore" | "close", LucideIcon> = {
  home: Home,
  settings: Settings,
  minimize: Minus,
  maximize: Square,
  restore: Copy,
  close: X,
};

/** Lucide identities for shell navigation and window controls. */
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
