import { invokeCommand } from "@/lib/command-error";

/** 在外部终端里打开一个交互式 SSH 会话。 */
export function openSshSession(alias: string): Promise<void> {
  return invokeCommand<void>("open_ssh_session", { alias });
}
