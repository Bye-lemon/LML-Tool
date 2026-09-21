export type AccentMode = "system" | "theme";
export const APPEARANCE_CHANGED = "lml-windows-appearance-changed";
const ACCENT_KEY = "lml-windows-accent";

export function loadAccentMode(): AccentMode {
  try {
    return localStorage.getItem(ACCENT_KEY) === "theme" ? "theme" : "system";
  } catch {
    return "system";
  }
}

export function saveAccentMode(mode: AccentMode) {
  localStorage.setItem(ACCENT_KEY, mode);
  window.dispatchEvent(new Event(APPEARANCE_CHANGED));
}

type RGB = [number, number, number];
function luminance(rgb: RGB) {
  const [r, g, b] = rgb.map((value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function mix(rgb: RGB, target: number, amount: number): RGB {
  return rgb.map((value) => Math.round(value + (target - value) * amount)) as RGB;
}
function hex(rgb: RGB) {
  return `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}
function readable(rgb: RGB, dark: boolean): RGB {
  // Preserve hue while moving toward the theme's safe luminance range.
  for (let step = 0; step <= 100; step++) {
    const candidate = mix(rgb, dark ? 255 : 0, step / 100);
    const ratio = dark ? (luminance(candidate) + 0.05) / 0.05 : 1.05 / (luminance(candidate) + 0.05);
    if (ratio >= 7) return candidate;
  }
  return dark ? [255, 255, 255] : [0, 0, 0];
}

export function accentTokens(accent: string, dark: boolean): Record<string, string> {
  if (!/^#[\da-f]{6}$/i.test(accent)) return {};
  const rgb = accent
    .slice(1)
    .match(/../g)!
    .map((value) => parseInt(value, 16)) as RGB;
  const base = readable(rgb, dark);
  const foreground = dark ? "#000000" : "#ffffff";
  return {
    "--primary": hex(base),
    "--primary-foreground": foreground,
    "--primary-hover": hex(readable(mix(base, 0, 0.08), dark)),
    "--primary-pressed": hex(readable(mix(base, 0, 0.16), dark)),
    "--link": hex(readable(base, dark)),
    "--selection": hex(base),
    "--selection-text": foreground,
  };
}

export function applyAccent(accent: string | null, dark: boolean) {
  const root = document.documentElement;
  const keys = Object.keys(accentTokens("#0078d4", dark));
  keys.forEach((key) => root.style.removeProperty(key));
  if (accent) Object.entries(accentTokens(accent, dark)).forEach(([key, value]) => root.style.setProperty(key, value));
}
