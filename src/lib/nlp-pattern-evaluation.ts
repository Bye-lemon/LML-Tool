import { runPatternMatching, type PatternRequest } from "./nlp-pattern";

export const EVALUATION_LIMITS = {
  records: 5000,
  text: 65536,
  totalText: 4 * 1024 * 1024,
  spans: 2000,
  goldJson: 262144,
  replayBytes: 24 * 1024 * 1024,
} as const;
export type EvaluationRule = {
  method: "regex" | PatternRequest["method"];
  source: string;
  flags: string;
  format: "lines" | "json";
  overlap: PatternRequest["overlap"];
  ignoreAsciiCase: boolean;
  label: string;
};
export type EvaluationSpan = { start: number; end: number; label?: string };
export type EvaluationSettings = {
  goldField: string;
  coordinates: "utf16" | "codepoint";
  matchLabels: boolean;
  caseTimeoutMs: number;
  totalBudgetMs: number;
};
export type EvaluationCase = {
  key: string;
  file: string;
  line: number;
  text: string | null;
  expected: unknown;
  error: string | null;
};
export type EvaluationFailureStatus =
  | "input-error"
  | "invalid-gold"
  | "compile-error"
  | "match-error"
  | "limit"
  | "timeout"
  | "not-run";
export type EvaluationSuccess = {
  status: "ok";
  gold: EvaluationSpan[];
  predictions: EvaluationSpan[];
  tp: EvaluationSpan[];
  fp: EvaluationSpan[];
  fn: EvaluationSpan[];
  compileMs: number;
  matchMs: number;
};
export type EvaluationOutcome =
  | EvaluationSuccess
  | { status: EvaluationFailureStatus; error: string; compileMs?: number; matchMs?: number };
export type EvaluationRow = { sample: EvaluationCase; current: EvaluationOutcome; baseline?: EvaluationOutcome };
export type EvaluationRequest = {
  cases: EvaluationCase[];
  current: EvaluationRule;
  baseline?: EvaluationRule;
  settings: EvaluationSettings;
  manifest: unknown;
};
export type EvaluationCounts = {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
};
export type EvaluationReport = {
  schema: "lml-pattern-evaluation";
  version: 1;
  engineVersion: 1;
  createdAt: string;
  request: Omit<EvaluationRequest, "cases">;
  rows: EvaluationRow[];
  elapsedMs: number;
};

export const DEFAULT_EVALUATION_RULE: EvaluationRule = {
  method: "regex",
  source: "Qwen(?:3(?:-0\\.6B)?)?",
  flags: "u",
  format: "lines",
  overlap: "all",
  ignoreAsciiCase: false,
  label: "model",
};
export const DEFAULT_EVALUATION_SETTINGS: EvaluationSettings = {
  goldField: "expected_spans",
  coordinates: "utf16",
  matchLabels: false,
  caseTimeoutMs: 250,
  totalBudgetMs: 30000,
};
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function validateEvaluationRule(rule: unknown): asserts rule is EvaluationRule {
  if (!rule || typeof rule !== "object") throw new Error("规则配置必须为对象。");
  const r = rule as EvaluationRule;
  if (
    !["regex", "kmp", "aho", "glob"].includes(r.method) ||
    !["lines", "json"].includes(r.format) ||
    !["all", "leftmost-first", "leftmost-longest"].includes(r.overlap)
  )
    throw new Error("规则方法、格式或重叠策略无效。");
  if (typeof r.source !== "string" || !r.source || r.source.length > (r.method === "regex" ? 2048 : 65536))
    throw new Error("规则为空或超出长度上限。");
  if (
    typeof r.flags !== "string" ||
    r.flags.length > 6 ||
    typeof r.label !== "string" ||
    r.label.length > 128 ||
    typeof r.ignoreAsciiCase !== "boolean"
  )
    throw new Error("规则 flags、label 或大小写配置无效。");
}
export function validateEvaluationSettings(settings: EvaluationSettings) {
  if (
    !settings ||
    !["utf16", "codepoint"].includes(settings.coordinates) ||
    typeof settings.matchLabels !== "boolean" ||
    typeof settings.goldField !== "string" ||
    !settings.goldField ||
    settings.goldField.length > 256
  )
    throw new Error("标注字段或坐标约定无效。");
  if (
    !Number.isInteger(settings.caseTimeoutMs) ||
    settings.caseTimeoutMs < 50 ||
    settings.caseTimeoutMs > 2000 ||
    !Number.isInteger(settings.totalBudgetMs) ||
    settings.totalBudgetMs < 1000 ||
    settings.totalBudgetMs > 60000
  )
    throw new Error("单条预算需为 50–2,000 ms，整批预算为 1,000–60,000 ms。");
}
export function validateEvaluationRequest(request: EvaluationRequest) {
  validateEvaluationSettings(request.settings);
  validateEvaluationRule(request.current);
  if (request.baseline) validateEvaluationRule(request.baseline);
  if (!Array.isArray(request.cases) || !request.cases.length || request.cases.length > EVALUATION_LIMITS.records)
    throw new Error("评测需要 1–5,000 条记录。");
  let total = 0;
  let goldSpans = 0,
    goldJson = 0;
  const keys = new Set<string>();
  for (const row of request.cases) {
    if (
      !row ||
      typeof row.key !== "string" ||
      !row.key ||
      keys.has(row.key) ||
      typeof row.file !== "string" ||
      !Number.isInteger(row.line) ||
      row.line < 1 ||
      (row.text !== null && typeof row.text !== "string") ||
      (row.error !== null && typeof row.error !== "string")
    )
      throw new Error("样本标识、来源或文本格式无效，key 必须唯一。");
    keys.add(row.key);
    total += row.text?.length ?? 0;
    if (Array.isArray(row.expected)) goldSpans += row.expected.length;
    if (typeof row.expected === "string") goldJson += row.expected.length;
  }
  if (total > EVALUATION_LIMITS.totalText)
    throw new Error("本次实际采样文本合计超过 4 Mi 个 UTF-16 单元，请减少采样记录。");
  if (goldSpans > 50000 || goldJson > 4 * 1024 * 1024)
    throw new Error("整批标注上限为 50,000 个数组 span 或 4 Mi 个 JSON 字符，请减少采样记录。");
}

