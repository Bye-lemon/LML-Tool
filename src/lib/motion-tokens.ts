/** Fluent motion: short, decelerating transitions without elastic feedback. */

import type { CSSProperties } from "react";

export const EASE = {
  expoOut: [0.1, 0.9, 0.2, 1] as const,
} as const;
export const DURATION = { micro: 0.12, ui: 0.18 } as const;
export const STAGGER_MS = 15;
export const ENTER_Y = 4;

/** CSS custom property for `.stagger-item` delay (pairs with index.css) */
export function staggerStyle(index: number): CSSProperties {
  return { "--stagger-index": index } as CSSProperties;
}
