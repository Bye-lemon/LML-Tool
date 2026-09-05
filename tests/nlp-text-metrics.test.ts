import { describe, expect, it } from "vitest";
import {
  compareUnitDistributions,
  computeTextMetrics,
  DEFAULT_METRIC_OPTIONS,
  prepareMetricText,
  sequenceDistances,
} from "@/lib/nlp-text-metrics";
const units = (text: string) => Array.from(text);

describe("exact sequence distances", () => {
  it("matches reference edit distances and unrestricted Damerau example", () => {
    expect(sequenceDistances(units("kitten"), units("sitting"))).toMatchObject({
      levenshtein: 3,
      damerauLevenshtein: 3,
      lcsLength: 4,
      lcsIndelDistance: 5,
    });
    const dl = sequenceDistances(units("CA"), units("ABC"));
    expect(dl.levenshtein).toBe(3);
    expect(dl.damerauLevenshtein).toBe(2); // OSA returns 3 for this pair.
    expect(dl.damerauSimilarity).toBeCloseTo(1 / 3);
    expect(sequenceDistances(units("ab"), units("ba"))).toMatchObject({
      levenshtein: 2,
      damerauLevenshtein: 1,
      lcsLength: 1,
      lcsIndelDistance: 2,
    });
  });
  it("matches classic Jaro-Winkler examples and handles short strings", () => {
    const result = sequenceDistances(units("MARTHA"), units("MARHTA"));
    expect(result.jaro).toBeCloseTo(0.9444444444);
    expect(result.jaroWinkler).toBeCloseTo(0.9611111111);
    expect(sequenceDistances(units("DIXON"), units("DICKSONX")).jaroWinkler).toBeCloseTo(0.8133333333);
    expect(sequenceDistances(["a"], ["a"]).jaroWinkler).toBe(1);
    expect(sequenceDistances(["a"], ["b"]).jaroWinkler).toBe(0);
  });
  it("documents empty conventions and keeps edit distance symmetric", () => {
    expect(sequenceDistances([], [])).toMatchObject({
      levenshtein: 0,
      damerauLevenshtein: 0,
      lcsLength: 0,
      lcsIndelDistance: 0,
      lcsSimilarity: 1,
      jaroWinkler: 1,
    });
    expect(sequenceDistances([], ["x", "y"])).toMatchObject({
      levenshtein: 2,
      damerauLevenshtein: 2,
      lcsIndelDistance: 2,
      lcsSimilarity: 0,
      jaro: 0,
    });
    for (const [a, b] of [
      ["abca", "baac"],
      ["CA", "ABC"],
      ["你好👋", "👋你好"],
    ]) {
      const left = sequenceDistances(units(a), units(b)),
        right = sequenceDistances(units(b), units(a));
      expect(left.damerauLevenshtein).toBe(right.damerauLevenshtein);
      expect(left.lcsSimilarity).toBe(right.lcsSimilarity);
      expect(left.damerauLevenshtein).toBeLessThanOrEqual(left.levenshtein);
    }
  });
  it("rejects quadratic requests before allocating and enforces elapsed budget", () => {
    expect(() => sequenceDistances(Array(2001).fill("a"), Array(2000).fill("b"))).toThrow("4,000,000");
    expect(() => sequenceDistances(Array(8193).fill("a"), [])).toThrow("8,192");
    let time = 0;
    expect(() =>
      computeTextMetrics(
        { mode: "distance", before: "ab", after: "ba", options: DEFAULT_METRIC_OPTIONS },
        () => (time += 1300),
      ),
    ).toThrow("2.5 秒");
  });
});

