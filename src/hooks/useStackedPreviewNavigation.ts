import { useEffect, useRef } from "react";

/** Keep preview actions and their return path visible when the detail pane stacks below results. */
export function useStackedPreviewNavigation() {
  const resultsRef = useRef<HTMLElement>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const scrollTo = (element: HTMLElement, block: ScrollLogicalPosition) => {
    element.focus({ preventScroll: true });
    element.scrollIntoView({
      block,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };

  const revealDetails = (trigger: HTMLButtonElement) => {
    triggerRef.current = trigger;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const results = resultsRef.current;
      const details = detailsRef.current;
      if (!results || !details || !trigger.isConnected || document.activeElement !== trigger) return;
      const resultBounds = results.getBoundingClientRect();
      const detailBounds = details.getBoundingClientRect();
      if (
        resultBounds.width > 0 &&
        detailBounds.width > 0 &&
        Math.abs(resultBounds.left - detailBounds.left) < 1 &&
        detailBounds.top >= resultBounds.bottom - 1
      ) {
        scrollTo(details, "start");
      }
    });
  };

  const returnToResults = () => {
    const target =
      triggerRef.current?.isConnected && !triggerRef.current.disabled ? triggerRef.current : resultsRef.current;
    if (target) scrollTo(target, "center");
  };

  return { resultsRef, detailsRef, revealDetails, returnToResults };
}
