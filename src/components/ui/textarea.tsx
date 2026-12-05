import * as React from "react";
import { Textarea as UITextarea } from "@ui-sdk/react/textarea";
import { cn } from "@/lib/utils";

type TextareaProps = Omit<React.ComponentProps<"textarea">, "onSubmit"> & {
  onSubmit?: (value: string, details: unknown) => void;
};

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, value, defaultValue, onChange, ...props }, ref) => (
    <UITextarea
      ref={ref}
      value={value as string | undefined}
      defaultValue={defaultValue as string | undefined}
      onChange={onChange as never}
      className={cn(
        "windows-input border-input placeholder:text-muted-foreground bg-control disabled:bg-control-disabled disabled:text-text-disabled focus-windows flex min-h-[80px] w-full resize-none rounded-md border px-3 py-2 text-sm transition-colors focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";

export { Textarea };