describe("explicit representation", () => {
  it("distinguishes codepoints, graphemes and Unicode normalization", () => {
    expect(prepareMetricText("👨‍👩‍👧‍👦e\u0301", DEFAULT_METRIC_OPTIONS).units).toHaveLength(9);
    expect(prepareMetricText("👨‍👩‍👧‍👦e\u0301", { ...DEFAULT_METRIC_OPTIONS, unit: "grapheme" }).units).toEqual([
      "👨‍👩‍👧‍👦",
      "e\u0301",
    ]);
    const result = computeTextMetrics({
      mode: "distance",
      before: "Ａe\u0301",
      after: "Aé",
      options: { ...DEFAULT_METRIC_OPTIONS, normalization: "NFKC" },
    });
    expect(result.distances?.levenshtein).toBe(0);
    expect(result.input.before.source).toBe("Ａe\u0301");
    expect(result.input.before.units).toEqual(["A", "é"]);
    expect(result.parameters.normalization).toBe("NFKC");
  });
  it("makes punctuation and preprocessing order observable", () => {
    const options = {
      ...DEFAULT_METRIC_OPTIONS,
      unit: "word" as const,
      locale: "en" as const,
      lowercase: true,
      whitespace: "collapse" as const,
    };
    expect(prepareMetricText("  Hello,\nWORLD!  ", options)).toMatchObject({
      prepared: "hello, world!",
      units: ["hello", "world"],
      resolvedLocale: "en",
    });
    expect(prepareMetricText("  Hello,\nWORLD!  ", { ...options, wordTokenizer: "whitespace" }).units).toEqual([
      "hello,",
      "world!",
    ]);
    expect(prepareMetricText("a b", { ...options, whitespace: "remove" }).units).toEqual(["ab"]);
  });
  it("rejects source and sequence capacity without silently truncating", () => {
    expect(() => prepareMetricText("a".repeat(65537), DEFAULT_METRIC_OPTIONS)).toThrow("64 KiB");
    expect(() => prepareMetricText("a".repeat(32769), DEFAULT_METRIC_OPTIONS)).toThrow("32,768");
    expect(() =>
      computeTextMetrics({ mode: "distance", before: "", after: "", options: { ...DEFAULT_METRIC_OPTIONS, ngram: 0 } }),
    ).toThrow("参数无效");
  });
});

describe("lexical distributions", () => {
  it("matches independently calculated base-2 JS, cosine, Jaccard, entropy and coverage", () => {
    const result = compareUnitDistributions(units("aaab"), units("abbb"), 1);
    expect(result.jensenShannonDivergence).toBeCloseTo(0.18872187554086717);
    expect(result.jensenShannonDistance).toBeCloseTo(Math.sqrt(0.18872187554086717));
    expect(result.frequencyCosine).toBeCloseTo(0.6);
    expect(result.setJaccard).toBe(1);
    expect(result.totalVariation).toBe(0.5);
    expect(result.beforeEntropy).toBeCloseTo(0.8112781244591328);
    expect(result.beforeCoverage).toBe(1);
    expect(result.features.reduce((sum, feature) => sum + feature.jsContribution!, 0)).toBeCloseTo(
      result.jensenShannonDivergence!,
    );
  });
  it("captures local order only with larger ngrams and distinguishes empty distributions", () => {
    expect(compareUnitDistributions(units("abc"), units("cba"), 1)).toMatchObject({
      frequencyCosine: 1,
      jensenShannonDivergence: 0,
      setJaccard: 1,
    });
    expect(compareUnitDistributions(units("abc"), units("cba"), 2)).toMatchObject({
      frequencyCosine: 0,
      jensenShannonDivergence: 1,
      setJaccard: 0,
      beforeTotal: 2,
    });
    expect(compareUnitDistributions(["a"], ["b"], 2)).toMatchObject({
      frequencyCosine: null,
      jensenShannonDivergence: null,
      setJaccard: null,
      beforeTotal: 0,
    });
    expect(compareUnitDistributions([], [], 1).features).toEqual([]);
  });
  it("uses unambiguous feature tuples and exports complete reproducibility metadata", () => {
    const collision = compareUnitDistributions(["a b", "c"], ["a", "b c"], 2);
    expect(collision.shared).toBe(0);
    const report = computeTextMetrics({
      mode: "distribution",
      before: "a a b",
      after: "a b c",
      options: { ...DEFAULT_METRIC_OPTIONS, unit: "word", wordTokenizer: "whitespace", ngram: 2 },
    });
    const exported = JSON.parse(JSON.stringify(report));
    expect(exported.schemaVersion).toBe("nlp-text-metrics/v1");
    expect(exported.methods.jensenShannon).toContain("KL2");
    expect(exported.methods.frequencyCosine).toContain("not semantic");
    expect(exported.input.before.units).toEqual(["a", "a", "b"]);
    expect(exported.distribution.features).toHaveLength(3);
  });
});
