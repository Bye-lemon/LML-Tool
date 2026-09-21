import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { DURATION, EASE, ENTER_Y } from "@/lib/motion-tokens";

interface PageTransitionProps {
  children: ReactNode;
}

export function PageTransition({ children }: PageTransitionProps) {
  const location = useLocation();
  const reduceMotion = useWindowsReducedMotion();

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        initial={reduceMotion ? false : { opacity: 0, y: ENTER_Y }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: -2 }}
        transition={{
          duration: reduceMotion ? 0 : DURATION.ui,
          ease: EASE.expoOut,
        }}
        className="h-full min-h-0 min-w-0 flex-1"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
