export type TemplateMatchMethod = "sqdiff_normed" | "ccorr_normed" | "ccoeff_normed";

export const TEMPLATE_MATCH_METHODS: TemplateMatchMethod[] = ["sqdiff_normed", "ccorr_normed", "ccoeff_normed"];

export const TEMPLATE_MATCH_METHOD_LABELS: Record<TemplateMatchMethod, string> = {
  sqdiff_normed: "SQDIFF 归一化",
  ccorr_normed: "CCORR 归一化",
  ccoeff_normed: "CCOEFF 归一化",
};

/** Multi-scale search range 0.5–1.5, step 0.1. */
export function defaultTemplateMatchScales(): number[] {
  const scales: number[] = [];
  for (let s = 0.5; s <= 1.5001; s += 0.1) {
    scales.push(Math.round(s * 10) / 10);
  }
  return scales;
}

export function isHigherBetterMethod(method: TemplateMatchMethod): boolean {
  return method !== "sqdiff_normed";
}
