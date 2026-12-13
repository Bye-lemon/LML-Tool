import { motion } from "motion/react";
import type { TargetAndTransition } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

const BARS = [
  { x: 110, y: 70, width: 160 },
  { x: 110, y: 94, width: 120 },
  { x: 110, y: 118, width: 140 },
];

/** motion's public types only expose attrX/attrY; attrCx writes the cx attribute. */
const DOT_ANIMATION = { attrCx: [110, 270, 110] } as unknown as TargetAndTransition;

export function LoadingArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      {BARS.map((bar, index) => (
        <motion.rect
          key={bar.y}
          x={bar.x}
          y={bar.y}
          width={bar.width}
          height={12}
          rx={6}
          fill="var(--border)"
          opacity={0.45}
          animate={reduceMotion ? undefined : { opacity: [0.45, 0.9] }}
          transition={{
            duration: 1.2,
            repeat: Infinity,
            repeatType: "mirror",
            ease: EASE.expoOut,
            delay: index * 0.15,
          }}
        />
      ))}
      <motion.circle
        cx={110}
        cy={152}
        r={4}
        fill="var(--primary)"
        animate={reduceMotion ? undefined : DOT_ANIMATION}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
      />
    </svg>
  );
}
