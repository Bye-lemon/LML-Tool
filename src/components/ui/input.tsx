import * as React from "react";
import { Input as UIInput } from "@ui-sdk/react/input";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, value, defaultValue, onChange, ...props }, ref) => (
    <UIInput
      ref={ref}
      type={type}
      value={value as string | undefined}
      defaultValue={defaultValue as string | undefined}
      onChange={onChange as never}
      className={cn(
        "windows-input border-input placeholder:text-muted-foreground bg-control disabled:bg-control-disabled disabled:text-text-disabled focus-windows flex h-9 w-full rounded-md border px-2.5 py-1 text-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium focus-visible:outline-none disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export { Input };
