/** Huashu-style motion tokens — physics-first easing, Geist palette unchanged */

import type { CSSProperties } from "react";

export const EASE = {
  /** Primary entrance / panel — rapid start, stable stop */
  expoOut: [0.16, 1, 0.3, 1] as const,
  /** Toggle / emphasis pop */
  overshoot: [0.34, 1.56, 0.64, 1] as const,
  /** Settle / spring-like return */
  spring: [0.22, 1.2, 0.36, 1] as const,
} as const;

export const DURATION = {
  micro: 0.12,
  ui: 0.28,
  panel: 0.4,
} as const;

/** Staggered list item delay (ms) — animation-best-practices §4.3 */
export const STAGGER_MS = 30;

export const ENTER_Y = 10;

/** CSS custom property for `.stagger-item` delay (pairs with index.css) */
export function staggerStyle(index: number): CSSProperties {
  return { "--stagger-index": index } as CSSProperties;
}
