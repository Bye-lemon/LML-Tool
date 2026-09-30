import type { KeyboardEvent } from "react";

/** Navigate preview buttons by their displayed positions without selecting or activating an item. */
export function handlePreviewGridKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const root = event.currentTarget.closest("[data-preview-grid]");
  if (!root) return;
  const items = [...root.querySelectorAll<HTMLButtonElement>("button[data-preview-trigger]:not(:disabled)")]
    .map((button) => ({ button, bounds: button.getBoundingClientRect() }))
    .filter(({ bounds }) => bounds.width > 0 && bounds.height > 0);
  const current = items.find(({ button }) => button === event.currentTarget);
  if (!current) return;
  event.preventDefault();
  let target: HTMLButtonElement | undefined;
  if (event.key === "Home") target = items[0]?.button;
  else if (event.key === "End") target = items.at(-1)?.button;
  else {
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
    const currentX = current.bounds.left + current.bounds.width / 2;
    const currentY = current.bounds.top + current.bounds.height / 2;
    let best = Infinity;
    for (const item of items) {
      if (item === current) continue;
      const dx = item.bounds.left + item.bounds.width / 2 - currentX;
      const dy = item.bounds.top + item.bounds.height / 2 - currentY;
      const primary = (horizontal ? dx : dy) * direction;
      const cross = Math.abs(horizontal ? dy : dx);
      if (primary <= 1) continue;
      if (horizontal && Math.abs(dy) >= (current.bounds.height + item.bounds.height) / 2) continue;
      const distance = primary + cross * 4;
      if (distance < best) {
        best = distance;
        target = item.button;
      }
    }
  }
  if (!target || target === event.currentTarget) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
}
