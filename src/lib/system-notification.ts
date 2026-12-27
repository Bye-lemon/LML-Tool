import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { isTauriRuntime } from "@/lib/tools";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpectaVoid } from "@/lib/command-error";

/** Windows / 系统托盘区通知（需 Tauri 桌面端） */
export async function showSystemNotification(title: string, body?: string, route = "/image-gen"): Promise<void> {
  if (!isTauriRuntime()) return;
  if (document.visibilityState === "visible" && document.hasFocus()) return;
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      const perm = await requestPermission();
      granted = perm === "granted";
    }
    if (!granted) return;
    try {
      await wrapSpectaVoid(spectaCommands.showNativeNotification(title, body ?? "", route));
    } catch {
      sendNotification({ title, body });
    }
  } catch {
    // 通知失败不影响主流程
  }
}
