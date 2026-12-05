import { useHotkey } from "@tanstack/react-hotkeys";
import { APP_HOTKEYS, type ShortcutId } from "@/lib/shortcuts";

type ShortcutOptions = {
  enabled?: boolean;
  allowInputs?: boolean;
  allowOverlays?: boolean;
  capture?: boolean;
};

export function hasOpenShortcutOverlay() {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'),
  ).some((element) => {
    if (element.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"], [data-closed]')) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse";
  });
}

/** Callbacks claim the event only after their own action-specific guards pass. */
export function useAppShortcut(
  id: ShortcutId,
  callback: (event: KeyboardEvent) => void,
  options: ShortcutOptions = {},
) {
  useHotkey(
    APP_HOTKEYS[id],
    (event) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (!options.allowOverlays && hasOpenShortcutOverlay()) return;
      callback(event);
    },
    {
      enabled: options.enabled ?? true,
      capture: options.capture ?? false,
      ignoreInputs: !(options.allowInputs ?? false),
      preventDefault: false,
      stopPropagation: false,
      platform: "windows",
    },
  );
}
