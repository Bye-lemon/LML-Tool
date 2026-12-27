import type { SshConfigSaveResult, SshConfigSnapshot } from "@/types/ssh-config";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta, wrapSpectaVoid } from "@/lib/command-error";

export function loadSshConfig(path?: string | null): Promise<SshConfigSnapshot> {
  return wrapSpecta(spectaCommands.loadSshConfig(path || null));
}

export function saveSshConfig(
  path: string | null,
  content: string,
  expectedRevision: string,
  force = false,
): Promise<SshConfigSaveResult> {
  return wrapSpecta(spectaCommands.saveSshConfig(path || null, content, expectedRevision, force));
}

/** 复用通用资源管理器定位命令；路径必须已存在。 */
export function revealSshConfigDirectory(path: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.revealInExplorer(path));
}
