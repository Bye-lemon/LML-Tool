import type { ComponentProps, ReactNode } from "react";
import type { Control, FieldPath, FieldValues } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "./form";
import { Input } from "./input";

type TextFieldProps<T extends FieldValues, N extends FieldPath<T>> = Omit<
  ComponentProps<typeof Input>,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur"
> & {
  control: Control<T>;
  name: N;
  label: ReactNode;
  itemClassName?: string;
  labelClassName?: string;
};

/** Keep labels, validation messages and field registration together for text inputs. */
export function FormTextField<T extends FieldValues, N extends FieldPath<T>>({
  control,
  name,
  label,
  itemClassName,
  labelClassName,
  ...inputProps
}: TextFieldProps<T, N>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className={itemClassName}>
          <FormLabel className={labelClassName}>{label}</FormLabel>
          <FormControl>
            <Input {...inputProps} {...field} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
