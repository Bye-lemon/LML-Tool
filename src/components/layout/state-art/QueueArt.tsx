import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

export function QueueArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      <rect
        x={232}
        y={64}
        width={76}
        height={72}
        rx={6}
        fill="none"
        stroke="color-mix(in srgb, var(--muted-foreground) 55%, transparent)"
        strokeWidth={2.5}
      />
      <line
        x1={70}
        y1={170}
        x2={320}
        y2={170}
        stroke="color-mix(in srgb, var(--muted-foreground) 55%, transparent)"
        strokeWidth={2.5}
        strokeDasharray="8 8"
        strokeLinecap="round"
      />
      <motion.circle
        cx={120}
        cy={100}
        r={7}
        fill="var(--muted-foreground)"
        opacity={0.35}
        animate={reduceMotion ? undefined : { opacity: [0.35, 0.9] }}
        transition={{ duration: 2.2, repeat: Infinity, repeatType: "mirror", ease: EASE.expoOut, delay: 0.25 }}
      />
      <motion.circle
        cx={150}
        cy={100}
        r={7}
        fill="var(--muted-foreground)"
        opacity={0.35}
        animate={reduceMotion ? undefined : { opacity: [0.35, 0.9] }}
        transition={{ duration: 2.2, repeat: Infinity, repeatType: "mirror", ease: EASE.expoOut, delay: 0.5 }}
      />
      <motion.circle
        cx={180}
        cy={100}
        r={7}
        fill="var(--primary)"
        animate={reduceMotion ? undefined : { x: [0, 12, 0] }}
        transition={{ duration: 2.2, repeat: Infinity, ease: EASE.expoOut }}
      />
    </svg>
  );
}
