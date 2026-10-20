/** Fluent motion: short, decelerating transitions without elastic feedback. */

import type { CSSProperties } from "react";

export const EASE = {
  expoOut: [0.1, 0.9, 0.2, 1] as const,
} as const;
export const DURATION = { micro: 0.12, ui: 0.18 } as const;
export const STAGGER_MS = 15;
export const ENTER_Y = 4;

/** Publish the same parameters to CSS before either desktop entry renders. */
export function applyMotionTokens(root: HTMLElement = document.documentElement) {
  const properties = {
    "--motion-duration-micro": `${DURATION.micro * 1000}ms`,
    "--motion-duration-ui": `${DURATION.ui * 1000}ms`,
    "--ease-expo-out": `cubic-bezier(${EASE.expoOut.join(", ")})`,
    "--motion-enter-y": `${ENTER_Y}px`,
    "--motion-stagger": `${STAGGER_MS}ms`,
  };
  for (const [name, value] of Object.entries(properties)) root.style.setProperty(name, value);
}

/** CSS custom property for `.stagger-item` delay (pairs with index.css) */
export function staggerStyle(index: number): CSSProperties {
  return { "--stagger-index": index } as CSSProperties;
}
