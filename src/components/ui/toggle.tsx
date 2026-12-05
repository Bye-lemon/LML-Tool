import * as React from "react";
import { Toggle as UIToggle } from "@ui-sdk/react/toggle";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const toggleVariants = cva(
  "focus-windows data-pressed:bg-accent data-pressed:text-accent-foreground inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors hover:bg-muted hover:text-muted-foreground focus-visible:outline-none disabled:pointer-events-none disabled:text-text-disabled disabled:opacity-100 data-disabled:pointer-events-none data-disabled:text-text-disabled data-disabled:opacity-100 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border border-input bg-transparent shadow-sm hover:bg-accent hover:text-accent-foreground",
      },
      size: {
        default: "h-9 px-3",
        sm: "h-8 px-2.5",
        lg: "h-10 px-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ToggleProps = Omit<React.ComponentProps<typeof UIToggle>, "className" | "children"> & {
  className?: string;
  children?: React.ReactNode;
  asChild?: boolean;
} & VariantProps<typeof toggleVariants>;

const Toggle = React.forwardRef<HTMLButtonElement, ToggleProps>(
  ({ className, variant, size, asChild = false, children, ...props }, ref) => (
    <UIToggle
      ref={ref}
      className={cn(toggleVariants({ variant, size, className }))}
      {...(asChild && React.isValidElement(children) ? { render: children } : {})}
      {...props}
    >
      {asChild ? undefined : children}
    </UIToggle>
  ),
);

Toggle.displayName = "Toggle";

export { Toggle, toggleVariants };
