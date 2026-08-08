import type { ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE, ENTER_Y } from "@/lib/motion-tokens";

interface ToolPageHeadProps {
  kicker?: string;
  title: string;
  lead?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function ToolPageHead({ kicker, title, lead, note, actions, className }: ToolPageHeadProps) {
  const reduceMotion = useReducedMotion();

  const header = (
    <header className={cn("mb-8 space-y-3", className)}>
      {kicker && (
        <p className="text-muted-foreground font-mono text-xs font-medium tracking-wide uppercase">{kicker}</p>
      )}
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

  if (reduceMotion) return header;

  return (
    <motion.header
      className={cn("mb-8 space-y-3", className)}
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
        className="flex flex-wrap items-start justify-between gap-4 border-b pb-4"
        variants={{
          hidden: { opacity: 0, y: ENTER_Y },
          visible: { opacity: 1, y: 0, transition: { duration: DURATION.ui, ease: EASE.expoOut } },
        }}
      >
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
      </motion.div>
    </motion.header>
  );
}
