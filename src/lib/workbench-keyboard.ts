const REGION = "[data-focus-region]";
const FOCUSABLE = 'button,a[href],input,textarea,select,[tabindex="0"],[contenteditable="true"]';

export function isVisible(element: HTMLElement) {
  return (
    !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
    getComputedStyle(element).visibility !== "hidden" &&
    getComputedStyle(element).visibility !== "collapse" &&
    element.getClientRects().length > 0
  );
}

export function handleWorkbenchKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.metaKey) return;
  // Modal/menu focus management belongs to the component that opened it.
  if (
    Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'),
    ).some(isVisible)
  )
    return;
  const active = document.activeElement as HTMLElement | null;
  if (event.key === "F6" && !event.ctrlKey) {
    const regions = Array.from(document.querySelectorAll<HTMLElement>(REGION)).filter(isVisible);
    if (!regions.length) return;
    const current = active?.closest(REGION);
    const index = regions.findIndex((region) => region === current);
    const next =
      index < 0
        ? event.shiftKey
          ? regions.length - 1
          : 0
        : (index + (event.shiftKey ? -1 : 1) + regions.length) % regions.length;
    const region = regions[next];
    const target = Array.from(region.querySelectorAll<HTMLElement>(FOCUSABLE)).find(
      (element) =>
        element.closest(REGION) === region &&
        !element.matches(':disabled,[aria-disabled="true"],input[type="hidden"]') &&
        isVisible(element),
    );
    (target ?? region).focus();
    event.preventDefault();
    return;
  }
  if (!event.ctrlKey || event.shiftKey || !["o", "s"].includes(event.key.toLowerCase())) return;
  const command = event.key.toLowerCase() === "o" ? "open" : "save";
  const candidates = Array.from(
    document.querySelectorAll<HTMLButtonElement>(`#main-content button[data-workbench-command="${command}"]`),
  ).filter((button) => !button.matches(':disabled,[aria-disabled="true"]') && isVisible(button));
  const region = active?.closest(REGION);
  const local = candidates.filter((button) => region?.contains(button));
  const available = local.length ? local : candidates;
  // Multiple importers need an explicit focus choice; never choose an arbitrary file target.
  if (available.length !== 1) return;
  event.preventDefault();
  available[0].click();
}
