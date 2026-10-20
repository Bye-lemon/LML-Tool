import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { Slot } from "@radix-ui/react-slot";
import { useField, type DeepKeys, type DeepValue } from "@tanstack/react-form";
import type { FormModel, FormValues } from "./form-model";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";

function Form({ children }: { form: unknown; children: React.ReactNode }) {
  return <>{children}</>;
}

type FieldContext = { name: string; formId: string; error?: { message: string } };
const FormFieldContext = React.createContext<FieldContext | null>(null);

type FormFieldProps<T extends FormValues, N extends DeepKeys<T>> = {
  form: FormModel<T>;
  name: N;
  render: (props: {
    field: {
      name: N;
      value: DeepValue<T, N>;
      onChange: (value: DeepValue<T, N> | React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
      onBlur: () => void;
    };
  }) => React.ReactNode;
};
function FormField<T extends FormValues, N extends DeepKeys<T>>({ form, name, render }: FormFieldProps<T, N>) {
  const field = useField({ form, name });
  const issue = field.state.meta.errors[0];
  const message = typeof issue === "string" ? issue : issue?.message;
  const onChange = (value: DeepValue<T, N> | React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    field.handleChange(
      value && typeof value === "object" && "target" in value
        ? (value.target.value as DeepValue<T, N>)
        : (value as DeepValue<T, N>),
    );
  };
  return (
    <FormFieldContext.Provider value={{ name, formId: form.formId, error: message ? { message } : undefined }}>
      {render({ field: { name, value: field.state.value, onChange, onBlur: field.handleBlur } })}
    </FormFieldContext.Provider>
  );
}

const useFormField = () => {
  const field = React.useContext(FormFieldContext);
  const { id } = React.useContext(FormItemContext);
  if (!field) throw new Error("useFormField should be used within <FormField>");
  return {
    ...field,
    id,
    formItemId: `${id}-form-item`,
    formDescriptionId: `${id}-form-item-description`,
    formMessageId: `${id}-form-item-message`,
  };
};

type FormItemContextValue = {
  id: string;
};

const FormItemContext = React.createContext<FormItemContextValue>({} as FormItemContextValue);

const FormItem = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const id = React.useId();

    return (
      <FormItemContext.Provider value={{ id }}>
        <div ref={ref} className={cn("space-y-2", className)} {...props} />
      </FormItemContext.Provider>
    );
  },
);
FormItem.displayName = "FormItem";

const FormLabel = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>
>(({ className, ...props }, ref) => {
  const { error, formItemId } = useFormField();

  return <Label ref={ref} className={cn(error && "text-destructive", className)} htmlFor={formItemId} {...props} />;
});
FormLabel.displayName = "FormLabel";

const FormControl = React.forwardRef<React.ElementRef<typeof Slot>, React.ComponentPropsWithoutRef<typeof Slot>>(
  ({ ...props }, ref) => {
    const { error, name, formId, formItemId, formDescriptionId, formMessageId } = useFormField();

    return (
      <Slot
        ref={ref}
        id={formItemId}
        aria-describedby={!error ? formDescriptionId : `${formDescriptionId} ${formMessageId}`}
        data-form-id={formId}
        data-field-name={name}
        aria-invalid={!!error}
        {...props}
      />
    );
  },
);
FormControl.displayName = "FormControl";

const FormDescription = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, ...props }, ref) => {
    const { formDescriptionId } = useFormField();

    return (
      <p ref={ref} id={formDescriptionId} className={cn("text-muted-foreground text-[0.8rem]", className)} {...props} />
    );
  },
);
FormDescription.displayName = "FormDescription";

const FormMessage = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLParagraphElement>>(
  ({ className, children, ...props }, ref) => {
    const { error, formMessageId } = useFormField();
    const body = error ? String(error.message ?? "") : children;

    if (!body) {
      return null;
    }

    return (
      <p
        ref={ref}
        id={formMessageId}
        className={cn("text-destructive text-[0.8rem] font-medium", className)}
        {...props}
      >
        {body}
      </p>
    );
  },
);
FormMessage.displayName = "FormMessage";

export { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage, useFormField };
