import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpectaVoid } from "@/lib/command-error";

/** 在外部终端里打开一个交互式 SSH 会话。 */
export function openSshSession(alias: string): Promise<void> {
  return wrapSpectaVoid(spectaCommands.openSshSession(alias));
}
