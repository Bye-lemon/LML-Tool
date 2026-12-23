/** Unified target fonts for Latin and CJK glyphs, persisted separately from rule presets. */

export interface UnifiedFonts {
  latin: string;
  cjk: string;
}

export const UNIFIED_FONTS_STORAGE_KEY = "doc-lint-unified-fonts";

export const DEFAULT_UNIFIED_FONTS: UnifiedFonts = {
  latin: "Arial",
  cjk: "阿里巴巴普惠体",
};

function normalizeFontName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

/** Missing, blank or non-string fields fall back to their defaults; unknown fields are ignored. */
export function normalizeUnifiedFonts(input: unknown): UnifiedFonts {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ...DEFAULT_UNIFIED_FONTS };
  const candidate = input as Record<string, unknown>;
  return {
    latin: normalizeFontName(candidate.latin, DEFAULT_UNIFIED_FONTS.latin),
    cjk: normalizeFontName(candidate.cjk, DEFAULT_UNIFIED_FONTS.cjk),
  };
}

export function loadUnifiedFonts(): UnifiedFonts {
  try {
    const raw = localStorage.getItem(UNIFIED_FONTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UNIFIED_FONTS };
    return normalizeUnifiedFonts(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_UNIFIED_FONTS };
  }
}

/** Merges a partial update into the stored fonts and returns the normalized result. */
export function saveUnifiedFonts(partial: Partial<UnifiedFonts>): UnifiedFonts {
  const current = loadUnifiedFonts();
  const patch = partial ?? {};
  const next = normalizeUnifiedFonts({
    latin: patch.latin !== undefined ? patch.latin : current.latin,
    cjk: patch.cjk !== undefined ? patch.cjk : current.cjk,
  });
  try {
    localStorage.setItem(UNIFIED_FONTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}
