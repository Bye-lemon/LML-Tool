/** Turns the live app DOM into a replayable blueprint for the swarm rebuild. */

export interface SwarmRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SwarmColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface SwarmClip {
  rect: SwarmRect;
  radius: number;
}

export type SwarmCorners = [number, number, number, number];

export interface SwarmGradientStop {
  at: number;
  color: SwarmColor;
}

export interface SwarmGradient {
  /** CSS angle: 0deg points up, 90deg points right. */
  angle: number;
  stops: SwarmGradientStop[];
}

export interface SwarmShadow {
  color: SwarmColor;
  blur: number;
  offsetX: number;
  offsetY: number;
}

export interface SwarmInsetShadow {
  color: SwarmColor;
  blur: number;
  offsetX: number;
  offsetY: number;
  spread: number;
}

interface SwarmLayerBase {
  id: number;
  /** Nearest painted ancestor layer; the build unlocks children after it. */
  parent: number | null;
  depth: number;
  rect: SwarmRect;
  clip: SwarmClip | null;
  /** Normalized 0/90/180/270 CSS rotation; 90° is only painted on square boxes. */
  rotation: number;
}

export interface SwarmBoxLayer extends SwarmLayerBase {
  kind: "box";
  alpha: number;
  fill: SwarmColor | null;
  gradient: SwarmGradient | null;
  border: { color: SwarmColor; sides: SwarmCorners } | null;
  radius: SwarmCorners;
  shadow: SwarmShadow | null;
  insets: SwarmInsetShadow[];
  image: CanvasImageSource | null;
  imageFit: "fill" | "cover" | "contain";
}

export interface SwarmTextLayer extends SwarmLayerBase {
  kind: "text";
  text: string;
  font: string;
  color: SwarmColor;
  alpha: number;
  align: CanvasTextAlign;
  baseline: CanvasTextBaseline;
  letterSpacing: number;
  lines: SwarmRect[];
  underline: SwarmColor | null;
  /** Glyphs are centered in their own box and never wrapped. */
  glyph: boolean;
  ellipsis: boolean;
}

export interface SwarmMediaLayer extends SwarmLayerBase {
  kind: "media";
  source: CanvasImageSource | null;
  fit: "fill" | "cover" | "contain";
  radius: number;
  alpha: number;
}

export interface SwarmLineLayer extends SwarmLayerBase {
  kind: "line";
  color: SwarmColor;
  thickness: number;
  alpha: number;
}

export type SwarmLayer = SwarmBoxLayer | SwarmTextLayer | SwarmMediaLayer | SwarmLineLayer;

export interface SwarmBlueprint {
  width: number;
  height: number;
  background: SwarmColor;
  theme: "light" | "dark";
  /** Where the intro swarm orbits: the title bar app icon. */
  orbit: { x: number; y: number };
  layers: SwarmLayer[];
  builtAt: number;
}

export const MAX_SWARM_LAYERS = 1600;

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "META", "TITLE", "HEAD", "NOSCRIPT", "TEMPLATE", "BR"]);
const LINE_EPSILON = 1.5;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function splitTopLevel(value: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === separator && depth === 0) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function channel(token: string): number {
  const value = parseFloat(token);
  if (!Number.isFinite(value)) return 0;
  return clamp(token.endsWith("%") ? (value * 255) / 100 : value, 0, 255);
}

function alphaChannel(token: string | undefined): number {
  if (token === undefined) return 1;
  const value = parseFloat(token);
  if (!Number.isFinite(value)) return 1;
  return clamp(token.endsWith("%") ? value / 100 : value, 0, 1);
}

export function parseCssColor(input: string | null | undefined): SwarmColor | null {
  if (!input) return null;
  const value = input.trim().toLowerCase();
  if (!value) return null;
  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const fn = /^rgba?\(([^)]*)\)$/.exec(value);
  if (fn) {
    const body = fn[1];
    const [colors, alpha] = body.split("/");
    const tokens = colors
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    if (tokens.length < 3) return null;
    return {
      r: channel(tokens[0]),
      g: channel(tokens[1]),
      b: channel(tokens[2]),
      a: alphaChannel(alpha ?? tokens[3]),
    };
  }
  const hex = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hex) {
    const digits = hex[1];
    if (![3, 4, 6, 8].includes(digits.length)) return null;
    const step = digits.length <= 4 ? 1 : 2;
    const read = (index: number) => {
      const chunk = digits.slice(index * step, index * step + step);
      return parseInt(step === 1 ? chunk + chunk : chunk, 16);
    };
    return { r: read(0), g: read(1), b: read(2), a: digits.length === 4 || digits.length === 8 ? read(3) / 255 : 1 };
  }
  return null;
}

