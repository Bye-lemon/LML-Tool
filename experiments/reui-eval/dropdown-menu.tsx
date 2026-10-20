import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { DropdownMenuItem as AppItem } from "../../src/components/ui/dropdown-menu";
export * from "../../src/components/ui/dropdown-menu";
type Props = ComponentPropsWithoutRef<typeof AppItem> & { variant?: "default" | "destructive" };
export const DropdownMenuItem = forwardRef<HTMLDivElement, Props>(function DropdownMenuItem(
  { variant, className, ...props },
  ref,
) {
  return (
    <AppItem
      ref={ref}
      className={`${variant === "destructive" ? "text-destructive" : ""} ${className ?? ""}`}
      {...props}
    />
  );
});
