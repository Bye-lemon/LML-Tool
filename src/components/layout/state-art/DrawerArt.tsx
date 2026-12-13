import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

const LINE = "color-mix(in srgb, var(--muted-foreground) 55%, transparent)";
const FILL = "color-mix(in srgb, var(--muted-foreground) 16%, transparent)";

/** Two drawers, one of them opened: the shelf is there, nothing is in it yet. */
export function DrawerArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      <rect x={118} y={38} width={144} height={124} rx={9} fill="none" stroke={LINE} strokeWidth={2.5} />
      <line x1={118} y1={100} x2={262} y2={100} stroke={LINE} strokeWidth={2.5} />
      <motion.g
        animate={reduceMotion ? undefined : { y: [0, 7, 0] }}
        transition={{ duration: 1.2, repeat: Infinity, repeatDelay: 2.8, ease: EASE.expoOut }}
      >
        <rect x={130} y={52} width={120} height={34} rx={4} fill={FILL} stroke={LINE} strokeWidth={2} />
        <rect x={176} y={67} width={28} height={4} rx={2} fill="var(--muted-foreground)" />
      </motion.g>
      <rect x={130} y={114} width={120} height={34} rx={4} fill={FILL} stroke={LINE} strokeWidth={2} />
      <rect x={176} y={129} width={28} height={4} rx={2} fill="var(--muted-foreground)" />
      <path d="M104 176 H276" stroke={LINE} strokeWidth={2.5} strokeLinecap="round" strokeDasharray="2 9" />
    </svg>
  );
}
