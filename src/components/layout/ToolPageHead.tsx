import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE, ENTER_Y } from "@/lib/motion-tokens";
import { HelpTooltip } from "@/components/ui/tooltip";

interface ToolPageHeadProps {
  kicker?: string;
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
  kicker,
  title,
  lead,
  help,
  note,
  actions,
  className,
  underline = true,
}: ToolPageHeadProps) {
  const reduceMotion = useReducedMotion();
  const rowClass = cn("flex flex-wrap items-start justify-between gap-4", underline ? "border-b pb-4" : "pb-1");

  const titleBlock = (
    <>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{title}</h1>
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
    <header className={cn("mb-5 space-y-3", className)}>
      {kicker && (
        <p className="text-muted-foreground font-mono text-xs font-medium tracking-wide uppercase">{kicker}</p>
      )}
      <div className={rowClass}>{titleBlock}</div>
    </header>
  );

  if (reduceMotion) return header;

  return (
    <motion.header
      className={cn("mb-5 space-y-3", className)}
      initial="hidden"
      animate="visible"
      variants={{
        visible: { transition: { staggerChildren: 0.05 } },
      }}
    >
      {kicker && (
        <motion.p
          className="text-muted-foreground font-mono text-xs font-medium tracking-wide uppercase"
          variants={{
            hidden: { opacity: 0, y: ENTER_Y },
            visible: { opacity: 1, y: 0, transition: { duration: DURATION.ui, ease: EASE.expoOut } },
          }}
        >
          {kicker}
        </motion.p>
      )}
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
