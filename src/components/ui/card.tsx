import * as React from "react";
import { cn } from "@/lib/utils";

type CardTag = "div" | "section" | "article" | "aside" | "details" | "button";

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  /** 保留调用方的语义标签：设置分组用 section，可列表项用 article。 */
  as?: CardTag;
  /** details 展开状态；其它标签忽略该属性。 */
  open?: boolean;
  type?: "button" | "submit" | "reset";
  ref?: React.Ref<HTMLElement>;
}

function Card({ as: Tag = "div", className, ref, ...props }: CardProps) {
  const Component = Tag as React.ElementType;
  return (
    <Component
      ref={ref}
      className={cn("fluent-card bg-card text-card-foreground rounded-lg border", className)}
      {...props}
    />
  );
}

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("flex flex-col space-y-1 p-4", className)} {...props} />
  ),
);
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("text-base leading-tight font-semibold tracking-tight", className)} {...props} />
  ),
);
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("text-muted-foreground text-sm", className)} {...props} />
  ),
);
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => <div ref={ref} className={cn("p-4 pt-0", className)} {...props} />,
);
CardContent.displayName = "CardContent";

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
