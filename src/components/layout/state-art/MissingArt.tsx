import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

const LINE = "color-mix(in srgb, var(--muted-foreground) 55%, transparent)";
const FILL = "color-mix(in srgb, var(--muted-foreground) 16%, transparent)";
/** Every tooth but the top one: the tool the feature needs is not installed. */
const TEETH = [45, 90, 135, 180, 225, 270, 315];

export function MissingArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      <circle cx={190} cy={112} r={54} fill="none" stroke={LINE} strokeWidth={2.5} />
      <circle cx={190} cy={112} r={16} fill="none" stroke={LINE} strokeWidth={2.5} />
      {TEETH.map((angle) => (
        <rect
          key={angle}
          x={190 - 10}
          y={112 - 54 - 13}
          width={20}
          height={14}
          rx={3}
          fill={FILL}
          stroke={LINE}
          strokeWidth={2.5}
          transform={`rotate(${angle} 190 112)`}
        />
      ))}
      <motion.g
        animate={reduceMotion ? undefined : { y: [0, -6, 0, 1, 0], rotate: [-3, 0, 3, 0, -3] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: EASE.expoOut }}
        style={{ transformOrigin: "190px 40px" }}
      >
        <rect x={190 - 10} y={40 - 7} width={20} height={14} rx={3} fill="var(--primary)" />
      </motion.g>
    </svg>
  );
}
