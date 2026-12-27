import type { RemoteDiagnostics } from "@/types/diagnostics";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

/** 经 ssh 非交互执行只读命令，读取远端监听端口。 */
export function runDiagnostics(alias: string): Promise<RemoteDiagnostics> {
  return wrapSpecta(spectaCommands.diagnosticsRun(alias));
}
