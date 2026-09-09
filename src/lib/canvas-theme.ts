/** Canvas cannot resolve CSS var() expressions; resolve the token on its owner. */
export function canvasThemeColor(canvas: HTMLCanvasElement, token: string): string {
  return getComputedStyle(canvas).getPropertyValue(token).trim() || "CanvasText";
}
