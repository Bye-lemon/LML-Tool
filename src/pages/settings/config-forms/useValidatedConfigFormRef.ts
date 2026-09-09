import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useImperativeHandle } from "react";
import type { Ref } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import type { z } from "zod";
import type { ConfigFormHandle } from "./types";

export function useValidatedConfigFormRef<T extends FieldValues>(
  ref: Ref<ConfigFormHandle>,
  form: UseFormReturn<T>,
  schema: z.ZodType<T>,
  serialize: (data: T) => Record<string, unknown>,
) {
  useUnsavedChanges(form.formState.isDirty);
  useImperativeHandle(ref, () => ({
    isDirty: () => form.formState.isDirty,
    markSaved: () => form.reset(form.getValues()),
    getValue: () => {
      const parsed = schema.safeParse(form.getValues());
      if (!parsed.success) {
        void form.trigger();
        const msg = parsed.error.issues[0]?.message ?? "表单校验失败";
        throw new Error(msg);
      }
      return serialize(parsed.data);
    },
  }));
}

export function firstZodIssueMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? "表单校验失败";
}
