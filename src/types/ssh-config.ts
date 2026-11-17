/** 与 src-tauri/src/ssh_config.rs 的 DTO 对应。 */
export interface SshConfigSnapshot {
  path: string;
  directory: string;
  exists: boolean;
  content: string;
  revision: string;
  size: number;
  modifiedMs: number | null;
  backupDirectory: string;
}

export type SshConfigSaveStatus = "saved" | "conflict";

export interface SshConfigSaveResult {
  status: SshConfigSaveStatus;
  revision: string;
  backupPath: string | null;
  bytes: number;
  created: boolean;
}
