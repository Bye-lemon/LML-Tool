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
