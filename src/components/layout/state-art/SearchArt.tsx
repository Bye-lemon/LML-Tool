import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

export function SearchArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      <motion.g
        initial={{ x: 0, y: -4 }}
        animate={
          reduceMotion
            ? undefined
            : {
                x: [0, 2.83, 4, 2.83, 0, -2.83, -4, -2.83, 0],
                y: [-4, -2.83, 0, 2.83, 4, 2.83, 0, -2.83, -4],
              }
        }
        transition={{ duration: 5, repeat: Infinity, ease: "linear" }}
      >
        <circle
          cx={170}
          cy={86}
          r={40}
          fill="none"
          stroke="color-mix(in srgb, var(--muted-foreground) 55%, transparent)"
          strokeWidth={3}
        />
        <line
          x1={199}
          y1={115}
          x2={222}
          y2={138}
          stroke="color-mix(in srgb, var(--muted-foreground) 55%, transparent)"
          strokeWidth={5}
          strokeLinecap="round"
        />
        <rect x={150} y={68} width={40} height={6} rx={3} fill="var(--muted-foreground)" opacity={0.35} />
        <rect x={150} y={82} width={28} height={6} rx={3} fill="var(--muted-foreground)" opacity={0.35} />
        <rect x={150} y={96} width={34} height={6} rx={3} fill="var(--muted-foreground)" opacity={0.35} />
        <motion.rect
          x={155}
          y={83}
          width={18}
          height={4}
          rx={2}
          fill="var(--primary)"
          opacity={0.2}
          animate={reduceMotion ? undefined : { opacity: [0.2, 0.7] }}
          transition={{ duration: 2.6, repeat: Infinity, repeatType: "mirror", ease: EASE.expoOut }}
        />
      </motion.g>
    </svg>
  );
}
