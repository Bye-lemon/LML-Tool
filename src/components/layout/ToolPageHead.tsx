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
    <header className={cn("mb-6 space-y-2 border-b pb-4", className)}>
      {kicker && <p className="text-xs font-medium uppercase tracking-wider text-primary">{kicker}</p>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {lead && <p className="text-sm text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_strong]:text-foreground">{lead}</p>}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </header>
  );
}
