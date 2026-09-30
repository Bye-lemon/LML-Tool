import { useCallback, useEffect, useRef } from "react";

const initiatingControl = (origin: HTMLElement) => origin;
const unavailableRegion = "[inert], [hidden], [aria-hidden='true']";

/** Recover the initiating control after a temporary busy state without overriding later user focus. */
export function useActionFocusRecovery(
  blocked = false,
  resolveTarget: (origin: HTMLElement) => HTMLElement | null = initiatingControl,
) {
  const pending = useRef<HTMLElement | null>(null);
  const frame = useRef<number | null>(null);
  const cancelFrame = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  const restore = useCallback(() => {
    frame.current = null;
    const origin = pending.current;
    if (blocked || !origin) return;
    if (!origin.isConnected || origin.closest(unavailableRegion)) {
      pending.current = null;
      return;
    }
    if (document.activeElement !== origin && document.activeElement !== document.body) {
      pending.current = null;
      return;
    }
    const target = resolveTarget(origin);
    if (
      !target ||
      !target.isConnected ||
      target.closest(unavailableRegion) ||
      target.matches(":disabled, [aria-disabled='true']")
    )
      return;
    // An action can enter its busy state from a later Effect. If focus has not
    // been lost yet, keep the request for that subsequent disabled interval.
    if (document.activeElement === target) return;
    pending.current = null;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
  }, [blocked, resolveTarget]);
  const schedule = useCallback(() => {
    cancelFrame();
    const origin = pending.current;
    if (origin && (!origin.isConnected || origin.closest(unavailableRegion))) pending.current = null;
    if (!blocked && pending.current) frame.current = requestAnimationFrame(restore);
  }, [blocked, cancelFrame, restore]);

  useEffect(() => {
    schedule();
    return cancelFrame;
  }, [schedule, cancelFrame]);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (event.target !== pending.current && event.target !== document.body) {
        pending.current = null;
        cancelFrame();
      }
    };
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("focusin", onFocus);
      pending.current = null;
      cancelFrame();
    };
  }, [cancelFrame]);

  const perform = (target: HTMLElement | null, action: () => void) => {
    cancelFrame();
    const active = document.activeElement;
    if (target && active === target) pending.current = target;
    else if (active !== document.body) pending.current = null;
    // Disabling an input can blur it before React updates its handlers. A second
    // commit from that blur must not erase the original focus request.
    action();
    schedule();
  };
  return perform;
}
