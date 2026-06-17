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
    <header className={cn("mb-8 space-y-3 animate-fade-in-up motion-reduce:animate-none", className)}>
      {kicker && (
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{kicker}</p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{title}</h1>
          {lead && (
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground [&_code]:rounded-md [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_strong]:font-medium [&_strong]:text-foreground">
              {lead}
            </p>
          )}
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