export function colorToCss(color: SwarmColor, alpha = color.a): string {
  return (
    "rgba(" +
    Math.round(color.r) +
    ", " +
    Math.round(color.g) +
    ", " +
    Math.round(color.b) +
    ", " +
    clamp(alpha, 0, 1) +
    ")"
  );
}

export function blendColors(top: SwarmColor, bottom: SwarmColor): SwarmColor {
  const alpha = top.a + bottom.a * (1 - top.a);
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (upper: number, lower: number) => (upper * top.a + lower * bottom.a * (1 - top.a)) / alpha;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: alpha };
}

const DIRECTION_ANGLES: Record<string, number> = {
  "to top": 0,
  "to right": 90,
  "to bottom": 180,
  "to left": 270,
  "to top right": 45,
  "to right top": 45,
  "to bottom right": 135,
  "to right bottom": 135,
  "to bottom left": 225,
  "to left bottom": 225,
  "to top left": 315,
  "to left top": 315,
};

export function parseLinearGradient(input: string | null | undefined): SwarmGradient | null {
  if (!input) return null;
  const value = input.trim();
  if (!value.toLowerCase().startsWith("linear-gradient(") || !value.endsWith(")")) return null;
  const body = value.slice(value.indexOf("(") + 1, -1);
  const parts = splitTopLevel(body, ",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  let angle = 180;
  let index = 0;
  const head = parts[0].toLowerCase();
  if (head.endsWith("deg")) {
    angle = parseFloat(head);
    index = 1;
  } else if (head.endsWith("turn")) {
    angle = parseFloat(head) * 360;
    index = 1;
  } else if (head.endsWith("rad")) {
    angle = (parseFloat(head) * 180) / Math.PI;
    index = 1;
  } else if (DIRECTION_ANGLES[head] !== undefined) {
    angle = DIRECTION_ANGLES[head];
    index = 1;
  }
  if (!Number.isFinite(angle)) return null;
  const stops: SwarmGradientStop[] = [];
  for (const part of parts.slice(index)) {
    const position = /\s+(-?[\d.]+)%\s*$/.exec(part);
    const color = parseCssColor((position ? part.slice(0, position.index) : part).trim());
    if (!color) return null;
    stops.push({ at: position ? clamp(parseFloat(position[1]) / 100, 0, 1) : Number.NaN, color });
  }
  if (stops.length < 2) return null;
  for (let pass = 0; pass < 3; pass += 1) {
    if (Number.isNaN(stops[0].at)) stops[0].at = 0;
    if (Number.isNaN(stops[stops.length - 1].at)) stops[stops.length - 1].at = 1;
    for (let i = 1; i < stops.length - 1; i += 1) {
      if (Number.isNaN(stops[i].at)) stops[i].at = (stops[i - 1].at + stops[i + 1].at) / 2;
    }
  }
  return { angle, stops: stops.sort((a, b) => a.at - b.at) };
}

export function parseLength(value: string | null | undefined, fallback = 0): number {
  if (!value) return fallback;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const normalized = ((Math.round(degrees) % 360) + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

/** Reads the standalone CSS rotate property, e.g. Tailwind's rotate-180. */
export function rotationFromAngle(value: string | null | undefined): number {
  if (!value) return 0;
  const match = /^(?:[xyz]\s+)?(-?[\d.]+)(deg|rad|grad|turn)$/i.exec(value.trim());
  if (!match) return 0;
  const amount = parseFloat(match[1]);
  if (!Number.isFinite(amount)) return 0;
  switch (match[2].toLowerCase()) {
    case "rad":
      return normalizeRotation((amount * 180) / Math.PI);
    case "grad":
      return normalizeRotation(amount * 0.9);
    case "turn":
      return normalizeRotation(amount * 360);
    default:
      return normalizeRotation(amount);
  }
}

/** Reads rotate transforms; mirror and non-uniform scale are left to the AABB. */
export function rotationFromMatrix(transform: string | null | undefined): number {
  if (!transform || transform === "none") return 0;
  const match = /^matrix\(([^)]+)\)$/.exec(transform.trim());
  if (!match) return 0;
  const values = match[1].split(",").map((token) => parseFloat(token));
  if (values.length < 6 || values.some((number) => !Number.isFinite(number))) return 0;
  const [a, b, c, d] = values;
  const scaleX = Math.hypot(a, b);
  const scaleY = Math.hypot(c, d);
  if (Math.abs(scaleX - 1) > 0.02 || Math.abs(scaleY - 1) > 0.02) return 0;
  if (Math.abs(a * c + b * d) > 0.02) return 0;
  if (a * d - b * c < 0) return 0;
  return normalizeRotation((Math.atan2(b, a) * 180) / Math.PI);
}

export function rotationFromStyle(style: CSSStyleDeclaration): number {
  const standalone = rotationFromAngle(style.getPropertyValue("rotate"));
  if (standalone !== 0) return standalone;
  return rotationFromMatrix(style.transform);
}

/** Secrets never reach the rebuild canvas verbatim, not even their length. */
export function maskSwarmFieldValue(value: string, secret: boolean): string {
  if (!secret || !value) return value;
  return "•".repeat(8);
}

export function decodeCssString(raw: string | null | undefined): string {
  let value = (raw ?? "").trim();
  if (!value || value === "none" || value === "normal") return "";
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  return value
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (_match, hex: string) => {
      const code = parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/\\(.)/g, "$1");
}

export function normalizeTextNode(value: string, whiteSpace: string): string {
  const collapsed = whiteSpace.startsWith("pre") ? value.replace(/\r\n?/g, "\n") : value.replace(/[\t\n\r ]+/g, " ");
  return collapsed.trim().length === 0 ? "" : collapsed;
}

function applyTextTransform(value: string, transform: string): string {
  if (transform === "uppercase") return value.toUpperCase();
  if (transform === "lowercase") return value.toLowerCase();
  if (transform === "capitalize")
    return value.replace(/(^|\s)(\S)/g, (_match, lead: string, char: string) => lead + char.toUpperCase());
  return value;
}

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

export function tokenizeText(text: string): string[] {
  const tokens: string[] = [];
  for (const chunk of text.split(/(\s+)/)) {
    if (!chunk) continue;
    if (/^\s+$/.test(chunk)) {
      if (tokens.length > 0) tokens[tokens.length - 1] += " ";
      continue;
    }
    if (CJK.test(chunk)) {
      for (const char of chunk) tokens.push(char);
    } else {
      tokens.push(chunk);
    }
  }
  return tokens;
}

export type SwarmMeasure = (text: string) => number;

export function layoutTextLines(text: string, widths: readonly number[], measure: SwarmMeasure): string[] {
  if (widths.length === 0) return [];
  const tokens = tokenizeText(text);
  const lines: string[] = [];
  let index = 0;
  for (const rawWidth of widths) {
    const limit = Math.max(6, rawWidth);
    let line = "";
    while (index < tokens.length) {
      const token = tokens[index];
      if (!line && token.trim() === "") {
        index += 1;
        continue;
      }
      if (!line && measure(token.trimEnd()) > limit) {
        let part = "";
        let offset = 0;
        while (offset < token.length) {
          const next = part + token[offset];
          if (part && measure(next.trimEnd()) > limit) break;
          part = next;
          offset += 1;
        }
        tokens[index] = token.slice(offset);
        if (!tokens[index]) index += 1;
        line = part;
        break;
      }
      const candidate = line + token;
      if (measure(candidate.trimEnd()) > limit) break;
      line = candidate;
      index += 1;
    }
    lines.push(line.trimEnd());
    if (index >= tokens.length && lines.length === widths.length) break;
  }
  while (lines.length < widths.length) lines.push("");
  return lines;
}

interface PendingImage {
  load: () => Promise<CanvasImageSource | null>;
  assign: (source: CanvasImageSource | null) => void;
}

function inlineSvgStyles(source: Element, target: Element, depth: number): void {
  if (depth > 12) return;
  const style = window.getComputedStyle(source);
  const declarations: string[] = [];
  for (const property of ["color", "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "opacity"]) {
    const value = style.getPropertyValue(property);
    if (value) declarations.push(property + ":" + value);
  }
  if (declarations.length > 0) {
    target.setAttribute("style", (target.getAttribute("style") ?? "") + declarations.join(";"));
  }
  const sourceChildren = source.children;
  const targetChildren = target.children;
  const count = Math.min(sourceChildren.length, targetChildren.length);
  for (let index = 0; index < count; index += 1)
    inlineSvgStyles(sourceChildren[index], targetChildren[index], depth + 1);
}

function svgDataUrl(element: SVGSVGElement, rect: SwarmRect): string | null {
  const clone = element.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(Math.max(1, Math.round(rect.w))));
  clone.setAttribute("height", String(Math.max(1, Math.round(rect.h))));
  inlineSvgStyles(element, clone, 0);
  const xml = new XMLSerializer().serializeToString(clone);
  if (xml.length > 240_000) return null;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
}

function loadImageSource(url: string, timeoutMs = 800): Promise<CanvasImageSource | null> {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const image = new Image();
    let settled = false;
    const finish = (value: CanvasImageSource | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    image.decoding = "async";
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = url;
  });
}

function mediaSource(element: Element): CanvasImageSource | null {
  if (element instanceof HTMLCanvasElement) return element.width > 0 && element.height > 0 ? element : null;
  if (element instanceof HTMLVideoElement) return element.readyState >= 2 ? element : null;
  if (element instanceof HTMLImageElement) return element.complete && element.naturalWidth > 0 ? element : null;
  return null;
}

function borderRadiusOf(style: CSSStyleDeclaration, rect: SwarmRect): SwarmCorners {
  const resolve = (value: string, axis: number) => {
    const parsed = parseFloat(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return value.trim().endsWith("%") ? (parsed / 100) * axis : parsed;
  };
  const limit = Math.min(rect.w, rect.h) / 2;
  return [
    Math.min(limit, resolve(style.borderTopLeftRadius, rect.w)),
    Math.min(limit, resolve(style.borderTopRightRadius, rect.w)),
    Math.min(limit, resolve(style.borderBottomRightRadius, rect.w)),
    Math.min(limit, resolve(style.borderBottomLeftRadius, rect.w)),
  ];
}

function parseShadow(style: CSSStyleDeclaration): SwarmShadow | null {
  const value = style.boxShadow;
  if (!value || value === "none") return null;
  for (const part of splitTopLevel(value, ",")) {
    const text = part.trim();
    if (!text || text.includes("inset")) continue;
    const colorMatch = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(text);
    if (!colorMatch) continue;
    const color = parseCssColor(colorMatch[1]);
    if (!color || color.a <= 0.01) continue;
    const lengths = text
      .replace(colorMatch[0], " ")
      .trim()
      .split(/\s+/)
      .map((token) => parseFloat(token))
      .filter((number) => Number.isFinite(number));
    if (lengths.length < 2) continue;
    const blur = clamp(lengths[2] ?? 0, 0, 32);
    const offsetX = clamp(lengths[0] ?? 0, -24, 24);
    const offsetY = clamp(lengths[1] ?? 0, -24, 24);
    if (blur < 2 && Math.abs(offsetY) < 1) continue;
    return { color, blur, offsetX, offsetY };
  }
  return null;
}

/** Active tabs and focus rings paint with inset shadows; keep the crisp flat ones. */
function parseInsetShadows(style: CSSStyleDeclaration): SwarmInsetShadow[] {
  const value = style.boxShadow;
  if (!value || value === "none") return [];
  const shadows: SwarmInsetShadow[] = [];
  for (const part of splitTopLevel(value, ",")) {
    const text = part.trim();
    if (!text.includes("inset")) continue;
    const colorMatch = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(text);
    if (!colorMatch) continue;
    const color = parseCssColor(colorMatch[1]);
    if (!color || color.a <= 0.01) continue;
    const lengths = text
      .replace(colorMatch[0], " ")
      .replace("inset", " ")
      .trim()
      .split(/\s+/)
      .map((token) => parseFloat(token))
      .filter((number) => Number.isFinite(number));
    const blur = clamp(lengths[2] ?? 0, 0, 32);
    if (blur > 1) continue;
    const offsetX = clamp(lengths[0] ?? 0, -24, 24);
    const offsetY = clamp(lengths[1] ?? 0, -24, 24);
    const spread = clamp(lengths[3] ?? 0, 0, 24);
    if (spread < 0.5 && Math.abs(offsetX) < 0.5 && Math.abs(offsetY) < 0.5) continue;
    shadows.push({ color, blur, offsetX, offsetY, spread });
  }
  return shadows;
}

function fontString(style: CSSStyleDeclaration): string {
  const italic = style.fontStyle === "italic" || style.fontStyle === "oblique" ? "italic " : "";
  return (
    italic + (style.fontWeight || "400") + " " + (style.fontSize || "14px") + " " + (style.fontFamily || "sans-serif")
  );
}

function intersects(a: SwarmRect, b: SwarmRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function rectOf(element: Element): SwarmRect {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
}

function maxRadius(corners: SwarmCorners): number {
  return Math.max(...corners);
}

function gradientOf(style: CSSStyleDeclaration): SwarmGradient | null {
  const image = style.backgroundImage;
  if (!image || !image.includes("linear-gradient(")) return null;
  return parseLinearGradient(image);
}

function firstBackgroundUrl(style: CSSStyleDeclaration): string | null {
  const image = style.backgroundImage;
  if (!image || image === "none") return null;
  const match = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/.exec(image);
  return match ? (match[1] ?? match[2] ?? match[3] ?? null) : null;
}

function readGlyph(element: Element, style: CSSStyleDeclaration): string {
  const custom = decodeCssString(style.getPropertyValue("--fluent-glyph"));
  if (custom) return custom;
  return decodeCssString(window.getComputedStyle(element, "::before").content);
}

function resolveBackground(root: HTMLElement, theme: "light" | "dark"): SwarmColor {
  let result: SwarmColor = theme === "dark" ? { r: 39, g: 39, b: 39, a: 1 } : { r: 249, g: 249, b: 249, a: 1 };
  const surfaces: Array<Element | null> = [
    document.documentElement,
    document.body,
    root,
    root.querySelector(".app-shell"),
  ];
  for (const surface of surfaces) {
    if (!surface) continue;
    const color = parseCssColor(window.getComputedStyle(surface).backgroundColor);
    if (color && color.a > 0.001) result = blendColors(color, result);
  }
  return result;
}

function resolveOrbit(root: HTMLElement, width: number, height: number): { x: number; y: number } {
  const icon = root.querySelector("header img");
  if (icon) {
    const rect = icon.getBoundingClientRect();
    if (rect.width > 0) {
      return {
        x: Math.max(92, rect.left + rect.width / 2),
        y: Math.max(78, rect.top + rect.height / 2),
      };
    }
  }
  return { x: width * 0.5, y: Math.min(96, height * 0.12) };
}

export interface CaptureOptions {
  root?: HTMLElement;
}

export async function captureSwarmBlueprint(options: CaptureOptions = {}): Promise<SwarmBlueprint> {
  const root = options.root ?? document.body;
  await document.fonts.ready.catch(() => undefined);
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

  const width = Math.max(1, Math.round(window.innerWidth));
  const height = Math.max(1, Math.round(window.innerHeight));
  const rootOrigin = root.getBoundingClientRect();
  const theme: "light" | "dark" =
    document.documentElement.classList.contains("dark") ||
    window.getComputedStyle(document.documentElement).colorScheme.includes("dark")
      ? "dark"
      : "light";
  const layers: SwarmLayer[] = [];
  const pending: PendingImage[] = [];
  let nextId = 0;

  const pushLayer = <T extends SwarmLayer>(layer: Omit<T, "id">): number | null => {
    if (layers.length >= MAX_SWARM_LAYERS) return null;
    const id = nextId;
    nextId += 1;
    layers.push({ ...layer, id } as unknown as SwarmLayer);
    return id;
  };

  const toLocal = (rect: SwarmRect): SwarmRect => ({
    x: rect.x - rootOrigin.left,
    y: rect.y - rootOrigin.top,
    w: rect.w,
    h: rect.h,
  });

  const visitText = (
    node: Text,
    style: CSSStyleDeclaration,
    parent: number | null,
    depth: number,
    alpha: number,
    clip: SwarmClip | null,
    rotation: number,
  ) => {
    const whiteSpace = style.whiteSpace || "normal";
    const text = applyTextTransform(normalizeTextNode(node.data, whiteSpace), style.textTransform);
    if (!text.trim() || text.length > 4000) return;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, node.length);
    const rects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 0.5 && rect.height > 0.5)
      .map((rect) => ({ x: rect.left - rootOrigin.left, y: rect.top - rootOrigin.top, w: rect.width, h: rect.height }));
    if (rects.length === 0) return;
    const visible = clip ? rects.filter((rect) => intersects(rect, clip.rect)) : rects;
    if (visible.length === 0) return;
    const color = parseCssColor(style.color) ?? { r: 0, g: 0, b: 0, a: 1 };
    const decoration = style.textDecorationLine || "";
    const underlineColor = decoration.includes("underline")
      ? (parseCssColor(style.textDecorationColor) ?? color)
      : null;
    pushLayer<SwarmTextLayer>({
      kind: "text",
      parent,
      depth,
      rect: {
        x: visible[0].x,
        y: visible[0].y,
        w: Math.max(...visible.map((rect) => rect.w)),
        h: Math.max(...visible.map((rect) => rect.h)),
      },
      clip,
      rotation,
      text,
      font: fontString(style),
      color,
      alpha,
      align: "left",
      baseline: "alphabetic",
      letterSpacing: style.letterSpacing === "normal" ? 0 : parseLength(style.letterSpacing),
      lines: visible,
      underline: underlineColor,
      glyph: false,
      ellipsis: style.textOverflow === "ellipsis",
    });
  };

  const visitGlyph = (
    element: Element,
    style: CSSStyleDeclaration,
    rect: SwarmRect,
    parent: number | null,
    depth: number,
    alpha: number,
    clip: SwarmClip | null,
    rotation: number,
  ) => {
    if (!element.classList.contains("fluent-icon")) return;
    const glyph = readGlyph(element, style);
    if (!glyph) return;
    const color = parseCssColor(style.color) ?? { r: 0, g: 0, b: 0, a: 1 };
    pushLayer<SwarmTextLayer>({
      kind: "text",
      parent,
      depth,
      rect,
      clip,
      rotation,
      text: glyph,
      font: style.fontSize + ' "Segoe Fluent Icons", "Segoe MDL2 Assets", sans-serif',
      color,
      alpha,
      align: "center",
      baseline: "middle",
      letterSpacing: 0,
      lines: [rect],
      underline: null,
      glyph: true,
      ellipsis: false,
    });
  };

  const insetValue = (value: string, base: number): number | null => {
    if (!value || value === "auto") return null;
    const parsed = parseFloat(value);
    if (!Number.isFinite(parsed)) return null;
    return value.trim().endsWith("%") ? (parsed / 100) * base : parsed;
  };

  /** Figma-style accents are empty absolute pseudo boxes; draw the ones that paint something. */
  const visitPseudoShape = (
    element: Element,
    pseudo: "::before" | "::after",
    parent: number | null,
    depth: number,
    alpha: number,
    clip: SwarmClip | null,
    rotation: number,
  ) => {
    const style = window.getComputedStyle(element, pseudo);
    if (!style.content || style.content === "none" || style.content === "normal") return;
    if (decodeCssString(style.content) !== "") return;
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return;
    if (style.position !== "absolute") return;
    const bgColor = parseCssColor(style.backgroundColor);
    const borderColor =
      [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor]
        .map((value) => parseCssColor(value) ?? { r: 0, g: 0, b: 0, a: 0 })
        .find((color) => color.a > 0.02) ?? null;
    const borderWidths: SwarmCorners = [
      parseLength(style.borderTopWidth),
      parseLength(style.borderRightWidth),
      parseLength(style.borderBottomWidth),
      parseLength(style.borderLeftWidth),
    ];
    const hasBorder = borderColor !== null && borderWidths.some((value) => value > 0.1);
    if ((!bgColor || bgColor.a <= 0.004) && !hasBorder) return;
    const base = rectOf(element);
    const sizeValue = (value: string, baseValue: number): number | null => {
      const parsed = parseFloat(value);
      if (!Number.isFinite(parsed)) return null;
      return value.trim().endsWith("%") ? (parsed / 100) * baseValue : parsed;
    };
    const width = style.width === "auto" ? null : sizeValue(style.width, base.w);
    const height = style.height === "auto" ? null : sizeValue(style.height, base.h);
    const left = insetValue(style.left, base.w);
    const right = insetValue(style.right, base.w);
    const top = insetValue(style.top, base.h);
    const bottom = insetValue(style.bottom, base.h);
    let x: number;
    let y: number;
    let w: number;
    let h: number;
    if (width !== null) {
      w = width;
      x = base.x + (left ?? (right !== null ? base.w - right - width : 0));
    } else if (left !== null && right !== null) {
      x = base.x + left;
      w = base.w - left - right;
    } else {
      return;
    }
    if (height !== null) {
      h = height;
      y = base.y + (top ?? (bottom !== null ? base.h - bottom - height : 0));
    } else if (top !== null && bottom !== null) {
      y = base.y + top;
      h = base.h - top - bottom;
    } else {
      return;
    }
    const local = toLocal({ x, y, w, h });
    if (local.w < 0.5 || local.h < 0.5) return;
    if (clip && !intersects(local, clip.rect)) return;
    const opacity = Number(style.opacity);
    pushLayer<SwarmBoxLayer>({
      kind: "box",
      parent,
      depth,
      rect: local,
      clip,
      rotation,
      alpha: alpha * (Number.isFinite(opacity) ? clamp(opacity, 0, 1) : 1),
      fill: bgColor && bgColor.a > 0.004 ? bgColor : null,
      gradient: null,
      border: hasBorder ? { color: borderColor, sides: borderWidths } : null,
      radius: borderRadiusOf(style, local),
      shadow: parseShadow(style),
      insets: parseInsetShadows(style),
      image: null,
      imageFit: "fill",
    });
  };

  const visitField = (
    element: HTMLElement,
    style: CSSStyleDeclaration,
    rect: SwarmRect,
    parent: number | null,
    depth: number,
    alpha: number,
    clip: SwarmClip | null,
    rotation: number,
  ) => {
    let text = "";
    let placeholder = false;
    let secret = element.hasAttribute("data-agent-secret");
    if (element instanceof HTMLInputElement) {
      if (["checkbox", "radio", "range", "file", "color", "hidden"].includes(element.type)) return;
      if (element.type === "password") secret = true;
      text = element.value;
      placeholder = !text && !!element.placeholder;
      if (placeholder) text = element.placeholder;
    } else if (element instanceof HTMLTextAreaElement) {
      text = element.value;
      placeholder = !text && !!element.placeholder;
      if (placeholder) text = element.placeholder;
    } else if (element instanceof HTMLSelectElement) {
      text = element.selectedOptions[0]?.text ?? "";
    }
    if (!text.trim()) return;
    text = maskSwarmFieldValue(text, secret && !placeholder);
    const placeholderStyle = placeholder ? window.getComputedStyle(element, "::placeholder") : null;
    const color = parseCssColor(placeholderStyle?.color || style.color) ?? { r: 96, g: 96, b: 96, a: 1 };
    const contentWidth = Math.max(4, rect.w - parseLength(style.paddingLeft) - parseLength(style.paddingRight));
    const content: SwarmRect = { x: rect.x + parseLength(style.paddingLeft), y: rect.y, w: contentWidth, h: rect.h };
    if (clip && !intersects(content, clip.rect)) return;
    pushLayer<SwarmTextLayer>({
      kind: "text",
      parent,
      depth,
      rect: content,
      clip,
      rotation,
      text: text.length > 400 ? text.slice(0, 400) + "…" : text,
      font: fontString(style),
      color,
      alpha,
      align:
        style.textAlign === "center" || style.textAlign === "right" ? (style.textAlign as CanvasTextAlign) : "left",
      baseline: "middle",
      letterSpacing: style.letterSpacing === "normal" ? 0 : parseLength(style.letterSpacing),
      lines: [content],
      underline: null,
      glyph: false,
      ellipsis: true,
    });
  };

  const visitMedia = (
    element: Element,
    style: CSSStyleDeclaration,
    rect: SwarmRect,
    parent: number | null,
    depth: number,
    alpha: number,
    clip: SwarmClip | null,
    rotation: number,
  ) => {
    const radius = maxRadius(borderRadiusOf(style, rect));
    const source = mediaSource(element);
    const fit = (style.objectFit === "cover" || style.objectFit === "contain" ? style.objectFit : "fill") as
      "fill" | "cover" | "contain";
    const id = pushLayer<SwarmMediaLayer>({
      kind: "media",
      parent,
      depth,
      rect,
      clip,
      rotation,
      source,
      fit,
      radius,
      alpha,
    });
    if (id === null) return;
    const layer = layers[id] as SwarmMediaLayer;
    if (layer.source) return;
    if (element instanceof SVGSVGElement) {
      const url = svgDataUrl(element, rect);
      if (url) pending.push({ load: () => loadImageSource(url), assign: (value) => (layer.source = value) });
    } else if (element instanceof HTMLImageElement && element.currentSrc) {
      pending.push({ load: () => loadImageSource(element.currentSrc), assign: (value) => (layer.source = value) });
    }
  };

  const visitElement = (
    element: Element,
    parent: number | null,
    depth: number,
    inheritedAlpha: number,
    clip: SwarmClip | null,
  ) => {
    if (layers.length >= MAX_SWARM_LAYERS) return;
    if (element.hasAttribute("data-swarm-ignore")) return;
    if (SKIP_TAGS.has(element.tagName.toUpperCase())) return;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return;
    const opacity = Number(style.opacity);
    if (!Number.isFinite(opacity) || opacity <= 0.001) return;
    const alpha = inheritedAlpha * clamp(opacity, 0, 1);
    const rotation = rotationFromStyle(style);
    const rect = toLocal(rectOf(element));
    if (rect.w < 1 || rect.h < 1) return;
    if (rect.x + rect.w < -2 || rect.x > width + 2 || rect.y + rect.h < -2 || rect.y > height + 2) return;
    if (clip && !intersects(rect, clip.rect)) return;

    if (
      element instanceof SVGSVGElement ||
      element instanceof HTMLImageElement ||
      element instanceof HTMLCanvasElement ||
      element instanceof HTMLVideoElement
    ) {
      visitMedia(element, style, rect, parent, depth, alpha, clip, rotation);
      return;
    }

    const bgColor = parseCssColor(style.backgroundColor);
    const gradient = gradientOf(style);
    const borderWidths: SwarmCorners = [
      parseLength(style.borderTopWidth),
      parseLength(style.borderRightWidth),
      parseLength(style.borderBottomWidth),
      parseLength(style.borderLeftWidth),
    ];
    const borderColor =
      [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor]
        .map((value) => parseCssColor(value) ?? { r: 0, g: 0, b: 0, a: 0 })
        .find((color) => color.a > 0.02) ?? null;
    const hasBorder = borderColor !== null && borderWidths.some((value) => value > 0.1);
    const shadow = parseShadow(style);
    const insets = parseInsetShadows(style);
    const bgUrl = firstBackgroundUrl(style);
    const radius = borderRadiusOf(style, rect);
    const visibleFill = !!bgColor && bgColor.a > 0.004;
    const narrow = rect.w <= LINE_EPSILON || rect.h <= LINE_EPSILON;
    const paintLayerId = (() => {
      if (narrow && hasBorder) {
        return pushLayer<SwarmLineLayer>({
          kind: "line",
          parent,
          depth,
          rect,
          clip,
          rotation,
          color: borderColor,
          thickness: Math.max(1, rect.w <= LINE_EPSILON ? rect.w : rect.h),
          alpha,
        });
      }
      if (!visibleFill && !gradient && !hasBorder && !shadow && insets.length === 0 && !bgUrl) return null;
      return pushLayer<SwarmBoxLayer>({
        kind: "box",
        parent,
        depth,
        rect,
        clip,
        rotation,
        alpha,
        fill: visibleFill ? bgColor : null,
        gradient,
        border: hasBorder ? { color: borderColor, sides: borderWidths } : null,
        radius,
        shadow,
        insets,
        image: null,
        imageFit: style.backgroundSize === "contain" ? "contain" : style.backgroundSize === "cover" ? "cover" : "fill",
      });
    })();
    if (paintLayerId !== null && bgUrl && rect.w * rect.h > 300) {
      const layer = layers[paintLayerId];
      if (layer && layer.kind === "box") {
        pending.push({ load: () => loadImageSource(bgUrl), assign: (value) => (layer.image = value) });
      }
    }
    const layerParent = paintLayerId ?? parent;
    const childDepth = depth + 1;
    visitGlyph(element, style, rect, layerParent, childDepth, alpha, clip, rotation);
    visitPseudoShape(element, "::before", layerParent, childDepth, alpha, clip, rotation);

    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement
    ) {
      visitField(element, style, rect, layerParent, childDepth, alpha, clip, rotation);
      return;
    }

    const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
    const childClip = clips ? { rect, radius: maxRadius(radius) } : clip;
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        visitElement(child as Element, layerParent, childDepth, alpha, childClip);
      } else if (child.nodeType === Node.TEXT_NODE) {
        visitText(child as Text, style, layerParent, childDepth, alpha, childClip, rotation);
      }
    }
    visitPseudoShape(element, "::after", layerParent, childDepth, alpha, clip, rotation);
  };

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) visitElement(child as Element, null, 0, 1, null);
    else if (child.nodeType === Node.TEXT_NODE)
      visitText(child as Text, window.getComputedStyle(root), null, 0, 1, null, 0);
  }

  if (pending.length > 0) {
    await Promise.all(
      pending.map((item) =>
        item
          .load()
          .then((source) => item.assign(source))
          .catch(() => item.assign(null)),
      ),
    );
  }

  return {
    width,
    height,
    background: resolveBackground(root, theme),
    theme,
    orbit: resolveOrbit(root, width, height),
    layers,
    builtAt: Date.now(),
  };
}
