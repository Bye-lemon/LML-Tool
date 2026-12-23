import * as React from "react";
import { Button as UIButton } from "@ui-sdk/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "windows-button border border-transparent press-feedback inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-100 disabled:bg-control-disabled disabled:text-text-disabled [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 focus-windows",
  {
    variants: {
      variant: {
        default:
          "windows-button-primary bg-primary text-primary-foreground hover:bg-[var(--primary-hover)] active:bg-[var(--primary-pressed)]",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:bg-destructive/80",
        outline:
          "windows-button-outline border border-border bg-control text-foreground hover:bg-control-hover active:bg-control-pressed",
        secondary:
          "windows-button-outline border border-border bg-control text-foreground hover:bg-control-hover active:bg-control-pressed",
        ghost: "text-foreground hover:bg-muted active:bg-accent",
        link: "text-link underline-offset-4 hover:underline",
      },
      size: {
        bare: "block h-auto whitespace-normal p-0",
        default: "h-9 px-3 py-1.5",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-12 rounded-md px-6 text-base",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  tooltip?: string;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, tooltip, children, type, onClick, ...props }, ref) => {
    // 只有纯图标按钮才用 tooltip 兜底无障碍名称；带可见文字的按钮保留文字作为名称。
    const hasTextChild = React.Children.toArray(children).some(
      (child) => typeof child === "string" || typeof child === "number",
    );
    const button = (
      <UIButton
        ref={ref}
        type={type ?? "submit"}
        className={cn(buttonVariants({ variant, size, className }))}
        {...(asChild && React.isValidElement(children) ? { render: children } : {})}
        {...props}
        onClick={onClick ? (event) => onClick(event as unknown as React.MouseEvent<HTMLButtonElement>) : undefined}
        aria-label={props["aria-label"] ?? (hasTextChild ? undefined : tooltip)}
      >
        {asChild ? undefined : children}
      </UIButton>
    );

    if (!tooltip || props.disabled) return button;

    return (
      <Tooltip delayDuration={400}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>{tooltip}</TooltipContent>
      </Tooltip>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
