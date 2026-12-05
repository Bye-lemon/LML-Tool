import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { HelpTooltip } from "@/components/ui/tooltip";

interface ToolPageHeadProps {
  headingLevel?: 1 | 2;
  title: string;
  lead?: ReactNode;
  help?: string;
  note?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** When false, omit the title-row bottom border (e.g. hub layouts that draw their own tab separator). */
  underline?: boolean;
}

export function ToolPageHead({
  headingLevel = 1,
  title,
  lead,
  help,
  note,
  actions,
  className,
  underline = true,
}: ToolPageHeadProps) {
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const rowClass = cn(
    "flex flex-wrap items-start justify-between gap-x-4 gap-y-2",
    underline ? "border-border/70 border-b pb-2.5" : "pb-1",
  );

  const titleBlock = (
    <>
      <div className="min-w-0 space-y-0.5">
        <div className="flex items-center gap-1.5">
          <Heading
            className={cn(
              "font-semibold tracking-tight",
              headingLevel === 2 ? "text-base leading-6" : "text-xl leading-7",
            )}
          >
            {title}
          </Heading>
          {help && <HelpTooltip label={`${title}说明`}>{help}</HelpTooltip>}
        </div>
        {lead && (
          <p className="text-muted-foreground [&_code]:bg-muted [&_strong]:text-foreground max-w-[62ch] text-[13px] leading-5 text-pretty [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[11px] [&_strong]:font-medium">
            {lead}
          </p>
        )}
        {note && <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{note}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </>
  );

  const header = (
    <header className={cn("mb-3", className)}>
      <div className={rowClass}>{titleBlock}</div>
    </header>
  );

  return header;
}
