import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

const LINE = "color-mix(in srgb, var(--muted-foreground) 55%, transparent)";
const RINGS = [0, 1];

/**
 * A task that is alive but cannot report progress: the block from the empty
 * slot now sits on the ground and keeps sending out a slow, fading pulse.
 * Nothing travels anywhere, so nothing promises a percentage.
 */
export function PulseArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      {RINGS.map((index) => (
        <motion.circle
          key={index}
          cx={190}
          cy={132}
          r={64}
          fill="none"
          stroke={LINE}
          strokeWidth={2}
          style={{ transformOrigin: "190px 132px" }}
          initial={false}
          animate={reduceMotion ? undefined : { scale: [0.42, 1], opacity: [0.5, 0] }}
          transition={{ duration: 2.4, repeat: Infinity, delay: index * 1.2, ease: "easeOut" }}
        />
      ))}
      <path d="M108 160 H272" fill="none" stroke={LINE} strokeWidth={2.5} strokeLinecap="round" strokeDasharray="2 9" />
      <motion.g
        style={{ transformOrigin: "190px 132px" }}
        animate={reduceMotion ? undefined : { scale: [1, 1.03, 1] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: EASE.expoOut }}
      >
        <rect x={162} y={104} width={56} height={56} rx={14} fill="var(--primary)" />
        <rect x={174} y={122} width={26} height={6} rx={3} fill="var(--primary-foreground)" />
        <rect x={174} y={132} width={15} height={6} rx={3} fill="var(--primary-foreground)" opacity={0.55} />
      </motion.g>
    </svg>
  );
}
