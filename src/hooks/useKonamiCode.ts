import { hasOpenShortcutOverlay } from "@/hooks/useAppShortcut";
import { KonamiSequence } from "@/lib/konami";
import { useEffect, useRef } from "react";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest("input, textarea, select, [contenteditable=true], [role=textbox]"));
}

/** Opens a hidden feature after the Konami code; ignores typing, held keys and open overlays. */
export function useKonamiCode(onMatch: () => void, enabled = true): void {
  const matchRef = useRef(onMatch);

  useEffect(() => {
    matchRef.current = onMatch;
  }, [onMatch]);

  useEffect(() => {
    if (!enabled) return;
    const sequence = new KonamiSequence(() => matchRef.current());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (isEditableTarget(event.target)) return;
      if (hasOpenShortcutOverlay()) return;
      const code = event.code || (event.key.length === 1 ? "Key" + event.key.toUpperCase() : event.key);
      sequence.push(code);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}