/** Gold remains a multiset: duplicate annotations need distinct predictions to count as distinct TP. */
export function parseExpectedSpans(
  text: string,
  value: unknown,
  coordinates: EvaluationSettings["coordinates"],
): EvaluationSpan[] {
  if (text.length > EVALUATION_LIMITS.text) throw new Error("单条文本超过 65,536 个 UTF-16 单元。");
  if (typeof value === "string") {
    if (value.length > EVALUATION_LIMITS.goldJson) throw new Error("标注 JSON 超过 256 Ki 个 UTF-16 单元。");
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error("标注字段不是有效 JSON 数组。");
    }
  }
  if (!Array.isArray(value) || value.length > EVALUATION_LIMITS.spans)
    throw new Error("标注必须为数组，最多 2,000 个 span；无标注请显式使用 []。");
  const boundaries = [0];
  if (coordinates === "codepoint")
    for (const character of text) boundaries.push(boundaries[boundaries.length - 1] + character.length);
  const limit = coordinates === "codepoint" ? boundaries.length - 1 : text.length;
  const splitsSurrogate = (offset: number) =>
    offset > 0 &&
    offset < text.length &&
    text.charCodeAt(offset - 1) >= 0xd800 &&
    text.charCodeAt(offset - 1) <= 0xdbff &&
    text.charCodeAt(offset) >= 0xdc00 &&
    text.charCodeAt(offset) <= 0xdfff;
  return value.map((raw, index) => {
    const row = Array.isArray(raw) && raw.length === 2 ? { start: raw[0], end: raw[1] } : raw;
    if (!row || typeof row !== "object" || Array.isArray(row))
      throw new Error(`标注 ${index + 1} 需要 {start,end,label?} 或 [start,end]。`);
    const record = row as Record<string, unknown>;
    const integer = (value: unknown): unknown =>
      typeof value === "bigint"
        ? Number(value)
        : typeof value === "string" && value.length <= 16 && /^(0|[1-9]\d*)$/.test(value)
          ? Number(value)
          : value;
    const start = integer(record.start),
      end = integer(record.end),
      label = record.label;
    if (
      typeof start !== "number" ||
      typeof end !== "number" ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > limit
    )
      throw new Error(`标注 ${index + 1} 的 [start,end) 超出文本或不是整数。`);
    if (label !== undefined && (typeof label !== "string" || label.length > 128))
      throw new Error(`标注 ${index + 1} 的 label 需为最多 128 字符的字符串。`);
    const from = coordinates === "codepoint" ? boundaries[start] : start;
    const to = coordinates === "codepoint" ? boundaries[end] : end;
    if (splitsSurrogate(from) || splitsSurrogate(to))
      throw new Error(`标注 ${index + 1} 切开了 UTF-16 代理对；请核对坐标约定。`);
    return { start: from, end: to, ...(label === undefined ? {} : { label: label as string }) };
  });
}
export function scoreStrictSpans(gold: EvaluationSpan[], predictions: EvaluationSpan[], matchLabels: boolean) {
  const key = (span: EvaluationSpan) =>
    JSON.stringify([span.start, span.end, ...(matchLabels ? [span.label ?? null] : [])]);
  const remaining = new Map<string, number[]>();
  gold.forEach((span, index) => {
    const k = key(span);
    const rows = remaining.get(k) ?? [];
    rows.push(index);
    remaining.set(k, rows);
  });
  const matched = new Set<number>();
  const tp: EvaluationSpan[] = [],
    fp: EvaluationSpan[] = [];
  predictions.forEach((span) => {
    const index = remaining.get(key(span))?.pop();
    if (index === undefined) fp.push(span);
    else {
      matched.add(index);
      tp.push(span);
    }
  });
  return { tp, fp, fn: gold.filter((_, index) => !matched.has(index)) };
}
export function evaluationCounts(tp: number, fp: number, fn: number): EvaluationCounts {
  return {
    tp,
    fp,
    fn,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    f1: 2 * tp + fp + fn ? (2 * tp) / (2 * tp + fp + fn) : null,
  };
}
export function summarizeEvaluation(rows: EvaluationRow[], variant: "current" | "baseline") {
  let tp = 0,
    fp = 0,
    fn = 0,
    successful = 0,
    emptyCorrect = 0,
    compileMs = 0,
    matchMs = 0;
  const failures: Partial<Record<EvaluationFailureStatus, number>> = {};
  for (const row of rows) {
    const result = row[variant];
    if (!result) continue;
    if (result.status !== "ok") {
      failures[result.status] = (failures[result.status] ?? 0) + 1;
      continue;
    }
    successful++;
    tp += result.tp.length;
    fp += result.fp.length;
    fn += result.fn.length;
    if (!result.gold.length && !result.predictions.length) emptyCorrect++;
    compileMs += result.compileMs;
    matchMs += result.matchMs;
  }
  return {
    ...evaluationCounts(tp, fp, fn),
    successful,
    failed: rows.filter((row) => row[variant] && row[variant]?.status !== "ok").length,
    emptyCorrect,
    failures,
    compileMs,
    matchMs,
  };
}
export function compareEvaluation(rows: EvaluationRow[]) {
  const paired = rows.filter((row) => row.current.status === "ok" && row.baseline?.status === "ok");
  const current = summarizeEvaluation(paired, "current"),
    baseline = summarizeEvaluation(paired, "baseline");
  return {
    records: paired.length,
    current,
    baseline,
    deltaF1: current.f1 === null || baseline.f1 === null ? null : current.f1 - baseline.f1,
  };
}

