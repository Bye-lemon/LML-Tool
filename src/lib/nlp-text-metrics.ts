export type MetricUnit = "codepoint" | "grapheme" | "word";
export type MetricMode = "distance" | "distribution";
export interface TextMetricOptions {
  unit: MetricUnit;
  normalization: "none" | "NFC" | "NFD" | "NFKC" | "NFKD";
  lowercase: boolean;
  whitespace: "preserve" | "collapse" | "remove";
  wordTokenizer: "intl" | "whitespace";
  locale: "zh" | "en";
  ngram: number;
}
export const DEFAULT_METRIC_OPTIONS: TextMetricOptions = {
  unit: "codepoint",
  normalization: "none",
  lowercase: false,
  whitespace: "preserve",
  wordTokenizer: "intl",
  locale: "zh",
  ngram: 1,
};
export const METRIC_LIMITS = {
  sourceBytes: 65536,
  units: 32768,
  distanceUnits: 8192,
  distanceCells: 4_000_000,
  timeoutMs: 2500,
};
export interface TextMetricRequest {
  mode: MetricMode;
  before: string;
  after: string;
  options: TextMetricOptions;
}
export interface PreparedMetricText {
  source: string;
  prepared: string;
  units: string[];
  sourceCodepoints: number;
  preparedCodepoints: number;
  uniqueUnits: number;
  typeTokenRatio: number | null;
  resolvedLocale: string | null;
}
export interface TextDistances {
  levenshtein: number;
  levenshteinSimilarity: number;
  damerauLevenshtein: number;
  damerauSimilarity: number;
  lcsLength: number;
  lcsIndelDistance: number;
  lcsSimilarity: number;
  jaro: number;
  jaroWinkler: number;
}
export interface DistributionFeature {
  feature: string[];
  beforeCount: number;
  afterCount: number;
  beforeProbability: number;
  afterProbability: number;
  delta: number;
  jsContribution: number | null;
}
export interface TextDistribution {
  beforeTotal: number;
  afterTotal: number;
  beforeUnique: number;
  afterUnique: number;
  shared: number;
  union: number;
  beforeCoverage: number | null;
  afterCoverage: number | null;
  jensenShannonDivergence: number | null;
  jensenShannonDistance: number | null;
  frequencyCosine: number | null;
  setJaccard: number | null;
  totalVariation: number | null;
  beforeEntropy: number | null;
  afterEntropy: number | null;
  features: DistributionFeature[];
}
export interface TextMetricReport {
  schemaVersion: "nlp-text-metrics/v1";
  mode: MetricMode;
  parameters: TextMetricOptions;
  methods: typeof METRIC_METHODS;
  input: { before: PreparedMetricText; after: PreparedMetricText };
  distances?: TextDistances;
  distribution?: TextDistribution;
  elapsedMs: number;
}
export const METRIC_METHODS = {
  preprocessingOrder: [
    "Unicode normalization",
    "ECMAScript toLowerCase (not full case folding)",
    "ECMAScript whitespace",
    "unit segmentation",
  ],
  whitespaceCollapse: "trim then replace /\\s+/gu with one U+0020",
  wordSegmentation: "intl: Intl.Segmenter word, isWordLike only; whitespace: split on /\\s+/u, punctuation retained",
  segmentationReproducibility: "Intl segmentation depends on runtime ICU; exported unit arrays are authoritative",
  levenshtein: "insert/delete/substitute each cost 1; similarity=1-distance/max(n,m)",
  damerauLevenshtein:
    "unrestricted adjacent transpositions, unit cost; full last-occurrence DP, not OSA; similarity=1-distance/max(n,m)",
  lcs: "longest common subsequence; indel distance=n+m-2*LCS; similarity=2*LCS/(n+m)",
  jaroWinkler: "Jaro matching radius=max(0,floor(max(n,m)/2)-1); prefix<=4; weight=0.1; prefix boost iff Jaro>0.7",
  ngram: "contiguous units, no boundary padding; JSON arrays distinguish feature boundaries",
  jensenShannon:
    "divergence=(KL2(P||M)+KL2(Q||M))/2; M=(P+Q)/2; zero terms contribute 0; no smoothing; distance=sqrt(divergence)",
  frequencyCosine: "dot(raw counts)/(L2(left)*L2(right)); lexical frequency similarity, not semantic similarity",
  jaccard: "size(feature set intersection)/size(feature set union)",
  coverage: "shared distinct ngrams / distinct ngrams of the named side",
  totalVariation: "sum(abs(P-Q))/2",
  emptyConvention:
    "distance(empty,empty)=0 and normalized sequence similarity=1; distribution scores are null when either side has no ngrams",
} as const;

