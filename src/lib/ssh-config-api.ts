import { invokeCommand } from "@/lib/command-error";
import type { SshConfigSaveResult, SshConfigSnapshot } from "@/types/ssh-config";

export function loadSshConfig(path?: string | null): Promise<SshConfigSnapshot> {
  return invokeCommand<SshConfigSnapshot>("load_ssh_config", path ? { path } : {});
}

export function saveSshConfig(
  path: string | null,
  content: string,
  expectedRevision: string,
  force = false,
): Promise<SshConfigSaveResult> {
  return invokeCommand<SshConfigSaveResult>("save_ssh_config", {
    ...(path ? { path } : {}),
    content,
    expectedRevision,
    force,
  });
}

/** 复用通用资源管理器定位命令；路径必须已存在。 */
export function revealSshConfigDirectory(path: string): Promise<void> {
  return invokeCommand<void>("reveal_in_explorer", { path });
}
