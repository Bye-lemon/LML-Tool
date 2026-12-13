import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

const LINE = "color-mix(in srgb, var(--muted-foreground) 55%, transparent)";

/** The cable is cut in the middle and the gap is still sparking: something broke, not something missing. */
export function ErrorArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      <path d="M40 128 C80 110 120 134 158 118" fill="none" stroke={LINE} strokeWidth={4} strokeLinecap="round" />
      <path d="M222 118 C260 134 300 110 340 128" fill="none" stroke={LINE} strokeWidth={4} strokeLinecap="round" />
      <motion.g
        animate={reduceMotion ? undefined : { opacity: [0.25, 0.95] }}
        transition={{ duration: 1.2, repeat: Infinity, repeatType: "mirror", ease: EASE.expoOut }}
      >
        <line x1={184} y1={106} x2={174} y2={92} stroke="var(--primary)" strokeWidth={3} strokeLinecap="round" />
        <line x1={190} y1={102} x2={190} y2={86} stroke="var(--primary)" strokeWidth={3} strokeLinecap="round" />
        <line x1={196} y1={106} x2={206} y2={92} stroke="var(--primary)" strokeWidth={3} strokeLinecap="round" />
      </motion.g>
      <path d="M64 172 H316" fill="none" stroke={LINE} strokeWidth={2.5} strokeLinecap="round" strokeDasharray="2 9" />
    </svg>
  );
}
