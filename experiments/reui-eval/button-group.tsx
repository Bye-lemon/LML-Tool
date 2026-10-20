import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";
export function ButtonGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="group"
      data-slot="button-group"
      className={cn(
        "inline-flex items-center [&>button]:rounded-none [&>button:first-child]:rounded-l-md [&>button:last-child]:rounded-r-md",
        className,
      )}
      {...props}
    />
  );
}
export function ButtonGroupText({ className, asChild, ...props }: ComponentProps<"span"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";
  return <Comp className={cn("inline-flex items-center px-2 text-sm", className)} {...props} />;
}
export function ButtonGroupSeparator() {
  return <span className="bg-border w-px self-stretch" />;
}
