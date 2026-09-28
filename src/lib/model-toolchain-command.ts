import { invokeCommand } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools-constants";

export function requireModelToolchainDesktop() {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中执行此操作；浏览器仅支持查看界面。");
}
export async function invokeModelToolchain<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  requireModelToolchainDesktop();
  return invokeCommand<T>(command, args);
}
