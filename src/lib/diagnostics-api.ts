import { invokeCommand } from "@/lib/command-error";
import type { RemoteDiagnostics } from "@/types/diagnostics";

/** 经 ssh 非交互执行只读命令，读取远端监听端口。 */
export function runDiagnostics(alias: string): Promise<RemoteDiagnostics> {
  return invokeCommand<RemoteDiagnostics>("diagnostics_run", { alias });
}
