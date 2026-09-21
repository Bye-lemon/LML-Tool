import { useSyncExternalStore } from "react";
import { useReducedMotion } from "motion/react";

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-windows-reduced-motion"],
  });
  return () => observer.disconnect();
}

/** WebView media queries and the native Windows preference can change independently. */
export function useWindowsReducedMotion() {
  const browserReduced = useReducedMotion();
  const windowsReduced = useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.windowsReducedMotion === "true",
    () => false,
  );
  return browserReduced || windowsReduced;
}