export function prepareMetricText(source: string, options: TextMetricOptions): PreparedMetricText {
  if (new TextEncoder().encode(source).length > METRIC_LIMITS.sourceBytes)
    throw new Error("每侧输入最多 64 KiB，请缩小范围。");
  let prepared = options.normalization === "none" ? source : source.normalize(options.normalization);
  if (options.lowercase) prepared = prepared.toLowerCase();
  if (options.whitespace === "collapse") prepared = prepared.trim().replace(/\s+/gu, " ");
  if (options.whitespace === "remove") prepared = prepared.replace(/\s+/gu, "");
  let units: string[],
    resolvedLocale: string | null = null;
  if (options.unit === "codepoint") units = Array.from(prepared);
  else if (options.unit === "word" && options.wordTokenizer === "whitespace")
    units = prepared.trim() ? prepared.trim().split(/\s+/u) : [];
  else {
    const segmenter = new Intl.Segmenter(options.locale, {
      granularity: options.unit === "word" ? "word" : "grapheme",
    });
    resolvedLocale = segmenter.resolvedOptions().locale;
    units = [];
    for (const part of segmenter.segment(prepared)) {
      if (options.unit !== "word" || part.isWordLike) units.push(part.segment);
      if (units.length > METRIC_LIMITS.units)
        throw new Error("预处理后的序列超过 32,768 个单元，请缩小范围或使用词粒度。");
    }
  }
  if (units.length > METRIC_LIMITS.units) throw new Error("预处理后的序列超过 32,768 个单元，请缩小范围或使用词粒度。");
  const uniqueUnits = new Set(units).size;
  return {
    source,
    prepared,
    units,
    sourceCodepoints: Array.from(source).length,
    preparedCodepoints: Array.from(prepared).length,
    uniqueUnits,
    typeTokenRatio: units.length ? uniqueUnits / units.length : null,
    resolvedLocale,
  };
}

/** Full Damerau-Levenshtein last-occurrence recurrence allows a substring to be
 * edited more than once. OSA's three-row transposition shortcut is not used. */
