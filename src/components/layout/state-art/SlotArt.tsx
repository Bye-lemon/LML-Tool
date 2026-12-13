import { motion } from "motion/react";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { EASE } from "@/lib/motion-tokens";
import { cn } from "@/lib/utils";

export function SlotArt({ className }: { className?: string }) {
  const reduceMotion = useWindowsReducedMotion();

  return (
    <svg viewBox="0 0 380 200" role="presentation" aria-hidden={true} className={cn("h-auto w-[240px]", className)}>
      <rect
        x={44}
        y={88}
        width={292}
        height={52}
        rx={12}
        fill="none"
        stroke="color-mix(in srgb, var(--muted-foreground) 55%, transparent)"
        strokeWidth={2.5}
        strokeDasharray="9 8"
        strokeLinecap="round"
      />
      <rect
        x={44}
        y={152}
        width={292}
        height={40}
        rx={10}
        fill="none"
        stroke="color-mix(in srgb, var(--muted-foreground) 55%, transparent)"
        strokeWidth={2.5}
        strokeDasharray="9 8"
        strokeLinecap="round"
      />
      <motion.rect
        x={44}
        y={88}
        width={292}
        height={52}
        rx={12}
        fill="none"
        stroke="var(--primary)"
        strokeWidth={2.5}
        strokeDasharray="9 8"
        strokeLinecap="round"
        opacity={0}
        animate={reduceMotion ? undefined : { opacity: [0, 0.6, 0] }}
        transition={{
          duration: 0.8,
          repeat: Infinity,
          repeatDelay: 2.4,
          ease: EASE.expoOut,
        }}
      />
      <motion.rect
        x={126}
        y={102}
        width={2.5}
        height={20}
        rx={1.2}
        fill="var(--muted-foreground)"
        animate={reduceMotion ? undefined : { opacity: [1, 0.2] }}
        transition={{
          duration: 0.53,
          repeat: Infinity,
          repeatType: "mirror",
          ease: EASE.expoOut,
        }}
      />
      <motion.g
        animate={reduceMotion ? undefined : { y: [0, 13, 0] }}
        transition={{
          duration: 0.8,
          repeat: Infinity,
          repeatDelay: 2.4,
          ease: EASE.expoOut,
        }}
      >
        <motion.g
          animate={reduceMotion ? undefined : { y: [0, -3, 0, 3, 0] }}
          transition={{
            duration: 1.7,
            repeat: Infinity,
            ease: EASE.expoOut,
          }}
        >
          <rect x={167} y={40} width={46} height={46} rx={12} fill="var(--primary)" />
          <rect x={177} y={55} width={26} height={6} rx={3} fill="var(--primary-foreground)" />
          <rect x={177} y={65} width={15} height={6} rx={3} fill="var(--primary-foreground)" opacity={0.55} />
        </motion.g>
      </motion.g>
    </svg>
  );
}
