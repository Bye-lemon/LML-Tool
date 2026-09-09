export interface GenerationPair {
  id: string;
  candidate: unknown;
  reference: unknown;
  error?: string | null;
}
export interface GenerationSettings {
  tokenization: "whitespace" | "character";
  lowercase: boolean;
  order: 1 | 2 | 3 | 4;
}
export interface PRF {
  precision: number;
  recall: number;
  f1: number;
}
export interface GenerationRow {
  id: string;
  error?: string;
  candidateLength?: number;
  referenceLength?: number;
  rouge1?: PRF;
  rouge2?: PRF;
  rougeL?: PRF;
}
export interface GenerationReport {
  version: 1;
  settings: GenerationSettings;
  rows: GenerationRow[];
  success: number;
  failed: number;
  bleu: number | null;
  brevityPenalty: number | null;
  precisions: number[];
  candidateLength: number;
  referenceLength: number;
  rouge1: PRF | null;
  rouge2: PRF | null;
  rougeL: PRF | null;
}
const MAX_TOKENS = 2048,
  PAIR_CELLS = 2_000_000,
  TOTAL_CELLS = 20_000_000;
function tokens(text: string, settings: GenerationSettings) {
  const input = settings.lowercase ? text.toLowerCase() : text;
  return settings.tokenization === "character"
    ? Array.from(input).filter((c) => !/\s/u.test(c))
    : input.trim().split(/\s+/u).filter(Boolean);
}
function grams(input: string[], n: number) {
  const counts = new Map<string, number>();
  for (let i = 0; i <= input.length - n; i++) {
    const key = JSON.stringify(input.slice(i, i + n));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
function overlap(a: string[], b: string[], n: number) {
  const left = grams(a, n),
    right = grams(b, n);
  let matches = 0;
  for (const [gram, count] of left) matches += Math.min(count, right.get(gram) ?? 0);
  return matches;
}
function prf(matches: number, candidates: number, references: number): PRF {
  const precision = candidates ? matches / candidates : 0,
    recall = references ? matches / references : 0;
  return { precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 };
}
function lcs(a: string[], b: string[]) {
  const row = new Uint32Array(b.length + 1);
  for (const token of a) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = token === b[j - 1] ? diagonal + 1 : Math.max(row[j], row[j - 1]);
      diagonal = old;
    }
  }
  return row[b.length];
}
/** Corpus BLEU (clipped counts + BP, no smoothing) and macro ROUGE-1/2/L, one reference per record. */
export function evaluateGeneration(
  pairs: GenerationPair[],
  settings: GenerationSettings,
  progress?: (done: number) => void,
): GenerationReport {
  if (pairs.length > 5000) throw new Error("最多评测 5,000 条记录。");
  if (![1, 2, 3, 4].includes(settings.order) || !["whitespace", "character"].includes(settings.tokenization))
    throw new Error("无效的评测设置。");
  const clipped = Array(settings.order).fill(0) as number[],
    totals = [...clipped];
  let candidateLength = 0,
    referenceLength = 0,
    cells = 0;
  const rows: GenerationRow[] = pairs.map((pair, index) => {
    if (index % 25 === 0) progress?.(index);
    if (pair.error) return { id: pair.id, error: pair.error };
    if (typeof pair.candidate !== "string" || typeof pair.reference !== "string")
      return { id: pair.id, error: "候选与参考字段都必须是字符串。" };
    if (pair.candidate.length > 65536 || pair.reference.length > 65536)
      return { id: pair.id, error: "单字段超过 65,536 UTF-16 单元。" };
    const a = tokens(pair.candidate, settings),
      b = tokens(pair.reference, settings);
    if (!b.length) return { id: pair.id, error: "参考文本为空；未计入评分。" };
    if (
      a.length > MAX_TOKENS ||
      b.length > MAX_TOKENS ||
      a.length * b.length > PAIR_CELLS ||
      cells + a.length * b.length > TOTAL_CELLS
    )
      return { id: pair.id, error: "超过长度或 ROUGE-L 计算预算；未计入评分。" };
    cells += a.length * b.length;
    candidateLength += a.length;
    referenceLength += b.length;
    for (let n = 1; n <= settings.order; n++) {
      clipped[n - 1] += overlap(a, b, n);
      totals[n - 1] += Math.max(0, a.length - n + 1);
    }
    return {
      id: pair.id,
      candidateLength: a.length,
      referenceLength: b.length,
      rouge1: prf(overlap(a, b, 1), a.length, b.length),
      rouge2: prf(overlap(a, b, 2), Math.max(0, a.length - 1), Math.max(0, b.length - 1)),
      rougeL: prf(lcs(a, b), a.length, b.length),
    };
  });
  const good = rows.filter((row) => !row.error),
    success = good.length;
  const mean = (key: "rouge1" | "rouge2" | "rougeL"): PRF | null =>
    !success
      ? null
      : {
          precision: good.reduce((sum, row) => sum + row[key]!.precision, 0) / success,
          recall: good.reduce((sum, row) => sum + row[key]!.recall, 0) / success,
          f1: good.reduce((sum, row) => sum + row[key]!.f1, 0) / success,
        };
  const precisions = totals.map((total, i) => (total ? clipped[i] / total : 0));
  const bp = candidateLength ? Math.exp(Math.min(0, 1 - referenceLength / candidateLength)) : 0;
  const bleu = precisions.every((p) => p > 0)
    ? bp * Math.exp(precisions.reduce((sum, p) => sum + Math.log(p), 0) / settings.order)
    : 0;
  progress?.(pairs.length);
  return {
    version: 1,
    settings: { ...settings },
    rows,
    success,
    failed: rows.length - success,
    bleu: success ? bleu : null,
    brevityPenalty: success ? bp : null,
    precisions,
    candidateLength,
    referenceLength,
    rouge1: mean("rouge1"),
    rouge2: mean("rouge2"),
    rougeL: mean("rougeL"),
  };
}
