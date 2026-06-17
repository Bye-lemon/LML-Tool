import { toast } from "@/lib/toast";

/** 将 unknown 错误格式化为可读字符串 */
export function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** 查询失败 EmptyState 描述文案 */
export function queryErrorDescription(error: unknown): string {
  return formatError(error);
}

/** 操作失败 → toast（设置页、工具页统一） */
export function notifyOperationError(title: string, error: unknown): void {
  toast.error(title, formatError(error));
}

/** 操作成功 → toast */
export function notifyOperationSuccess(title: string, description?: string): void {
  toast.success(title, description);
}
