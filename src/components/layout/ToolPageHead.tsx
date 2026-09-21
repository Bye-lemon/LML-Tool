import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE, ENTER_Y } from "@/lib/motion-tokens";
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
  const reduceMotion = useReducedMotion();
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const rowClass = cn("flex flex-wrap items-center justify-between gap-2", underline ? "border-b pb-2" : "pb-1");

  const titleBlock = (
    <>
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2">
          <Heading className={cn("font-semibold tracking-tight", headingLevel === 2 ? "text-base" : "text-xl")}>
            {title}
          </Heading>
          {help && <HelpTooltip label={`${title}说明`}>{help}</HelpTooltip>}
        </div>
        {lead && (
          <p className="text-muted-foreground [&_code]:bg-muted [&_strong]:text-foreground max-w-3xl text-sm leading-relaxed [&_code]:rounded-md [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_strong]:font-medium">
            {lead}
          </p>
        )}
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </>
  );

  const header = (
    <header className={cn("mb-3 space-y-2", className)}>
      <div className={rowClass}>{titleBlock}</div>
    </header>
  );

  if (reduceMotion) return header;

  return (
    <motion.header
      className={cn("mb-3 space-y-2", className)}
      initial="hidden"
      animate="visible"
      variants={{
        visible: { transition: { staggerChildren: 0.05 } },
      }}
    >
      <motion.div
        className={rowClass}
        variants={{
          hidden: { opacity: 0, y: ENTER_Y },
          visible: { opacity: 1, y: 0, transition: { duration: DURATION.ui, ease: EASE.expoOut } },
        }}
      >
        {titleBlock}
      </motion.div>
    </motion.header>
  );
}
