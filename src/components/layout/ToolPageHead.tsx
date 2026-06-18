import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface ToolPageHeadProps {
  kicker?: string;
  title: string;
  lead?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function ToolPageHead({ kicker, title, lead, note, actions, className }: ToolPageHeadProps) {
  return (
    <header className={cn("animate-fade-in-up mb-8 space-y-3 motion-reduce:animate-none", className)}>
      {kicker && <p className="text-primary text-xs font-semibold tracking-[0.14em] uppercase">{kicker}</p>}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{title}</h1>
          {lead && (
            <p className="text-muted-foreground [&_code]:bg-muted [&_strong]:text-foreground max-w-3xl text-sm leading-relaxed [&_code]:rounded-md [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_strong]:font-medium">
              {lead}
            </p>
          )}
          {note && <p className="text-muted-foreground text-xs">{note}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