export function sequenceDistances(a: string[], b: string[], checkpoint: () => void = () => {}): TextDistances {
  const n = a.length,
    m = b.length,
    max = Math.max(n, m);
  if (max > METRIC_LIMITS.distanceUnits || n * m > METRIC_LIMITS.distanceCells)
    throw new Error(
      "距离计算超过容量：每侧最多 8,192 个单元，左右长度乘积最多 4,000,000。请缩小文本或切换词粒度；分布表征不受乘积限制。",
    );
  const width = m + 2,
    sentinel = n + m;
  const dl = new Uint32Array((n + 2) * width);
  dl[0] = sentinel;
  for (let i = 0; i <= n; i++) {
    dl[(i + 1) * width] = sentinel;
    dl[(i + 1) * width + 1] = i;
  }
  for (let j = 0; j <= m; j++) {
    dl[j + 1] = sentinel;
    dl[width + j + 1] = j;
  }
  let levPrevious = Uint32Array.from({ length: m + 1 }, (_, j) => j),
    levCurrent = new Uint32Array(m + 1);
  let lcsPrevious = new Uint32Array(m + 1),
    lcsCurrent = new Uint32Array(m + 1);
  const lastRows = new Map<string, number>();
  for (let i = 1; i <= n; i++) {
    checkpoint();
    let lastColumn = 0;
    levCurrent[0] = i;
    lcsCurrent[0] = 0;
    for (let j = 1; j <= m; j++) {
      const earlierRow = lastRows.get(b[j - 1]) ?? 0,
        earlierColumn = lastColumn;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      if (!cost) lastColumn = j;
      dl[(i + 1) * width + j + 1] = Math.min(
        dl[i * width + j] + cost,
        dl[(i + 1) * width + j] + 1,
        dl[i * width + j + 1] + 1,
        dl[earlierRow * width + earlierColumn] + i - earlierRow - 1 + 1 + j - earlierColumn - 1,
      );
      levCurrent[j] = Math.min(levPrevious[j] + 1, levCurrent[j - 1] + 1, levPrevious[j - 1] + cost);
      lcsCurrent[j] = !cost ? lcsPrevious[j - 1] + 1 : Math.max(lcsPrevious[j], lcsCurrent[j - 1]);
    }
    lastRows.set(a[i - 1], i);
    [levCurrent, levPrevious] = [levPrevious, levCurrent];
    [lcsCurrent, lcsPrevious] = [lcsPrevious, lcsCurrent];
  }
  const levenshtein = levPrevious[m],
    damerauLevenshtein = dl[(n + 1) * width + m + 1],
    lcsLength = lcsPrevious[m];
  const jaro = jaroSimilarity(a, b, checkpoint);
  let prefix = 0;
  while (prefix < Math.min(4, n, m) && a[prefix] === b[prefix]) prefix++;
  return {
    levenshtein,
    levenshteinSimilarity: max ? 1 - levenshtein / max : 1,
    damerauLevenshtein,
    damerauSimilarity: max ? 1 - damerauLevenshtein / max : 1,
    lcsLength,
    lcsIndelDistance: n + m - 2 * lcsLength,
    lcsSimilarity: n + m ? (2 * lcsLength) / (n + m) : 1,
    jaro,
    jaroWinkler: jaro > 0.7 ? jaro + prefix * 0.1 * (1 - jaro) : jaro,
  };
}

