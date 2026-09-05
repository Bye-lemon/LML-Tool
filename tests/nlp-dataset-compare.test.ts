import { expect, it } from "vitest";
import {
  analyzeDatasetComparison,
  comparisonFailureCases,
  DEFAULT_DATASET_COMPARISON,
  validateDatasetComparison,
  type ComparisonRecord,
  type DatasetComparisonConfig,
} from "@/lib/nlp-dataset-compare";

const row = (
  key: string,
  text: string | null,
  id: string | null = key,
  group: string | null = null,
): ComparisonRecord => ({
  key,
  file: "fixture.jsonl",
  line: Number(key.replace(/\D/g, "")) || 1,
  text,
  id,
  group,
  error: null,
});
const run = (a: ComparisonRecord[], b: ComparisonRecord[], config: Partial<DatasetComparisonConfig> = {}) =>
  analyzeDatasetComparison({
    a: { records: a, manifest: { fixture: "a" } },
    b: { records: b, manifest: { fixture: "b" } },
    config: { ...DEFAULT_DATASET_COMPARISON, ...config },
  });

it("pairs unique exact IDs and preserves ambiguous, absent, added and removed records", () => {
  const report = run(
    [
      row("a1", "old", "ok"),
      row("a2", "first", "dup"),
      row("a3", "second", "dup"),
      row("a4", "removed", "gone"),
      row("a5", "no id", null),
    ],
    [row("b1", "new", "ok"), row("b2", "new duplicate target", "dup"), row("b3", "added", "new")],
  );
  expect(report.pairs.map((pair) => pair.id)).toEqual(["ok"]);
  expect(report.idIssues.duplicateIds).toEqual([{ side: "a", id: "dup", keys: ["a2", "a3"] }]);
  expect(report.idIssues.ambiguousIds).toEqual(["dup"]);
  expect(report.idIssues.removed.map((ref) => ref.id)).toEqual(["gone"]);
  expect(report.idIssues.added.map((ref) => ref.id)).toEqual(["new"]);
  expect(report.idIssues.missingIds[0].key).toBe("a5");
  expect(report.snapshot.a.records).toHaveLength(5);
});

it("uses codepoint distance and flags numeric and negation surfaces without semantic claims", () => {
  const report = run(
    [row("emoji", "👋a"), row("policy", "Pay 100 dollars. Do not retain records.")],
    [row("emoji", "👍a"), row("policy", "Pay 1000 dollars. Do retain records.")],
    { editThreshold: 1 },
  );
  expect(report.pairs[0]).toMatchObject({ distance: 1, beforeLength: 2, afterLength: 2, distanceRatio: 0.5 });
  expect(report.pairs[1].numbers).toEqual({ before: ["100"], after: ["1000"] });
  expect(report.pairs[1].negations).toEqual({ before: ["not"], after: [] });
  expect(report.pairs[1].reasons).toEqual(["数字表面序列变化", "否定提示词变化"]);
  expect(report.methods.negationCue).toContain("not syntactic scope");
});

it("retains raw text while declaring equality only after explicit preprocessing", () => {
  const before = "  ＡBC Cafe\u0301  ",
    after = "abc café";
  const report = run([row("1", before)], [row("1", after)], {
    normalization: "NFKC",
    lowercase: true,
    collapseWhitespace: true,
  });
  expect(report.pairs[0]).toMatchObject({ rawEqual: false, normalizedEqual: true, distance: 0, status: "changed" });
  expect(report.snapshot.a.records[0].text).toBe(before);
  expect(report.exactDuplicates[0].text).toBe(after);
  expect(report.exactDuplicates[0].records).toHaveLength(2);
});

it("groups exact copies within or across collections without materializing every duplicate pair", () => {
  const a = [row("a1", "copy"), row("a2", "copy"), row("a3", "A only")],
    b = [row("b1", "copy"), row("b2", "B only"), row("b3", "B only")];
  expect(run(a, b).exactDuplicates.map((group) => group.records.length)).toEqual([3]);
  expect(run(a, b, { duplicateScope: "within-a" }).exactDuplicates[0].records.every((ref) => ref.side === "a")).toBe(
    true,
  );
  expect(run(a, b, { duplicateScope: "within-b" }).exactDuplicates[0].text).toBe("B only");
});

it("returns Jaccard evidence for distinct strings with the same ngram set", () => {
  const report = run([row("a", "abab")], [row("b", "baba")], { ngram: 2, jaccardThreshold: 1 });
  expect(report.exactDuplicates).toEqual([]);
  expect(report.nearDuplicates[0]).toMatchObject({
    jaccard: 1,
    intersection: 2,
    union: 2,
    leftFeatures: 2,
    rightFeatures: 2,
  });
  expect(report.nearDuplicates[0].sharedGrams).toEqual([
    ["b", "a"],
    ["a", "b"],
  ]);
  expect(report.scope.scanComplete).toBe(true);
});

it("records an explicit bounded scan rather than implying full candidate recall", () => {
  const report = run([row("a1", "abcde"), row("a2", "xyzzz")], [row("b1", "abcdx"), row("b2", "xyzzq")], {
    ngram: 2,
    jaccardThreshold: 0.5,
    pairBudget: 1,
  });
  expect(report.scope).toMatchObject({ potentialPairs: 4, visitedPairs: 1, scoredPairs: 1, scanComplete: false });
  expect(report.nearDuplicates).toHaveLength(1);
  expect(report.nearDuplicates[0].jaccard).toBe(3 / 5);
});

