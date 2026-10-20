import {
  getBy,
  revalidateLogic,
  useForm,
  useField,
  useStore,
  type DeepKeys,
  type DeepKeysOfType,
  type DeepValue,
  type AnyFormApi,
} from "@tanstack/react-form";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { z } from "zod";

export type FormValues = Record<string, unknown>;
type SubmitAction<T> = (values: T) => void | Promise<void>;

export function focusInvalidField(form: AnyFormApi) {
  // Submission re-enables fieldsets through a React update. Focus after that commit.
  requestAnimationFrame(() => {
    const controls = document.querySelectorAll<HTMLElement>("[data-form-id][data-field-name]");
    for (const control of controls) {
      if (control.dataset.formId !== form.formId || !control.dataset.fieldName) continue;
      if (
        control.closest('[hidden], [inert], [aria-hidden="true"], [data-state="inactive"]') ||
        control.matches(':disabled, [aria-disabled="true"]')
      )
        continue;
      if (form.getFieldMeta(control.dataset.fieldName)?.errors.length) {
        control.focus();
        break;
      }
    }
  });
}

/** TanStack owns values, validation, baseline and submission; Zod owns transformed save values. */
export function useValidatedForm<T extends FormValues>({
  schema,
  defaultValues,
  mode = "onSubmit",
}: {
  schema: z.ZodType<T>;
  defaultValues: T;
  mode?: "onBlur" | "onSubmit";
}) {
  const formId = useId();
  const [baseline, setBaseline] = useState(defaultValues);
  const form = useForm({
    formId,
    defaultValues: baseline,
    validationLogic: revalidateLogic({ mode: mode === "onBlur" ? "blur" : "submit", modeAfterSubmission: "change" }),
    // A schema accepting unknown also accepts the typed form input; retain its native Standard Schema adapter.
    validators: { onDynamic: schema as z.ZodType<T, T> },
    onSubmitMeta: undefined as SubmitAction<T> | undefined,
    onSubmit: async ({ value, meta }) => {
      await meta?.(schema.parse(value));
    },
    onSubmitInvalid: ({ formApi }) => focusInvalidField(formApi),
  });
  // Keep the React default-value input aligned with TanStack's reset baseline.
  const reset = useCallback(
    (values: T) => {
      setBaseline(values);
      form.reset(values);
    },
    [form],
  );
  return { form, reset };
}

export type FormModel<T extends FormValues> = ReturnType<typeof useValidatedForm<T>>["form"];
export function useFormStatus<T extends FormValues>(form: FormModel<T>) {
  const isDefaultValue = useStore(form.store, (state) => state.isDefaultValue);
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting);
  return { isDirty: !isDefaultValue, isSubmitting };
}
export function useFormValue<T extends FormValues, N extends DeepKeys<T>>(
  form: FormModel<T>,
  name: N,
): DeepValue<T, N> {
  return useStore(form.store, (state) => getBy(state.values, name));
}

type ArrayItem<T, N extends DeepKeys<T>> = DeepValue<T, N> extends (infer Item)[] ? Item : never;
/** Existing domain row keys are retained; TanStack shifts values and field metadata on removal. */
export function useFormArray<T extends FormValues, N extends DeepKeysOfType<T, unknown[]>>(
  form: FormModel<T>,
  name: N,
) {
  const array = useField({ form, name, mode: "array" });
  const fields = useFormValue(form, name) as ArrayItem<T, N>[];
  const focusIndex = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusIndex.current === null) return;
    const prefix = `${name}[${focusIndex.current}]`;
    focusIndex.current = null;
    for (const control of document.querySelectorAll<HTMLElement>("[data-form-id][data-field-name]")) {
      if (control.dataset.formId === form.formId && control.dataset.fieldName?.startsWith(prefix)) {
        control.focus();
        break;
      }
    }
  }, [fields.length, form.formId, name]);
  return {
    fields,
    append: (value: ArrayItem<T, N>) => {
      focusIndex.current = fields.length;
      array.pushValue(value);
    },
    remove: (index: number) => {
      void array.removeValue(index);
    },
  };
}

export async function validateForm<T extends FormValues>(form: FormModel<T>) {
  await form.validateAllFields("submit");
  await form.validate("submit");
  if (!form.state.isValid) focusInvalidField(form);
  return form.state.isValid;
}
