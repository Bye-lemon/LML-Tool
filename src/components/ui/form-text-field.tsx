import type { ComponentProps, ReactNode } from "react";
import type { DeepKeys } from "@tanstack/react-form";
import type { FormModel, FormValues } from "./form-model";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "./form";
import { Input } from "./input";

type TextFieldProps<T extends FormValues, N extends DeepKeys<T>> = Omit<
  ComponentProps<typeof Input>,
  "form" | "name" | "value" | "defaultValue" | "onChange" | "onBlur"
> & {
  form: FormModel<T>;
  name: N;
  label: ReactNode;
  itemClassName?: string;
  labelClassName?: string;
};

/** Keep labels, validation messages and field registration together for text inputs. */
export function FormTextField<T extends FormValues, N extends DeepKeys<T>>({
  form,
  name,
  label,
  itemClassName,
  labelClassName,
  ...inputProps
}: TextFieldProps<T, N>) {
  return (
    <FormField
      form={form}
      name={name}
      render={({ field }) => (
        <FormItem className={itemClassName}>
          <FormLabel className={labelClassName}>{label}</FormLabel>
          <FormControl>
            <Input
              {...inputProps}
              name={field.name}
              value={String(field.value ?? "")}
              onChange={(event) => field.onChange(event)}
              onBlur={field.onBlur}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
