/** Color helpers used by the "three colors per page" and "blue palette" rules. */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Default Excel indexed color palette (indices 0-65). */
const INDEXED = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
  "000000",
  "FFFFFF",
];

export function parseRgb(value: string | null | undefined): Rgb | null {
  if (!value) return null;
  const hex = value.replace(/^#/, "").trim();
  if (!/^[0-9a-f]{6}$/i.test(hex) && !/^[0-9a-f]{8}$/i.test(hex)) return null;
  const start = hex.length === 8 ? 2 : 0;
  return {
    r: parseInt(hex.slice(start, start + 2), 16),
    g: parseInt(hex.slice(start + 2, start + 4), 16),
    b: parseInt(hex.slice(start + 4, start + 6), 16),
  };
}

export function indexedColor(index: number): Rgb | null {
  const hex = INDEXED[index];
  return hex ? parseRgb(hex) : null;
}

export function toHex(rgb: Rgb): string {
  return [rgb.r, rgb.g, rgb.b]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export function rgbToHsl(rgb: Rgb): { h: number; s: number; l: number } {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}

/** Near-black, near-white and gray tones are not counted as palette colors. */
export function isNeutralColor(rgb: Rgb): boolean {
  const { s, l } = rgbToHsl(rgb);
  return s <= 0.12 || l <= 0.08 || l >= 0.95;
}

export function isBlueHue(rgb: Rgb): boolean {
  const { h, s } = rgbToHsl(rgb);
  return s > 0.12 && h >= 190 && h <= 265;
}

/**
 * Resolve a DrawingML color element (srgbClr / schemeClr / sysClr / prstClr)
 * to an approximate RGB value. Theme entries come from the workbook theme.
 */
export function resolveColorNode(element: Element, theme: Rgb[]): Rgb | null {
  const local = element.localName;
  if (local === "srgbClr") return parseRgb(element.getAttribute("val"));
  if (local === "sysClr") return parseRgb(element.getAttribute("lastClr"));
  if (local === "schemeClr") {
    const index = themeIndex(element.getAttribute("val"));
    return index === null ? null : (theme[index] ?? null);
  }
  if (local === "prstClr") {
    const preset = element.getAttribute("val");
    return preset ? parseRgb(PRESET_COLORS[preset] ?? null) : null;
  }
  return null;
}

function themeIndex(name: string | null): number | null {
  if (!name) return null;
  const map: Record<string, number> = {
    dk1: 0,
    lt1: 1,
    dk2: 2,
    lt2: 3,
    accent1: 4,
    accent2: 5,
    accent3: 6,
    accent4: 7,
    accent5: 8,
    accent6: 9,
    hlink: 10,
    folHlink: 11,
    tx1: 0,
    bg1: 1,
    tx2: 2,
    bg2: 3,
  };
  return map[name] ?? null;
}

const PRESET_COLORS: Record<string, string> = {
  black: "000000",
  white: "FFFFFF",
  red: "FF0000",
  green: "008000",
  blue: "0000FF",
  yellow: "FFFF00",
  cyan: "00FFFF",
  magenta: "FF00FF",
  gray: "808080",
  grey: "808080",
  darkBlue: "00008B",
  lightBlue: "ADD8E6",
  orange: "FFA500",
};

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/** HSL (h in degrees, s and l in 0..1) to rounded sRGB. */
function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) {
    const gray = clampChannel(l * 255);
    return { r: gray, g: gray, b: gray };
  }
  const hue = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  };
  return {
    r: clampChannel(channel(hue + 1 / 3) * 255),
    g: clampChannel(channel(hue) * 255),
    b: clampChannel(channel(hue - 1 / 3) * 255),
  };
}

export interface DrawingColor {
  rgb: Rgb;
  /** Opacity in 0..1 after alpha / alphaMod / alphaOff transforms; 1 means opaque. */
  alpha: number;
}

function clampAlpha(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Resolve a DrawingML color element together with its child transforms.
 * lumMod/lumOff scale and offset HSL lightness; tint mixes toward white and
 * shade scales channels, using the percentage value (100000 = 100%).
 * alpha sets opacity, alphaMod multiplies it and alphaOff adds to it.
 * schemeClr phClr resolves against placeholder (the fill style reference color).
 */
export function resolveDrawingColorAlpha(
  element: Element,
  theme: Rgb[],
  placeholder: DrawingColor | null = null,
): DrawingColor | null {
  let rgb: Rgb | null;
  let alpha = 1;
  if (element.localName === "schemeClr" && element.getAttribute("val") === "phClr") {
    if (!placeholder) return null;
    rgb = placeholder.rgb;
    alpha = placeholder.alpha;
  } else {
    rgb = resolveColorNode(element, theme);
  }
  if (!rgb) return null;
  for (const child of Array.from(element.children)) {
    const name = child.localName;
    const value = Number(child.getAttribute("val"));
    if (!Number.isFinite(value)) continue;
    if (name === "alpha" || name === "alphaMod" || name === "alphaOff") {
      const amount = value / 100000;
      if (name === "alpha") alpha = clampAlpha(amount);
      else if (name === "alphaMod") alpha = clampAlpha(alpha * amount);
      else alpha = clampAlpha(alpha + amount);
      continue;
    }
    const ratio = Math.max(0, Math.min(1, value / 100000));
    if (name === "lumMod") {
      const hsl = rgbToHsl(rgb);
      rgb = hslToRgb(hsl.h, hsl.s, hsl.l * ratio);
    } else if (name === "lumOff") {
      const hsl = rgbToHsl(rgb);
      rgb = hslToRgb(hsl.h, hsl.s, Math.min(1, hsl.l + ratio));
    } else if (name === "tint") {
      rgb = {
        r: clampChannel(rgb.r + (255 - rgb.r) * ratio),
        g: clampChannel(rgb.g + (255 - rgb.g) * ratio),
        b: clampChannel(rgb.b + (255 - rgb.b) * ratio),
      };
    } else if (name === "shade") {
      rgb = {
        r: clampChannel(rgb.r * ratio),
        g: clampChannel(rgb.g * ratio),
        b: clampChannel(rgb.b * ratio),
      };
    }
  }
  return { rgb, alpha };
}

/** Resolve a DrawingML color element, ignoring its alpha transforms. */
export function resolveDrawingColor(element: Element, theme: Rgb[]): Rgb | null {
  return resolveDrawingColorAlpha(element, theme)?.rgb ?? null;
}

/** WCAG 2.x relative luminance of an sRGB color. */
export function relativeLuminance(rgb: Rgb): number {
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(rgb.r) + 0.7152 * linear(rgb.g) + 0.0722 * linear(rgb.b);
}

/** WCAG contrast ratio between two opaque colors, in the range 1..21. */
export function contrastRatio(first: Rgb, second: Rgb): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Convert a spreadsheet theme part into the ordered 12-color scheme. */
export function parseThemeColors(themeDoc: Document | null): Rgb[] {
  if (!themeDoc) return [];
  const scheme = themeDoc.getElementsByTagNameNS("*", "clrScheme")[0];
  if (!scheme) return [];
  return Array.from(scheme.children)
    .map((entry) => {
      const color = Array.from(entry.children)[0];
      if (!color) return null;
      if (color.localName === "srgbClr") return parseRgb(color.getAttribute("val"));
      if (color.localName === "sysClr") return parseRgb(color.getAttribute("lastClr"));
      return null;
    })
    .map((color) => color ?? { r: 0, g: 0, b: 0 });
}
