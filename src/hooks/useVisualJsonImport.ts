import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { useCallback } from "react";

/** Parsers own tool-specific schemas; this hook owns JSON decoding and feedback. */
export function useVisualJsonImport<T>(
  parse: (raw: unknown) => T | null,
  apply: (params: T) => void,
  invalidMessage: string,
) {
  return useCallback(
    async (text: string) => {
      try {
        const parsed = parse(JSON.parse(text));
        if (!parsed) {
          notifyOperationError("JSON 无效", invalidMessage);
          return;
        }
        apply(parsed);
        notifyOperationSuccess("已载入参数");
      } catch (error) {
        notifyOperationError("读取失败", error);
      }
    },
    [parse, apply, invalidMessage],
  );
}
