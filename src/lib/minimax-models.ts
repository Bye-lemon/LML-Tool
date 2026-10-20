import { invokeCommand } from "@/lib/command-error";
import { queryClient } from "@/lib/query-client";

export type MiniMaxModels = { models: string[]; defaultModel: string | null };
export const minimaxModelsQuery = {
  queryKey: ["minimax", "chat-models"],
  queryFn: () => invokeCommand<MiniMaxModels>("minimax_models"),
  staleTime: 0,
  retry: false,
} as const;

export function selectChatModel(catalog: MiniMaxModels, requested: string): string {
  if (!catalog.models.length) throw new Error("当前账号未返回可用的对话模型，请检查订阅或登录状态。");
  if (requested && !catalog.models.includes(requested)) {
    throw new Error(`模型 ${requested} 已不在当前账号模型列表中，请在“模型与设置”中重新选择。`);
  }
  return (
    requested ||
    (catalog.defaultModel && catalog.models.includes(catalog.defaultModel) ? catalog.defaultModel : catalog.models[0])
  );
}

export async function resolveChatModel(requested: string): Promise<string> {
  return selectChatModel(await queryClient.fetchQuery(minimaxModelsQuery), requested);
}