function jaroSimilarity(a: string[], b: string[], checkpoint: () => void) {
  if (!a.length || !b.length) return a.length === b.length ? 1 : 0;
  const radius = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const left = new Uint8Array(a.length),
    right = new Uint8Array(b.length);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    checkpoint();
    for (let j = Math.max(0, i - radius); j < Math.min(b.length, i + radius + 1); j++) {
      if (!right[j] && a[i] === b[j]) {
        left[i] = 1;
        right[j] = 1;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let j = 0,
    mismatches = 0;
  for (let i = 0; i < a.length; i++)
    if (left[i]) {
      while (!right[j]) j++;
      if (a[i] !== b[j]) mismatches++;
      j++;
    }
  return (matches / a.length + matches / b.length + (matches - mismatches / 2) / matches) / 3;
}

export function compareUnitDistributions(
  a: string[],
  b: string[],
  ngram: number,
  checkpoint: () => void = () => {},
): TextDistribution {
  if (!Number.isInteger(ngram) || ngram < 1 || ngram > 5) throw new Error("n-gram 必须是 1–5 的整数。");
  const frequencies = (units: string[]) => {
    const counts = new Map<string, number>();
    for (let i = 0; i <= units.length - ngram; i++) {
      if (i % 256 === 0) checkpoint();
      const key = JSON.stringify(units.slice(i, i + ngram));
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };
  const p = frequencies(a),
    q = frequencies(b),
    keys = new Set([...p.keys(), ...q.keys()]);
  const beforeTotal = Math.max(0, a.length - ngram + 1),
    afterTotal = Math.max(0, b.length - ngram + 1);
  const defined = beforeTotal > 0 && afterTotal > 0;
  let shared = 0,
    dot = 0,
    normP = 0,
    normQ = 0,
    js = 0,
    tv = 0,
    entropyP = 0,
    entropyQ = 0;
  const features: DistributionFeature[] = [];
  for (const key of keys) {
    if (features.length % 256 === 0) checkpoint();
    const beforeCount = p.get(key) ?? 0,
      afterCount = q.get(key) ?? 0;
    const pp = beforeTotal ? beforeCount / beforeTotal : 0,
      qq = afterTotal ? afterCount / afterTotal : 0,
      mm = (pp + qq) / 2;
    const contribution = defined ? ((pp ? pp * Math.log2(pp / mm) : 0) + (qq ? qq * Math.log2(qq / mm) : 0)) / 2 : null;
    if (beforeCount && afterCount) shared++;
    dot += beforeCount * afterCount;
    normP += beforeCount ** 2;
    normQ += afterCount ** 2;
    js += contribution ?? 0;
    tv += Math.abs(pp - qq) / 2;
    if (pp) entropyP -= pp * Math.log2(pp);
    if (qq) entropyQ -= qq * Math.log2(qq);
    features.push({
      feature: JSON.parse(key),
      beforeCount,
      afterCount,
      beforeProbability: pp,
      afterProbability: qq,
      delta: qq - pp,
      jsContribution: contribution,
    });
  }
  features.sort(
    (x, y) => Math.abs(y.delta) - Math.abs(x.delta) || (JSON.stringify(x.feature) < JSON.stringify(y.feature) ? -1 : 1),
  );
  js = Math.max(0, Math.min(1, js));
  return {
    beforeTotal,
    afterTotal,
    beforeUnique: p.size,
    afterUnique: q.size,
    shared,
    union: keys.size,
    beforeCoverage: p.size ? shared / p.size : null,
    afterCoverage: q.size ? shared / q.size : null,
    jensenShannonDivergence: defined ? js : null,
    jensenShannonDistance: defined ? Math.sqrt(js) : null,
    frequencyCosine: defined ? Math.min(1, dot / Math.sqrt(normP * normQ)) : null,
    setJaccard: defined ? shared / keys.size : null,
    totalVariation: defined ? tv : null,
    beforeEntropy: beforeTotal ? entropyP : null,
    afterEntropy: afterTotal ? entropyQ : null,
    features,
  };
}

export function computeTextMetrics(request: TextMetricRequest, now = () => performance.now()): TextMetricReport {
  const started = now();
  const checkpoint = () => {
    if (now() - started > METRIC_LIMITS.timeoutMs) throw new Error("指标计算超过 2.5 秒预算，请缩小文本或切换词粒度。");
  };
  const options = request.options;
  if (
    !["distance", "distribution"].includes(request.mode) ||
    !["codepoint", "grapheme", "word"].includes(options.unit) ||
    !["none", "NFC", "NFD", "NFKC", "NFKD"].includes(options.normalization) ||
    !["preserve", "collapse", "remove"].includes(options.whitespace) ||
    !["intl", "whitespace"].includes(options.wordTokenizer) ||
    !["zh", "en"].includes(options.locale) ||
    typeof options.lowercase !== "boolean" ||
    !Number.isInteger(options.ngram) ||
    options.ngram < 1 ||
    options.ngram > 5
  )
    throw new Error("指标参数无效。");
  const before = prepareMetricText(request.before, options),
    after = prepareMetricText(request.after, options);
  checkpoint();
  const result =
    request.mode === "distance"
      ? { distances: sequenceDistances(before.units, after.units, checkpoint) }
      : { distribution: compareUnitDistributions(before.units, after.units, options.ngram, checkpoint) };
  checkpoint();
  return {
    schemaVersion: "nlp-text-metrics/v1",
    mode: request.mode,
    parameters: { ...options },
    methods: METRIC_METHODS,
    input: { before, after },
    ...result,
    elapsedMs: now() - started,
  };
}
