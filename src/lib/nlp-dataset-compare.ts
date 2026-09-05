/** Explicit, bounded lexical regression and duplicate candidate analysis. No semantic verdicts. */
export interface ComparisonRecord {
  key: string;
  file: string;
  line: number;
  text: string | null;
  id: string | null;
  group: string | null;
  error: string | null;
}
export interface ComparisonDataset {
  records: ComparisonRecord[];
  manifest: unknown;
}
export interface DatasetComparisonConfig {
  normalization: "none" | "NFC" | "NFKC";
  lowercase: boolean;
  collapseWhitespace: boolean;
  editThreshold: number;
  checkJson: boolean;
  duplicateScope: "within-a" | "within-b" | "cross";
  featureUnit: "codepoint" | "whitespace-word";
  ngram: number;
  jaccardThreshold: number;
  pairBudget: number;
  sameGroup: boolean;
}
export const DEFAULT_DATASET_COMPARISON: DatasetComparisonConfig = {
  normalization: "NFC",
  lowercase: false,
  collapseWhitespace: false,
  editThreshold: 0.2,
  checkJson: false,
  duplicateScope: "cross",
  featureUnit: "codepoint",
  ngram: 3,
  jaccardThreshold: 0.8,
  pairBudget: 20000,
  sameGroup: false,
};
export const DATASET_COMPARISON_LIMITS = {
  recordsPerSide: 5000,
  sourceUnits: 4_000_000,
  recordCodepoints: 8192,
  pairCells: 2_000_000,
  totalCells: 20_000_000,
  pairBudget: 100_000,
  candidates: 1000,
  timeoutMs: 8000,
} as const;
export interface DatasetComparisonRequest {
  a: ComparisonDataset;
  b: ComparisonDataset;
  config: DatasetComparisonConfig;
}
export interface RegressionPair {
  id: string;
  beforeKey: string;
  afterKey: string;
  rawEqual: boolean;
  normalizedEqual: boolean;
  distance: number | null;
  distanceRatio: number | null;
  beforeLength: number;
  afterLength: number;
  numbers: { before: string[]; after: string[] };
  negations: { before: string[]; after: string[] };
  json: { before: JsonParseState; after: JsonParseState } | null;
  reasons: string[];
  status: "unchanged" | "changed" | "review" | "unscored";
  error: string | null;
}
export interface JsonParseState {
  valid: boolean;
  topLevelType: "null" | "array" | "object" | "string" | "number" | "boolean" | null;
  error: string | null;
}
export interface ComparisonReference {
  side: "a" | "b";
  key: string;
  file: string;
  line: number;
  id: string | null;
}
export interface ExactDuplicateGroup {
  text: string;
  records: ComparisonReference[];
}
export interface NearDuplicateCandidate {
  left: ComparisonReference;
  right: ComparisonReference;
  jaccard: number;
  intersection: number;
  union: number;
  leftFeatures: number;
  rightFeatures: number;
  sharedGrams: string[][];
}
export interface DatasetComparisonReport {
  schema: "nlp-dataset-comparison/v1";
  createdAt: string;
  elapsedMs: number;
  config: DatasetComparisonConfig;
  snapshot: { a: ComparisonDataset; b: ComparisonDataset };
  methods: typeof DATASET_COMPARISON_METHODS;
  idIssues: {
    duplicateIds: { side: "a" | "b"; id: string; keys: string[] }[];
    ambiguousIds: string[];
    missingIds: ComparisonReference[];
    removed: ComparisonReference[];
    added: ComparisonReference[];
  };
  pairs: RegressionPair[];
  exactDuplicates: ExactDuplicateGroup[];
  nearDuplicates: NearDuplicateCandidate[];
  scope: {
    recordsA: number;
    recordsB: number;
    duplicateExcluded: { reference: ComparisonReference; reason: string }[];
    nearExcluded: { reference: ComparisonReference; reason: string }[];
    potentialPairs: number;
    visitedPairs: number;
    scoredPairs: number;
    skippedExact: number;
    skippedSizeBound: number;
    candidateCount: number;
    candidatesOmitted: number;
    scanComplete: boolean;
    distanceCells: number;
  };
}
export const DATASET_COMPARISON_METHODS = {
  idPairing:
    "Exact nonempty ID string; pair only IDs occurring exactly once on each side; never choose among duplicates",
  preprocessing:
    "Unicode normalization, then optional ECMAScript lowercase, then optional trim and whitespace collapse",
  distance:
    "Unicode codepoint Levenshtein, unit insert/delete/substitute cost; ratio=d/max(lengthA,lengthB), empty/empty=0",
  distanceLimits:
    "Exact common prefix/suffix stripped before DP; <=2,000,000 cells per pair, <=20,000,000 cells total; unscored pairs remain in the report",
  numericCue:
    "Ordered numeric surface forms, including signs/decimal punctuation/percent; changes flag review, not numeric equivalence or meaning",
  negationCue:
    "Listed Chinese negation substrings and English whole-word cues; not syntactic scope, entailment, or semantic judgement",
  jsonCheck:
    "Opt-in JSON.parse validity; valid-to-invalid or valid top-level type change triggers review; no schema validation",
  exactDuplicates:
    "Equality after the selected preprocessing; groups retain all record references, no hash collisions or automatic deletion",
  nearDuplicates:
    "Set Jaccard of contiguous n-grams, no boundary padding; lexical candidates only, not semantic similarity",
  candidateScope:
    "Only sampled records; configured within-A/within-B/cross scope; optional equal nonempty groups; deterministic group/input order; at most configured visited pairs",
  candidateLimits:
    "Exact pairs and impossible feature-size bounds count toward visited budget; first 1,000 passing candidates retained; no recall or global top-k guarantee",
  evidence: "Up to six shared n-gram unit arrays from normalized text; inspect original records to review context",
} as const;

