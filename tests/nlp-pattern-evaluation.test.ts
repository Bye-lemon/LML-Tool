import { describe, expect, it } from "vitest";
import {
  compareEvaluation,
  DEFAULT_EVALUATION_RULE,
  DEFAULT_EVALUATION_SETTINGS,
  evaluatePatternCase,
  evaluationCounts,
  evaluationTimingByLength,
  exportEvaluation,
  parseEvaluationReplay,
  parseExpectedSpans,
  scoreStrictSpans,
  summarizeEvaluation,
  validateEvaluationRequest,
  type EvaluationCase,
  type EvaluationReport,
  type EvaluationRow,
  type EvaluationRule,
} from "@/lib/nlp-pattern-evaluation";

const sample = (text: string, expected: unknown): EvaluationCase => ({
  key: "0:1",
  file: "test.jsonl",
  line: 1,
  text,
  expected,
  error: null,
});
const rule = (source: string, rest: Partial<EvaluationRule> = {}): EvaluationRule => ({
  ...DEFAULT_EVALUATION_RULE,
  source,
  ...rest,
});
it("groups actual timings by UTF16 length and never treats failed or unrun cases as fast matches", () => {
  const success = {
    status: "ok" as const,
    gold: [],
    predictions: [],
    tp: [],
    fp: [],
    fn: [],
    compileMs: 2,
    matchMs: 3,
  };
  const rows: EvaluationRow[] = [
    { sample: sample("😀".repeat(64), []), current: success },
    { sample: sample("x".repeat(128), []), current: { ...success, compileMs: 0, matchMs: 0 } },
    { sample: sample("x".repeat(128), []), current: { status: "timeout", error: "timeout" } },
    { sample: sample("x".repeat(129), []), current: { status: "not-run", error: "budget" } },
  ];
  const timing = evaluationTimingByLength(rows, "current");
  expect(timing[0]).toMatchObject({
    label: "1–128",
    selected: 3,
    successful: 2,
    failed: 1,
    timeouts: 1,
    compileMeanMs: 1,
    matchP50Ms: 0,
    matchP95Ms: 3,
    matchMaxMs: 3,
  });
  expect(timing[1]).toMatchObject({ label: "129–512", successful: 0, matchP50Ms: null, matchMaxMs: null });
  expect(evaluationTimingByLength(rows, "baseline")).toEqual([]);
});
describe("strict span evaluation", () => {
  it("matches coordinates one-to-one, with no credit for partial overlap or duplicate predictions", () => {
    const gold = [
      { start: 0, end: 3 },
      { start: 5, end: 8 },
    ];
    const score = scoreStrictSpans(
      gold,
      [
        { start: 0, end: 3 },
        { start: 0, end: 3 },
        { start: 5, end: 7 },
      ],
      false,
    );
    expect([score.tp.length, score.fp.length, score.fn.length]).toEqual([1, 2, 1]);
    expect(evaluationCounts(1, 2, 1)).toEqual({ tp: 1, fp: 2, fn: 1, precision: 1 / 3, recall: 1 / 2, f1: 2 / 5 });
    expect(scoreStrictSpans([gold[0], gold[0]], [gold[0]], false).fn).toHaveLength(1);
  });
  it("makes missing denominators explicit without awarding an empty dataset a perfect span score", () => {
    expect(evaluationCounts(0, 0, 0)).toMatchObject({ precision: null, recall: null, f1: null });
    expect(evaluationCounts(0, 0, 2)).toMatchObject({ precision: null, recall: 0, f1: 0 });
    expect(evaluationCounts(0, 3, 0)).toMatchObject({ precision: 0, recall: null, f1: 0 });
  });
  it("supports explicit label-aware matching while preserving labels for review", () => {
    const gold = [{ start: 0, end: 1, label: "person" }],
      predicted = [{ start: 0, end: 1, label: "model" }];
    expect(scoreStrictSpans(gold, predicted, false).tp).toHaveLength(1);
    expect(scoreStrictSpans(gold, predicted, true)).toEqual({ tp: [], fp: predicted, fn: gold });
  });
  it("converts codepoint coordinates around astral text and validates every gold span", () => {
    expect(parseExpectedSpans("👋Qwen", '[{"start":1,"end":5,"label":"model"}]', "codepoint")).toEqual([
      { start: 2, end: 6, label: "model" },
    ]);
    expect(
      parseExpectedSpans(
        "👋Qwen",
        [
          [2, 6],
          [6, 6],
        ],
        "utf16",
      ),
    ).toEqual([
      { start: 2, end: 6 },
      { start: 6, end: 6 },
    ]);
    for (const value of [undefined, null, "bad JSON", [{ start: -1, end: 2 }], [[1, 2]], [[0, 99]], [[1.5, 2]]])
      expect(() => parseExpectedSpans("👋Qwen", value, "utf16")).toThrow();
    expect(parseExpectedSpans("", [], "utf16")).toEqual([]);
    expect(parseExpectedSpans("👋Qwen", [{ start: 2n, end: 6n }], "utf16")).toEqual([{ start: 2, end: 6 }]);
    expect(parseExpectedSpans("👋Qwen", '[{"start":"2","end":"6"}]', "utf16")).toEqual([{ start: 2, end: 6 }]);
    expect(() => parseExpectedSpans("text", [{ start: 0n, end: 9007199254740993n }], "utf16")).toThrow();
  });
  it("runs actual regex, KMP, AC overlap and glob engines against the same strict scorer", () => {
    const text = "ushers";
    const gold = [
      { start: 1, end: 4 },
      { start: 2, end: 4 },
      { start: 2, end: 6 },
    ];
    const ac = evaluatePatternCase(
      sample(text, gold),
      rule("he\nshe\nhers", { method: "aho" }),
      DEFAULT_EVALUATION_SETTINGS,
    );
    expect(ac.status).toBe("ok");
    if (ac.status !== "ok") return;
    expect(ac.tp).toHaveLength(3);
    expect(ac.fp).toEqual([]);
    expect(ac.fn).toEqual([]);
    const kmp = evaluatePatternCase(
      sample("👋Qwen", [[2, 6]]),
      rule("Qwen", { method: "kmp" }),
      DEFAULT_EVALUATION_SETTINGS,
    );
    expect(kmp).toMatchObject({ status: "ok", tp: [{ start: 2, end: 6 }] });
    expect(
      evaluatePatternCase(
        sample("a\n👋", [
          [0, 1],
          [2, 4],
        ]),
        rule(".", { flags: "u" }),
        DEFAULT_EVALUATION_SETTINGS,
      ),
    ).toMatchObject({ status: "ok", fp: [], fn: [] });
    expect(
      evaluatePatternCase(
        sample("data/a.jsonl\nother.txt", [[0, 12]]),
        rule("data/**/*.jsonl", { method: "glob" }),
        DEFAULT_EVALUATION_SETTINGS,
      ),
    ).toMatchObject({ status: "ok", fp: [], fn: [] });
    expect(ac.compileMs).toBeGreaterThanOrEqual(0);
    expect(ac.matchMs).toBeGreaterThanOrEqual(0);
  });
  it("advances zero-width Unicode matches and preserves sticky semantics", () => {
    expect(
      evaluatePatternCase(
        sample("👋", [
          [0, 0],
          [2, 2],
        ]),
        rule("(?:)", { flags: "u" }),
        DEFAULT_EVALUATION_SETTINGS,
      ),
    ).toMatchObject({ status: "ok", fp: [], fn: [] });
    expect(evaluatePatternCase(sample("ba", []), rule("a", { flags: "y" }), DEFAULT_EVALUATION_SETTINGS)).toMatchObject(
      { status: "ok", predictions: [] },
    );
  });
  it("retains invalid annotations, compile errors and output caps as failures rather than empty predictions", () => {
    expect(evaluatePatternCase(sample("abc", null), rule("a"), DEFAULT_EVALUATION_SETTINGS).status).toBe(
      "invalid-gold",
    );
    expect(evaluatePatternCase(sample("abc", []), rule("["), DEFAULT_EVALUATION_SETTINGS).status).toBe("compile-error");
    expect(evaluatePatternCase(sample("a".repeat(2001), []), rule("a"), DEFAULT_EVALUATION_SETTINGS).status).toBe(
      "limit",
    );
    expect(
      evaluatePatternCase({ ...sample("abc", []), error: "broken record" }, rule("a"), DEFAULT_EVALUATION_SETTINGS)
        .status,
    ).toBe("input-error");
  });
  it("scores failed variants separately and compares only the jointly successful population", () => {
    const empty = evaluatePatternCase(sample("b", []), rule("a"), DEFAULT_EVALUATION_SETTINGS);
    const hit = evaluatePatternCase(sample("a", [[0, 1]]), rule("a"), DEFAULT_EVALUATION_SETTINGS);
    const rows: EvaluationRow[] = [
      { sample: sample("b", []), current: empty, baseline: empty },
      { sample: sample("a", [[0, 1]]), current: { status: "timeout", error: "timeout" }, baseline: hit },
    ];
    expect(summarizeEvaluation(rows, "current")).toMatchObject({
      successful: 1,
      failed: 1,
      emptyCorrect: 1,
      tp: 0,
      fp: 0,
      fn: 0,
      f1: null,
    });
    expect(compareEvaluation(rows)).toMatchObject({ records: 1, deltaF1: null, baseline: { tp: 0, f1: null } });
  });
  it("exports exact failing cases and replays validated inputs instead of trusting imported scores", () => {
    const row: EvaluationRow = {
      sample: sample("Qwen3", [[0, 5]]),
      current: evaluatePatternCase(sample("Qwen3", [[0, 5]]), rule("Qwen"), DEFAULT_EVALUATION_SETTINGS),
    };
    const report: EvaluationReport = {
      schema: "lml-pattern-evaluation",
      version: 1,
      engineVersion: 1,
      createdAt: "2026-09-05",
      elapsedMs: 2,
      request: { current: rule("Qwen"), settings: DEFAULT_EVALUATION_SETTINGS, manifest: { fingerprint: "sample" } },
      rows: [row],
    };
    const exported = JSON.parse(exportEvaluation(report, true));
    exported.rows[0].current = { status: "ok", tp: ["fabricated"] };
    const replay = parseEvaluationReplay(JSON.stringify(exported));
    expect(replay.cases).toEqual([row.sample]);
    expect(replay.current.source).toBe("Qwen");
    expect(evaluatePatternCase(replay.cases[0], replay.current, replay.settings)).toMatchObject({
      status: "ok",
      tp: [],
      fp: [{ start: 0, end: 4 }],
      fn: [{ start: 0, end: 5 }],
    });
    exported.version = 99;
    expect(() => parseEvaluationReplay(JSON.stringify(exported))).toThrow();
  });
  it("rejects unsupported settings and batch capacities before dispatch", () => {
    const request = {
      cases: [sample("a", [])],
      current: rule("a"),
      settings: DEFAULT_EVALUATION_SETTINGS,
      manifest: {},
    };
    expect(() => validateEvaluationRequest({ ...request, cases: [request.cases[0], request.cases[0]] })).toThrow(/key/);
    expect(() =>
      validateEvaluationRequest({ ...request, settings: { ...request.settings, caseTimeoutMs: 1 } }),
    ).toThrow(/50/);
    expect(() =>
      validateEvaluationRequest({ ...request, current: { ...request.current, method: "re2" as "regex" } }),
    ).toThrow();
  });
  it("preserves Parquet int64 annotation coordinates through a JSON replay round-trip", () => {
    const row = sample("👋Qwen", [{ start: 2n, end: 6n }]);
    const current = rule("Qwen");
    const report: EvaluationReport = {
      schema: "lml-pattern-evaluation",
      version: 1,
      engineVersion: 1,
      createdAt: "2026-09-05",
      elapsedMs: 1,
      request: { current, settings: DEFAULT_EVALUATION_SETTINGS, manifest: {} },
      rows: [{ sample: row, current: evaluatePatternCase(row, current, DEFAULT_EVALUATION_SETTINGS) }],
    };
    const replay = parseEvaluationReplay(exportEvaluation(report));
    expect(evaluatePatternCase(replay.cases[0], replay.current, replay.settings)).toMatchObject({
      status: "ok",
      fp: [],
      fn: [],
      tp: [{ start: 2, end: 6 }],
    });
  });
});
