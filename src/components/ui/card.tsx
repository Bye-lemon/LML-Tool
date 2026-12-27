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

type CardDivProps = React.HTMLAttributes<HTMLDivElement> & { ref?: React.Ref<HTMLDivElement> };

function CardHeader({ className, ref, ...props }: CardDivProps) {
  return <div ref={ref} className={cn("flex flex-col space-y-1 p-4", className)} {...props} />;
}

function CardTitle({ className, ref, ...props }: CardDivProps) {
  return <div ref={ref} className={cn("text-base leading-tight font-semibold tracking-tight", className)} {...props} />;
}

function CardDescription({ className, ref, ...props }: CardDivProps) {
  return <div ref={ref} className={cn("text-muted-foreground text-sm", className)} {...props} />;
}

function CardContent({ className, ref, ...props }: CardDivProps) {
  return <div ref={ref} className={cn("p-4 pt-0", className)} {...props} />;
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
