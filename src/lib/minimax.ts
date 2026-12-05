import { invokeCommand } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools";

/** 智能输入只使用认证状态；配额等账户数据由 MMX 自身展示。 */
export interface MiniMaxStatus {
  authenticated: boolean;
  method: string | null;
  account: string | null;
}

export async function minimaxStatus(): Promise<MiniMaxStatus> {
  if (!isTauriRuntime()) throw new Error("请在 Windows 桌面应用中使用智能输入法。");
  return invokeCommand<MiniMaxStatus>("minimax_status");
}
