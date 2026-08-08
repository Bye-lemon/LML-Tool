import { Children, type CSSProperties, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { DURATION, EASE, ENTER_Y, STAGGER_MS } from "@/lib/motion-tokens";

interface PageEnterProps {
  children: ReactNode;
  className?: string;
}

export function PageEnter({ children, className }: PageEnterProps) {
  const reduceMotion = useReducedMotion();

  if (reduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: ENTER_Y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.ui, ease: EASE.expoOut }}
    >
      {children}
    </motion.div>
  );
}

interface FadeInProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

export function FadeIn({ children, className, delay = 0 }: FadeInProps) {
  const reduceMotion = useReducedMotion();

  if (reduceMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: DURATION.micro * 1.5, ease: EASE.expoOut, delay: delay / 1000 }}
    >
      {children}
    </motion.div>
  );
}

interface StaggerListProps {
  children: ReactNode;
  className?: string;
  itemClassName?: string;
  staggerMs?: number;
}

export function StaggerList({ children, className, itemClassName, staggerMs = STAGGER_MS }: StaggerListProps) {
  const reduceMotion = useReducedMotion();
  const items = Children.toArray(children);

  if (reduceMotion) {
    return <div className={className}>{items}</div>;
  }

  return (
    <motion.div
      className={className}
      initial="hidden"
      animate="visible"
      variants={{
        visible: { transition: { staggerChildren: staggerMs / 1000 } },
      }}
    >
      {items.map((child, index) => (
        <motion.div
          key={index}
          className={itemClassName}
          variants={{
            hidden: { opacity: 0, y: ENTER_Y },
            visible: {
              opacity: 1,
              y: 0,
              transition: { duration: DURATION.ui, ease: EASE.expoOut },
            },
          }}
        >
          {child}
        </motion.div>
      ))}
    </motion.div>
  );
}

/** CSS fallback stagger for non-motion contexts */
export function StaggerListCss({ children, className, itemClassName, staggerMs = STAGGER_MS }: StaggerListProps) {
  return (
    <div className={className}>
      {Children.map(children, (child, index) => (
        <div
          key={index}
          className={cn("animate-fade-in-up motion-reduce:animate-none", itemClassName)}
          style={{ animationDelay: `${index * staggerMs}ms`, animationFillMode: "both" } as CSSProperties}
        >
          {child}
        </div>
      ))}
    </div>
  );
}

interface LoadingOverlayProps {
  show: boolean;
  label?: string;
  className?: string;
}

export function LoadingOverlay({ show, label = "加载中…", className }: LoadingOverlayProps) {
  const reduceMotion = useReducedMotion();

  if (!show) return null;

  if (reduceMotion) {
    return (
      <div
        className={cn(
          "bg-background/65 absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] backdrop-blur-[1.5px]",
          className,
        )}
        aria-hidden
      >
        <Spinner size="md" label={label} />
      </div>
    );
  }

  return (
    <motion.div
      className={cn(
        "bg-background/65 absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] backdrop-blur-[1.5px]",
        className,
      )}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: DURATION.micro, ease: EASE.expoOut }}
      aria-hidden
    >
      <Spinner size="md" label={label} />
    </motion.div>
  );
}
