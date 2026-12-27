import { isTauriRuntime } from "@/lib/tools-constants";

export function requireModelToolchainDesktop() {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中执行此操作；浏览器仅支持查看界面。");
}
