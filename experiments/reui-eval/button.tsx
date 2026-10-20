import { forwardRef } from "react";
import { Button as AppButton, type ButtonProps } from "../../src/components/ui/button";
export { buttonVariants } from "../../src/components/ui/button";
type Props = Omit<ButtonProps, "size"> & { size?: ButtonProps["size"] | "icon-sm" };
export const Button = forwardRef<HTMLButtonElement, Props>(function Button({ size, className, ...props }, ref) {
  return (
    <AppButton
      ref={ref}
      size={size === "icon-sm" ? "icon" : size}
      className={size === "icon-sm" ? `h-8 w-8 ${className ?? ""}` : className}
      {...props}
    />
  );
});
