import {
  explorationSummary,
  rankedHits,
  scoreExploration,
  STRATEGY_NAMES,
  type Bm25Params,
  type ExplorationQuery,
  type ExplorationReport,
  type RetrievalParameterSet,
  type RetrievalHit,
  type RetrievalResult,
  type RetrievalStrategy,
} from "./nlp-retrieval-explorer";

function values(text: string, fallback: number, max: number) {
  if (!text.trim()) return [fallback];
  const parts = text.trim().split(/[,，\s]+/u);
  const parsed = parts.map(Number);
  if (parts.some((s) => !s) || parsed.some((n) => !Number.isFinite(n) || n < 0 || n > max)) {
    throw new Error(`网格参数需要 0–${max} 的有限数值，用逗号分隔。`);
  }
  return [...new Set([fallback, ...parsed])];
}
export function parameterGrid(
  base: Bm25Params,
  rrf: number[],
  grid: boolean,
  k1: string,
  b: string,
): RetrievalParameterSet[] {
  const ks = grid ? values(k1, base.k1, 100) : [base.k1];
  const bs = grid ? values(b, base.b, 1) : [base.b];
  if (ks.length * bs.length * rrf.length > 25)
    throw new Error("k1 × b × RRF 合计最多 25 组（包含当前参数基线），请减少取值。");
  return ks.flatMap((k1) =>
    bs.flatMap((b) =>
      rrf.map((rrfConstant) => ({
        id: grid ? `k1=${k1};b=${b};rrf=${rrfConstant}` : String(rrfConstant),
        bm25: { k1, b },
        rrfConstant,
      })),
    ),
  );
}
export function parameterSets(report: ExplorationReport): RetrievalParameterSet[] {
  return (
    report.parameterSets ??
    (Object.keys(report.queries[0]?.variants ?? {}).length
      ? Object.keys(report.queries[0].variants!).map((id) => ({
          id,
          bm25: report.config.bm25,
          rrfConstant: Number(id),
        }))
      : [{ id: String(report.config.rrfConstant), bm25: report.config.bm25, rrfConstant: report.config.rrfConstant }])
  );
}
export function variantResult(query: ExplorationQuery, id: string): RetrievalResult {
  return query.variants?.[id] ?? query.result;
}
export function topIds(result: RetrievalResult, strategy: RetrievalStrategy, k: number) {
  return rankedHits(result, strategy, k).map((h) => h.id);
}
export function coverage(query: ExplorationQuery, strategies: RetrievalStrategy[], k: number) {
  return strategies.map((strategy) => {
    const hits = rankedHits(query.result, strategy, k);
    const judged = hits.filter((h) => Object.hasOwn(query.relevance, h.id)).length;
    return {
      strategy,
      retrieved: hits.length,
      judged,
      unjudged: hits.length - judged,
      rate: hits.length ? judged / hits.length : null,
    };
  });
}
export function sensitivity(report: ExplorationReport, strategy: RetrievalStrategy, category = "") {
  const sets = parameterSets(report),
    baseline = sets[0].id,
    k = report.config.topK;
  const queries = report.queries.filter((q) => !category || (q.category || "未分类") === category);
  return sets.map((set) => {
    const mapped = queries.map((q) => ({ ...q, result: variantResult(q, set.id) }));
    const summary = explorationSummary(mapped, [strategy], k)[0];
    const details = queries.map((q) => {
      const before = topIds(variantResult(q, baseline), strategy, k),
        after = topIds(variantResult(q, set.id), strategy, k);
      const union = new Set([...before, ...after]),
        common = before.filter((id) => after.includes(id)).length;
      const left = scoreExploration({ ...q, result: variantResult(q, baseline) }, strategy, k);
      const right = scoreExploration({ ...q, result: variantResult(q, set.id) }, strategy, k);
      return {
        id: q.id,
        text: q.text,
        before,
        after,
        changed: JSON.stringify(before) !== JSON.stringify(after),
        overlap: union.size ? common / union.size : 1,
        empty: union.size === 0,
        entrants: after.filter((id) => !before.includes(id)),
        deltaNdcg: left && right ? right.ndcg - left.ndcg : null,
      };
    });
    return {
      set,
      summary,
      details,
      changed: details.filter((d) => d.changed).length,
      overlap: details.length ? details.reduce((sum, d) => sum + d.overlap, 0) / details.length : null,
      empty: details.filter((d) => d.empty).length,
    };
  });
}
export type DiagnosticRow = {
  id: string;
  hit?: RetrievalHit;
  judged: boolean;
  grade?: number;
  membership: RetrievalStrategy[];
  missed: boolean;
  exclusive: boolean;
  newEntry: boolean;
  bestRank: number;
  gap: number | null;
  reasons: string[];
};
export function diagnosticRows(
  query: ExplorationQuery,
  strategies: RetrievalStrategy[],
  k: number,
  baseline: RetrievalResult,
): DiagnosticRow[] {
  const current = new Map(query.result.hits.map((h) => [h.id, h]));
  const allResults = [query.result, query.variants ? baseline : query.result, ...Object.values(query.variants ?? {})];
  const bestRanks = new Map<string, number>();
  for (const result of allResults)
    for (const hit of result.hits)
      for (const strategy of strategies) {
        const rank = hit[`${strategy}Rank`];
        if (rank != null && rank <= k) bestRanks.set(hit.id, Math.min(bestRanks.get(hit.id) ?? Infinity, rank));
      }
  const ids = new Set([...bestRanks.keys(), ...Object.keys(query.relevance)]);
  const baseIds = new Set(strategies.flatMap((s) => topIds(baseline, s, k)));
  return [...ids]
    .map((id) => {
      const hit = current.get(id);
      const membership = strategies.filter((s) => {
        const rank = hit?.[`${s}Rank`];
        return rank != null && rank <= k;
      });
      const judged = Object.hasOwn(query.relevance, id),
        grade = judged ? query.relevance[id] : undefined;
      const bestRank = bestRanks.get(id) ?? Infinity;
      const branches = membership.filter((s) => s !== "hybrid");
      const exclusive = strategies.includes("dense") && branches.length === 1;
      const newEntry = !baseIds.has(id) && bestRanks.has(id);
      const missed = (grade ?? 0) > 0 && membership.length === 0;
      const gap = hit?.bm25Rank != null && hit.denseRank != null ? hit.bm25Rank - hit.denseRank : null;
      const reasons = [
        ...(!judged && bestRank <= Math.min(3, k) ? ["高位未标注"] : []),
        ...(exclusive ? [`仅 ${STRATEGY_NAMES[branches[0]]} 独立召回 Top-K`] : []),
        ...(membership.length === 1 && membership[0] === "hybrid" ? ["仅融合结果进入 Top-K"] : []),
        ...(newEntry ? ["参数变化后新入选"] : []),
        ...(missed ? ["已标正例共同漏检"] : []),
        ...(!membership.length && !missed ? ["不在当前 Top-K"] : []),
      ];
      return { id, hit, judged, grade, membership, missed, exclusive, newEntry, bestRank, gap, reasons };
    })
    .sort(
      (a, b) =>
        Number(a.judged) - Number(b.judged) ||
        a.bestRank - b.bestRank ||
        Number(b.exclusive) - Number(a.exclusive) ||
        Number(b.newEntry) - Number(a.newEntry) ||
        a.id.localeCompare(b.id),
    );
}
export function explanationLength(hit: RetrievalHit | undefined) {
  const value = hit?.explanation;
  return value && typeof value === "object" && "documentLength" in value && typeof value.documentLength === "number"
    ? value.documentLength
    : null;
}
export function rrfParts(hit: RetrievalHit | undefined, constant: number) {
  return {
    bm25: hit?.bm25Rank == null ? 0 : 1 / (constant + hit.bm25Rank),
    dense: hit?.denseRank == null ? 0 : 1 / (constant + hit.denseRank),
  };
}
export function diagnosticExport(report: ExplorationReport, strategies: RetrievalStrategy[]) {
  const sets = parameterSets(report);
  return {
    ...report,
    summary: explorationSummary(report.queries, strategies, report.config.topK),
    variantSummaries: sets.map((set) => ({
      ...set,
      summary: explorationSummary(
        report.queries.map((q) => ({ ...q, result: variantResult(q, set.id) })),
        strategies,
        report.config.topK,
      ),
    })),
    sensitivity: strategies.map((strategy) => ({ strategy, parameters: sensitivity(report, strategy) })),
    coverage: sets.map((set) => ({
      parameterId: set.id,
      queries: report.queries.map((q) => ({
        id: q.id,
        strategies: coverage({ ...q, result: variantResult(q, set.id) }, strategies, report.config.topK),
      })),
    })),
  };
}