/** Observed corpus timings, not a synthetic complexity benchmark. Failures never become zero-time samples. */
export function evaluationTimingByLength(rows: EvaluationRow[], variant: "current" | "baseline") {
  const bounds = [0, 128, 512, 2048, 8192, 65536, Infinity];
  const labels = ["0", "1–128", "129–512", "513–2,048", "2,049–8,192", "8,193–65,536", ">65,536", "文本缺失"];
  return labels
    .map((label, index) => {
      const included = rows.filter(
        (row) =>
          row[variant] &&
          (row.sample.text === null
            ? index === 7
            : bounds.findIndex((end) => row.sample.text!.length <= end) === index),
      );
      const success = included.flatMap((row) => {
        const result = row[variant];
        return result?.status === "ok" ? [result] : [];
      });
      const matching = success.map((result) => result.matchMs).sort((a, b) => a - b);
      return {
        label,
        selected: included.length,
        successful: success.length,
        failed: included.length - success.length,
        timeouts: included.filter((row) => row[variant]?.status === "timeout").length,
        compileMeanMs: success.length
          ? success.reduce((sum, result) => sum + result.compileMs, 0) / success.length
          : null,
        matchP50Ms: matching.length ? matching[Math.ceil(matching.length * 0.5) - 1] : null,
        matchP95Ms: matching.length ? matching[Math.ceil(matching.length * 0.95) - 1] : null,
        matchMaxMs: matching.length ? matching[matching.length - 1] : null,
      };
    })
    .filter((bucket) => bucket.selected > 0);
}

