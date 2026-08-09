export interface ScanParams {
  dpi: number;
  skew: number;
  grayscale: boolean;
  paperTone: number;
  noise: number;
  blur: number;
  edgeShadow: number;
  jpegQuality: number;
}

export type ScanPresetId = "mild" | "medium" | "heavy" | "defaults";

export const SCAN_PARAM_LIMITS = {
  dpi: { min: 72, max: 300 },
  skew: { min: 0, max: 45 },
  paperTone: { min: 0, max: 1 },
  noise: { min: 0, max: 1 },
  blur: { min: 0, max: 8 },
  edgeShadow: { min: 0, max: 1 },
  jpegQuality: { min: 1, max: 100 },
} as const;

export function defaultScanParams(): ScanParams {
  return {
    dpi: 150,
    skew: 0.6,
    grayscale: true,
    paperTone: 0.6,
    noise: 0.08,
    blur: 0.4,
    edgeShadow: 0.15,
    jpegQuality: 70,
  };
}

export const SCAN_PRESETS: Record<ScanPresetId, Partial<ScanParams> & { label: string }> = {
  defaults: { label: "默认", ...defaultScanParams() },
  mild: {
    label: "轻度",
    dpi: 150,
    skew: 0.3,
    grayscale: true,
    paperTone: 0.35,
    noise: 0.04,
    blur: 0.2,
    edgeShadow: 0.08,
    jpegQuality: 82,
  },
  medium: {
    label: "中度",
    dpi: 150,
    skew: 1.5,
    grayscale: true,
    paperTone: 0.6,
    noise: 0.2,
    blur: 0.6,
    edgeShadow: 0.3,
    jpegQuality: 45,
  },
  heavy: {
    label: "重度",
    dpi: 120,
    skew: 2.5,
    grayscale: true,
    paperTone: 0.85,
    noise: 0.35,
    blur: 1.2,
    edgeShadow: 0.45,
    jpegQuality: 28,
  },
};

export function validateScanParams(p: ScanParams): string | null {
  const L = SCAN_PARAM_LIMITS;
  if (!(p.dpi > 0) || p.dpi > L.dpi.max || p.dpi < L.dpi.min) {
    return `dpi 须在 [${L.dpi.min}, ${L.dpi.max}]，当前 ${p.dpi}`;
  }
  if (p.skew < L.skew.min || p.skew > L.skew.max) {
    return `skew 须在 [${L.skew.min}, ${L.skew.max}]，当前 ${p.skew}`;
  }
  if (p.paperTone < L.paperTone.min || p.paperTone > L.paperTone.max) {
    return `paperTone 须在 [0, 1]，当前 ${p.paperTone}`;
  }
  if (p.noise < L.noise.min || p.noise > L.noise.max) {
    return `noise 须在 [0, 1]，当前 ${p.noise}`;
  }
  if (p.blur < L.blur.min || p.blur > L.blur.max) {
    return `blur 须在 [0, ${L.blur.max}]，当前 ${p.blur}`;
  }
  if (p.edgeShadow < L.edgeShadow.min || p.edgeShadow > L.edgeShadow.max) {
    return `edgeShadow 须在 [0, 1]，当前 ${p.edgeShadow}`;
  }
  if (p.jpegQuality < L.jpegQuality.min || p.jpegQuality > L.jpegQuality.max) {
    return `jpegQuality 须在 [1, 100]，当前 ${p.jpegQuality}`;
  }
  return null;
}

export function applyPreset(id: ScanPresetId): ScanParams {
  const preset = SCAN_PRESETS[id];
  const base = defaultScanParams();
  return {
    dpi: preset.dpi ?? base.dpi,
    skew: preset.skew ?? base.skew,
    grayscale: preset.grayscale ?? base.grayscale,
    paperTone: preset.paperTone ?? base.paperTone,
    noise: preset.noise ?? base.noise,
    blur: preset.blur ?? base.blur,
    edgeShadow: preset.edgeShadow ?? base.edgeShadow,
    jpegQuality: preset.jpegQuality ?? base.jpegQuality,
  };
}
