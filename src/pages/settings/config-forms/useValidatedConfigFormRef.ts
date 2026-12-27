import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useEffect, useImperativeHandle } from "react";
import type { Ref } from "react";
import { useFormStatus, validateForm, type FormValues, type FormModel } from "@/components/ui/form-model";
import type { z } from "zod";
import type { ConfigFormHandle } from "./types";

export function useValidatedConfigFormRef<T extends FormValues>(
  ref: Ref<ConfigFormHandle> | undefined,
  form: FormModel<T>,
  schema: z.ZodType<T>,
  serialize: (data: T) => Record<string, unknown>,
  reset: (values: T) => void,
  onDirtyChange?: (dirty: boolean) => void,
) {
  const { isDirty } = useFormStatus(form);
  useUnsavedChanges(isDirty);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useImperativeHandle(ref, () => ({
    isDirty: () => !form.state.isDefaultValue,
    markSaved: () => reset(form.state.values),
    getValue: () => {
      const parsed = schema.safeParse(form.state.values);
      if (!parsed.success) {
        void validateForm(form);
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