/** Worker-only execution: never call this with user rules on the UI thread. */
export function evaluatePatternCase(
  sample: EvaluationCase,
  rule: EvaluationRule,
  settings: EvaluationSettings,
): EvaluationOutcome {
  if (sample.error || sample.text === null)
    return { status: "input-error", error: sample.error || "文本字段缺失或不是字符串。" };
  const text = sample.text;
  if (text.length > EVALUATION_LIMITS.text) return { status: "limit", error: "单条文本超过 65,536 个 UTF-16 单元。" };
  let gold: EvaluationSpan[];
  try {
    gold = parseExpectedSpans(text, sample.expected, settings.coordinates);
  } catch (error) {
    return { status: "invalid-gold", error: message(error) };
  }
  const start = performance.now();
  let expression: RegExp | undefined;
  let compileMs = 0;
  const request: PatternRequest = {
    method: rule.method === "regex" ? "kmp" : rule.method,
    text,
    patternSource: rule.source,
    patternFormat: rule.format,
    overlap: rule.overlap,
    ignoreAsciiCase: rule.ignoreAsciiCase,
  };
  try {
    validateEvaluationRule(rule);
    if (rule.method === "regex") {
      if (/[^gimsuy]/.test(rule.flags) || new Set(rule.flags).size !== rule.flags.length)
        throw new Error("JS Regex 标志仅支持不重复的 g i m s u y。");
      expression = new RegExp(rule.source, `${rule.flags.replaceAll("g", "")}g`);
    } else runPatternMatching({ ...request, text: "" });
    compileMs = performance.now() - start;
  } catch (error) {
    return { status: "compile-error", error: message(error), compileMs: performance.now() - start };
  }
  const matching = performance.now();
  let predictions: EvaluationSpan[];
  let matchMs = 0;
  try {
    if (expression) {
      predictions = [];
      let match: RegExpExecArray | null;
      while ((match = expression.exec(text)) !== null) {
        if (predictions.length >= EVALUATION_LIMITS.spans)
          return {
            status: "limit",
            error: "预测超过 2,000 个 span，本条不使用不完整结果评分。",
            compileMs,
            matchMs: performance.now() - matching,
          };
        predictions.push({
          start: match.index,
          end: match.index + match[0].length,
          ...(rule.label ? { label: rule.label } : {}),
        });
        if (!match[0].length)
          expression.lastIndex +=
            rule.flags.includes("u") && (text.codePointAt(expression.lastIndex) ?? 0) > 0xffff ? 2 : 1;
      }
      matchMs = performance.now() - matching;
    } else {
      const result = runPatternMatching(request);
      compileMs += result.stats.compileMs;
      matchMs = result.stats.searchMs + result.stats.resolveMs;
      if (result.matches.length > EVALUATION_LIMITS.spans)
        return { status: "limit", error: "预测超过 2,000 个 span，本条不使用不完整结果评分。", compileMs, matchMs };
      predictions = result.matches.map((span) => ({
        start: span.start,
        end: span.end,
        label: result.patterns[span.patternIndex].label,
      }));
    }
    return {
      status: "ok",
      gold,
      predictions,
      ...scoreStrictSpans(gold, predictions, settings.matchLabels),
      compileMs,
      matchMs,
    };
  } catch (error) {
    return { status: "match-error", error: message(error), compileMs, matchMs: performance.now() - matching };
  }
}

export function exportEvaluation(report: EvaluationReport, failuresOnly = false) {
  const rows = failuresOnly
    ? report.rows.filter(
        (row) =>
          row.current.status !== "ok" ||
          row.current.fp.length ||
          row.current.fn.length ||
          (row.baseline && (row.baseline.status !== "ok" || row.baseline.fp.length || row.baseline.fn.length)),
      )
    : report.rows;
  return JSON.stringify(
    {
      ...report,
      rows,
      exportScope: failuresOnly ? "failure-cases" : "all-cases",
      summary: {
        current: summarizeEvaluation(rows, "current"),
        baseline: report.request.baseline ? summarizeEvaluation(rows, "baseline") : undefined,
        comparison: report.request.baseline ? compareEvaluation(rows) : undefined,
        timingByLength: {
          current: evaluationTimingByLength(rows, "current"),
          baseline: report.request.baseline ? evaluationTimingByLength(rows, "baseline") : undefined,
        },
      },
      originalRecords: report.rows.length,
    },
    (_key, value: unknown) => (typeof value === "bigint" ? String(value) : value),
    2,
  );
}
export function parseEvaluationReplay(source: string): EvaluationRequest {
  if (source.length > EVALUATION_LIMITS.replayBytes) throw new Error("回放文件超过 24 Mi 个 UTF-16 单元。");
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error("回放文件不是有效 JSON。");
  }
  const record = value as Partial<EvaluationReport>;
  if (
    !record ||
    record.schema !== "lml-pattern-evaluation" ||
    record.version !== 1 ||
    record.engineVersion !== 1 ||
    !record.request ||
    !Array.isArray(record.rows)
  )
    throw new Error("仅接受本工具 version: 1 / engineVersion: 1 的评测报告或失败用例。");
  const request: EvaluationRequest = { ...record.request, cases: record.rows.map((row) => row.sample) };
  validateEvaluationRequest(request);
  return request;
}
