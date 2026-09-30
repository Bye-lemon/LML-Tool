import { useCallback, useRef } from "react";
import { useActionFocusRecovery } from "@/hooks/useActionFocusRecovery";

/** Retain the user's navigation focus when moving to a disabled endpoint. */
export function useNavigationButtonFocus(blocked = false) {
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const directionRef = useRef<"previous" | "next">("next");
  const resolveTarget = useCallback((origin: HTMLElement) => {
    if (!origin.matches(":disabled, [aria-disabled='true']")) return origin;
    return directionRef.current === "next" ? previousRef.current : nextRef.current;
  }, []);
  const recoverFocus = useActionFocusRecovery(blocked, resolveTarget);

  const navigate = (direction: "previous" | "next", trigger: HTMLButtonElement, action: () => void) => {
    directionRef.current = direction;
    recoverFocus(trigger, action);
  };

  return { previousRef, nextRef, navigate };
}