it("applies same-group blocking only to near duplicates, with no short-text fallback", () => {
  const report = run(
    [row("a1", "abcde", null, "x"), row("a2", "short", null), row("a3", "ab", null, "x")],
    [row("b1", "abcdx", null, "x"), row("b2", "abcdy", null, "y"), row("b3", "short", null)],
    { sameGroup: true, ngram: 3, jaccardThreshold: 0.4 },
  );
  expect(report.scope.potentialPairs).toBe(1);
  expect(report.exactDuplicates[0].text).toBe("short");
  expect(report.nearDuplicates).toHaveLength(1);
});

it("reports unscored rows and exports actual failure-case inputs without dropping them", () => {
  const report = run(
    [row("long", "a".repeat(1500)), { ...row("invalid", null), error: "missing field" }],
    [row("long", "b".repeat(1500)), row("invalid", "valid")],
  );
  expect(report.pairs.every((pair) => pair.status === "unscored")).toBe(true);
  expect(report.pairs[0].error).toContain("2,000,000");
  const cases = comparisonFailureCases(report);
  expect(cases.pairs[0].before?.text).toHaveLength(1500);
  expect(cases.pairs[1].before?.error).toBe("missing field");
  expect(report.scope.duplicateExcluded).toHaveLength(1);
});

it("strips common boundaries exactly and enforces the aggregate DP budget", () => {
  const common = "prefix".repeat(550);
  const optimized = run([row("x", common + "A" + common)], [row("x", common + "B" + common)]);
  expect(optimized.pairs[0].distance).toBe(1);
  expect(optimized.scope.distanceCells).toBe(1);
  const report = run(
    Array.from({ length: 11 }, (_, index) => row(String(index), "a".repeat(1400))),
    Array.from({ length: 11 }, (_, index) => row(String(index), "b".repeat(1400))),
  );
  expect(report.pairs.filter((pair) => pair.status === "unscored")).toHaveLength(1);
  expect(report.pairs[10].error).toContain("20,000,000");
  expect(report.scope.distanceCells).toBe(19_600_000);
});

it("rejects oversized input, duplicate internal keys and invalid numeric parameters", () => {
  const request = {
    a: { records: [row("1", "a")], manifest: {} },
    b: { records: [], manifest: {} },
    config: { ...DEFAULT_DATASET_COMPARISON },
  };
  expect(() => validateDatasetComparison({ ...request, config: { ...request.config, jaccardThreshold: 0 } })).toThrow(
    "参数无效",
  );
  expect(() => validateDatasetComparison({ ...request, config: { ...request.config, pairBudget: 100001 } })).toThrow(
    "参数无效",
  );
  expect(() =>
    validateDatasetComparison({ ...request, a: { ...request.a, records: [row("1", "a"), row("1", "b")] } }),
  ).toThrow("key 不唯一");
  expect(() =>
    validateDatasetComparison({ ...request, a: { ...request.a, records: [row("1", "a".repeat(4_000_001))] } }),
  ).toThrow("4,000,000");
});

it("fails explicitly when the computational time budget expires", () => {
  let clock = 0;
  expect(() =>
    analyzeDatasetComparison(
      {
        a: { records: [row("1", "a")], manifest: {} },
        b: { records: [row("1", "b")], manifest: {} },
        config: { ...DEFAULT_DATASET_COMPARISON },
      },
      () => (clock += 9000),
    ),
  ).toThrow("8 秒");
});

it("checks JSON only when enabled and records syntax regressions on original text", () => {
  const a = [row("json", '{"amount":100}')],
    b = [row("json", '{"amount":100')];
  expect(run(a, b).pairs[0].json).toBeNull();
  const pair = run(a, b, { checkJson: true, editThreshold: 1 }).pairs[0];
  expect(pair.json).toMatchObject({
    before: { valid: true, topLevelType: "object" },
    after: { valid: false, topLevelType: null },
  });
  expect(pair.reasons).toContain("JSON 从有效变为无效");
  expect(pair.status).toBe("review");
  const normalized = run(a, [row("json", '｛"amount":100｝')], { normalization: "NFKC", checkJson: true }).pairs[0];
  expect(normalized.normalizedEqual).toBe(true);
  expect(normalized.json?.after.valid).toBe(false);
});

it("reports valid top-level type changes without claiming schema validation", () => {
  const pair = run([row("x", '{"a":1}')], [row("x", '[{"a":1}]')], { checkJson: true, editThreshold: 1 }).pairs[0];
  expect(pair.json).toMatchObject({
    before: { valid: true, topLevelType: "object" },
    after: { valid: true, topLevelType: "array" },
  });
  expect(pair.reasons).toEqual(["JSON 顶层类型变化"]);
  const ordinary = run([row("x", "ordinary text")], [row("x", "other text")], { checkJson: true, editThreshold: 1 })
    .pairs[0];
  expect(ordinary.json?.before.valid).toBe(false);
  expect(ordinary.reasons).not.toContain("JSON 从有效变为无效");
});
