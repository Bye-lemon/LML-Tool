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

/** 复制到剪贴板，成功/失败均有 toast */
export async function copyTextToClipboard(
  text: string,
  options?: { successMessage?: string; emptyMessage?: string },
): Promise<boolean> {
  if (!text) {
    if (options?.emptyMessage) toast.error(options.emptyMessage);
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast.success(options?.successMessage ?? "已复制到剪贴板");
    return true;
  } catch (error) {
    notifyOperationError("复制失败", error);
    return false;
  }
}

/** 从剪贴板读取文本，失败时有 toast；成功可选提示 */
export async function readTextFromClipboard(options?: { successMessage?: string }): Promise<string | null> {
  try {
    const text = await navigator.clipboard.readText();
    if (options?.successMessage) toast.success(options.successMessage);
    return text;
  } catch (error) {
    notifyOperationError("粘贴失败", error);
    return null;
  }
}