export function captureComparisonDataset(dataset: ComparisonDataset): ComparisonDataset {
  return {
    manifest: dataset.manifest,
    records: dataset.records.map(({ key, file, line, text, id, group, error }) => ({
      key,
      file,
      line,
      text,
      id,
      group,
      error,
    })),
  };
}
export function validateDatasetComparison(request: DatasetComparisonRequest) {
  const { a, b, config } = request;
  if ([a, b].some((side) => side.records.length > DATASET_COMPARISON_LIMITS.recordsPerSide))
    throw new Error("数据集对比每侧最多 5,000 条已采样记录，请在导入配置中缩小样本。");
  if (
    [...a.records, ...b.records].reduce((size, row) => size + (row.text?.length ?? 0), 0) >
    DATASET_COMPARISON_LIMITS.sourceUnits
  )
    throw new Error("本次对比文本合计超过 4,000,000 个 UTF-16 单元，请缩小样本范围。");
  for (const [name, side] of [
    ["A", a],
    ["B", b],
  ] as const) {
    if (new Set(side.records.map((row) => row.key)).size !== side.records.length)
      throw new Error(`${name} 侧记录 key 不唯一，无法保证回放定位。`);
  }
  if (
    !["none", "NFC", "NFKC"].includes(config.normalization) ||
    !["within-a", "within-b", "cross"].includes(config.duplicateScope) ||
    !["codepoint", "whitespace-word"].includes(config.featureUnit) ||
    !Number.isInteger(config.ngram) ||
    config.ngram < 1 ||
    config.ngram > 5 ||
    typeof config.checkJson !== "boolean" ||
    !Number.isFinite(config.editThreshold) ||
    config.editThreshold < 0 ||
    config.editThreshold > 1 ||
    !Number.isFinite(config.jaccardThreshold) ||
    config.jaccardThreshold <= 0 ||
    config.jaccardThreshold > 1 ||
    !Number.isInteger(config.pairBudget) ||
    config.pairBudget < 1 ||
    config.pairBudget > DATASET_COMPARISON_LIMITS.pairBudget
  )
    throw new Error("对比参数无效：编辑阈值需在 [0,1]，Jaccard 在 (0,1]，n 在 1–5，扫描预算在 1–100,000。");
}
export function prepareComparisonText(text: string, config: DatasetComparisonConfig) {
  let value = config.normalization === "none" ? text : text.normalize(config.normalization);
  if (config.lowercase) value = value.toLowerCase();
  if (config.collapseWhitespace) value = value.trim().replace(/\s+/gu, " ");
  return value;
}
const reference = (row: ComparisonRecord, side: "a" | "b"): ComparisonReference => ({
  side,
  key: row.key,
  file: row.file,
  line: row.line,
  id: row.id,
});
const numbers = (text: string) => text.match(/[+-]?(?:\p{N}+(?:[.,]\p{N}+)*|\.\p{N}+)(?:%|％)?/gu) ?? [];
const negations = (text: string) =>
  text
    .toLowerCase()
    .match(
      /(?:不要|不能|不得|不应|不会|没有|无需|并非|禁止|未|不|无)|\b(?:no|not|never|none|neither|nor|without|cannot|can't|won't|isn't|aren't|don't|doesn't|didn't)\b/gu,
    ) ?? [];
const sameArray = (a: string[], b: string[]) => a.length === b.length && a.every((value, index) => value === b[index]);

function parseJsonState(text: string | null): JsonParseState {
  try {
    if (text === null) throw new Error("文本字段缺失");
    const value: unknown = JSON.parse(text);
    const topLevelType = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    return { valid: true, topLevelType: topLevelType as JsonParseState["topLevelType"], error: null };
  } catch (error) {
    return { valid: false, topLevelType: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function distanceCodepoints(a: string[], b: string[], budget: { cells: number }, checkpoint: () => void) {
  let first = 0,
    lastA = a.length,
    lastB = b.length;
  while (first < lastA && first < lastB && a[first] === b[first]) first++;
  while (lastA > first && lastB > first && a[lastA - 1] === b[lastB - 1]) {
    lastA--;
    lastB--;
  }
  const n = lastA - first,
    m = lastB - first,
    cells = n * m;
  if (cells > DATASET_COMPARISON_LIMITS.pairCells) throw new Error("该对编辑矩阵超过 2,000,000 格");
  if (budget.cells + cells > DATASET_COMPARISON_LIMITS.totalCells)
    throw new Error("本次总编辑矩阵预算 20,000,000 格已用尽");
  budget.cells += cells;
  if (!n || !m) return Math.max(n, m);
  let previous = Uint32Array.from({ length: m + 1 }, (_, i) => i),
    next = new Uint32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    if (i % 32 === 0) checkpoint();
    next[0] = i;
    for (let j = 1; j <= m; j++)
      next[j] = Math.min(
        previous[j] + 1,
        next[j - 1] + 1,
        previous[j - 1] + Number(a[first + i - 1] !== b[first + j - 1]),
      );
    [previous, next] = [next, previous];
  }
  return previous[m];
}
function comparePair(
  id: string,
  a: ComparisonRecord,
  b: ComparisonRecord,
  config: DatasetComparisonConfig,
  budget: { cells: number },
  checkpoint: () => void,
): RegressionPair {
  const left = prepareComparisonText(a.text ?? "", config),
    right = prepareComparisonText(b.text ?? "", config);
  const au = Array.from(left),
    bu = Array.from(right);
  const numeric = { before: numbers(left), after: numbers(right) },
    negative = { before: negations(left), after: negations(right) };
  const reasons: string[] = [];
  if (!sameArray(numeric.before, numeric.after)) reasons.push("数字表面序列变化");
  if (!sameArray(negative.before, negative.after)) reasons.push("否定提示词变化");
  // Syntax is checked on the original text; normalization must not repair invalid JSON silently.
  const json = config.checkJson ? { before: parseJsonState(a.text), after: parseJsonState(b.text) } : null;
  if (json?.before.valid && !json.after.valid) reasons.push("JSON 从有效变为无效");
  if (json?.before.valid && json.after.valid && json.before.topLevelType !== json.after.topLevelType)
    reasons.push("JSON 顶层类型变化");
  let distance: number | null = null,
    error: string | null = null;
  try {
    if (a.error || b.error || a.text === null || b.text === null) throw new Error(a.error || b.error || "文本字段缺失");
    if (Math.max(au.length, bu.length) > DATASET_COMPARISON_LIMITS.recordCodepoints)
      throw new Error("单条文本超过 8,192 个码点");
    distance = distanceCodepoints(au, bu, budget, checkpoint);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    reasons.push("编辑距离未计算");
  }
  const distanceRatio =
    distance === null ? null : Math.max(au.length, bu.length) ? distance / Math.max(au.length, bu.length) : 0;
  if (distanceRatio !== null && left !== right && distanceRatio >= config.editThreshold)
    reasons.push("编辑比例达到复核阈值");
  return {
    id,
    beforeKey: a.key,
    afterKey: b.key,
    rawEqual: a.text === b.text,
    normalizedEqual: left === right,
    distance,
    distanceRatio,
    beforeLength: au.length,
    afterLength: bu.length,
    numbers: numeric,
    negations: negative,
    json,
    reasons,
    status: error ? "unscored" : reasons.length ? "review" : a.text === b.text ? "unchanged" : "changed",
    error,
  };
}

type CandidateRecord = { row: ComparisonRecord; ref: ComparisonReference; text: string; features: Set<string> };
function featureSet(text: string, config: DatasetComparisonConfig) {
  const units = config.featureUnit === "codepoint" ? Array.from(text) : text.trim() ? text.trim().split(/\s+/u) : [];
  const result = new Set<string>();
  for (let i = 0; i <= units.length - config.ngram; i++) result.add(JSON.stringify(units.slice(i, i + config.ngram)));
  return result;
}
function groupCandidates(rows: CandidateRecord[], sameGroup: boolean) {
  const groups = new Map<string, CandidateRecord[]>();
  for (const row of rows) {
    const key = sameGroup ? row.row.group : "all";
    if (key === null || key.trim() === "") continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

export function analyzeDatasetComparison(
  request: DatasetComparisonRequest,
  now = () => performance.now(),
): DatasetComparisonReport {
  validateDatasetComparison(request);
  const start = now(),
    config = { ...request.config },
    budget = { cells: 0 };
  const checkpoint = () => {
    if (now() - start > DATASET_COMPARISON_LIMITS.timeoutMs)
      throw new Error("分析超过 8 秒，请缩小样本或近重复扫描预算后重试。");
  };
  const snapshot = { a: captureComparisonDataset(request.a), b: captureComparisonDataset(request.b) };
  const idIssues: DatasetComparisonReport["idIssues"] = {
    duplicateIds: [],
    ambiguousIds: [],
    missingIds: [],
    removed: [],
    added: [],
  };
  const indexIds = (dataset: ComparisonDataset, side: "a" | "b") => {
    const map = new Map<string, ComparisonRecord[]>();
    for (const row of dataset.records) {
      if (row.id === null || row.id.trim() === "") {
        idIssues.missingIds.push(reference(row, side));
        continue;
      }
      const values = map.get(row.id) ?? [];
      values.push(row);
      map.set(row.id, values);
    }
    for (const [id, values] of map)
      if (values.length > 1) idIssues.duplicateIds.push({ side, id, keys: values.map((value) => value.key) });
    return map;
  };
  const indexA = indexIds(snapshot.a, "a"),
    indexB = indexIds(snapshot.b, "b");
  const pairs: RegressionPair[] = [];
  for (const id of new Set([...indexA.keys(), ...indexB.keys()])) {
    checkpoint();
    const a = indexA.get(id) ?? [],
      b = indexB.get(id) ?? [];
    if (!b.length) idIssues.removed.push(...a.map((row) => reference(row, "a")));
    if (!a.length) idIssues.added.push(...b.map((row) => reference(row, "b")));
    if (a.length > 1 || b.length > 1) {
      idIssues.ambiguousIds.push(id);
      continue;
    }
    if (a.length === 1 && b.length === 1) pairs.push(comparePair(id, a[0], b[0], config, budget, checkpoint));
  }
  const scope: DatasetComparisonReport["scope"] = {
    recordsA: snapshot.a.records.length,
    recordsB: snapshot.b.records.length,
    duplicateExcluded: [],
    nearExcluded: [],
    potentialPairs: 0,
    visitedPairs: 0,
    scoredPairs: 0,
    skippedExact: 0,
    skippedSizeBound: 0,
    candidateCount: 0,
    candidatesOmitted: 0,
    scanComplete: true,
    distanceCells: budget.cells,
  };
  const eligible = (dataset: ComparisonDataset, side: "a" | "b") =>
    dataset.records.flatMap((row): CandidateRecord[] => {
      checkpoint();
      const ref = reference(row, side);
      if (row.error || row.text === null) {
        scope.duplicateExcluded.push({ reference: ref, reason: row.error || "文本字段缺失" });
        return [];
      }
      const text = prepareComparisonText(row.text, config);
      if (Array.from(text).length > DATASET_COMPARISON_LIMITS.recordCodepoints) {
        scope.duplicateExcluded.push({ reference: ref, reason: "单条超过 8,192 个码点" });
        return [];
      }
      return [{ row, ref, text, features: featureSet(text, config) }];
    });
  const a = config.duplicateScope === "within-b" ? [] : eligible(snapshot.a, "a");
  const b = config.duplicateScope === "within-a" ? [] : eligible(snapshot.b, "b");
  const exact = new Map<string, ComparisonReference[]>();
  for (const row of [...a, ...b]) {
    const refs = exact.get(row.text) ?? [];
    refs.push(row.ref);
    exact.set(row.text, refs);
  }
  const exactDuplicates = [...exact]
    .filter(
      ([, refs]) =>
        refs.length > 1 &&
        (config.duplicateScope !== "cross" ||
          (refs.some((ref) => ref.side === "a") && refs.some((ref) => ref.side === "b"))),
    )
    .map(([text, records]) => ({ text, records }));
  const nearEligible = (rows: CandidateRecord[]) =>
    rows.filter((row) => {
      const reason = !row.features.size
        ? "单位数小于 n，没有近重复特征"
        : config.sameGroup && !row.row.group?.trim()
          ? "限定同分组时缺少分组值"
          : null;
      if (reason) scope.nearExcluded.push({ reference: row.ref, reason });
      return !reason;
    });
  const groupA = groupCandidates(nearEligible(a), config.sameGroup),
    groupB = groupCandidates(nearEligible(b), config.sameGroup);
  const blocks =
    config.duplicateScope === "cross"
      ? [...groupA].flatMap(([key, left]) =>
          groupB.has(key) ? [{ left, right: groupB.get(key)!, within: false }] : [],
        )
      : [...(config.duplicateScope === "within-a" ? groupA : groupB).values()].map((left) => ({
          left,
          right: left,
          within: true,
        }));
  scope.potentialPairs = blocks.reduce(
    (total, block) =>
      total +
      (block.within ? (block.left.length * (block.left.length - 1)) / 2 : block.left.length * block.right.length),
    0,
  );
  const nearDuplicates: NearDuplicateCandidate[] = [];
  scan: for (const block of blocks) {
    for (let i = 0; i < block.left.length; i++)
      for (let j = block.within ? i + 1 : 0; j < block.right.length; j++) {
        if (scope.visitedPairs >= config.pairBudget) break scan;
        if (scope.visitedPairs % 128 === 0) checkpoint();
        scope.visitedPairs++;
        const left = block.left[i],
          right = block.right[j];
        if (left.text === right.text) {
          scope.skippedExact++;
          continue;
        }
        if (
          Math.min(left.features.size, right.features.size) / Math.max(left.features.size, right.features.size) <
          config.jaccardThreshold
        ) {
          scope.skippedSizeBound++;
          continue;
        }
        scope.scoredPairs++;
        let intersection = 0;
        const sharedGrams: string[][] = [];
        const smaller = left.features.size < right.features.size ? left.features : right.features,
          other = smaller === left.features ? right.features : left.features;
        for (const key of smaller)
          if (other.has(key)) {
            intersection++;
            if (sharedGrams.length < 6) sharedGrams.push(JSON.parse(key));
          }
        const union = left.features.size + right.features.size - intersection,
          jaccard = intersection / union;
        if (jaccard >= config.jaccardThreshold) {
          scope.candidateCount++;
          if (nearDuplicates.length < DATASET_COMPARISON_LIMITS.candidates)
            nearDuplicates.push({
              left: left.ref,
              right: right.ref,
              jaccard,
              intersection,
              union,
              leftFeatures: left.features.size,
              rightFeatures: right.features.size,
              sharedGrams,
            });
        }
      }
  }
  scope.scanComplete = scope.visitedPairs === scope.potentialPairs;
  scope.candidatesOmitted = scope.candidateCount - nearDuplicates.length;
  nearDuplicates.sort((left, right) => right.jaccard - left.jaccard);
  checkpoint();
  return {
    schema: "nlp-dataset-comparison/v1",
    createdAt: new Date().toISOString(),
    elapsedMs: now() - start,
    config,
    snapshot,
    methods: DATASET_COMPARISON_METHODS,
    idIssues,
    pairs,
    exactDuplicates,
    nearDuplicates,
    scope,
  };
}

/** Review candidates and unscored/missing records are exportable cases, not model correctness labels. */
export function comparisonFailureCases(report: DatasetComparisonReport) {
  const find = (side: "a" | "b", key: string) => report.snapshot[side].records.find((row) => row.key === key);
  return {
    schema: "nlp-dataset-review-cases/v1",
    createdAt: report.createdAt,
    config: report.config,
    manifests: { a: report.snapshot.a.manifest, b: report.snapshot.b.manifest },
    pairs: report.pairs
      .filter((pair) => pair.status === "review" || pair.status === "unscored")
      .map((pair) => ({ ...pair, before: find("a", pair.beforeKey), after: find("b", pair.afterKey) })),
    missingOrAdded: [...report.idIssues.removed, ...report.idIssues.added, ...report.idIssues.missingIds].map(
      (ref) => ({ ...ref, record: find(ref.side, ref.key) }),
    ),
    duplicateIds: report.idIssues.duplicateIds.map((issue) => ({
      ...issue,
      records: issue.keys.map((key) => find(issue.side, key)),
    })),
    scope: report.scope,
    interpretation:
      "Review candidates and unscored cases require inspection; no semantic correctness, recall, or deletion claim",
  };
}
