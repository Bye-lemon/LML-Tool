import { describe, expect, it } from "vitest";
import { evaluateGeneration, type GenerationSettings } from "@/lib/nlp-generation-metrics";
const settings: GenerationSettings = { tokenization: "whitespace", lowercase: false, order: 4 };
describe("generation metrics", () => {
  it("scores identical four-token text and reports macro ROUGE", () => {
    const result = evaluateGeneration([{ id: "1", candidate: "a b c d", reference: "a b c d" }], settings);
    expect(result.bleu).toBe(1);
    expect(result.rougeL).toEqual({ precision: 1, recall: 1, f1: 1 });
  });
  it("clips repeated grams, applies corpus BP, and does not invent higher-order matches", () => {
    const clipped = evaluateGeneration(
      [{ id: "1", candidate: "the the the the the the the", reference: "the cat is on the mat" }],
      { ...settings, order: 1 },
    );
    expect(clipped.bleu).toBeCloseTo(2 / 7);
    const short = evaluateGeneration([{ id: "1", candidate: "a b", reference: "a b c d" }], { ...settings, order: 2 });
    expect(short.bleu).toBeCloseTo(Math.exp(-1));
    expect(evaluateGeneration([{ id: "1", candidate: "a b", reference: "a b" }], settings).bleu).toBe(0);
  });
  it("aggregates BLEU counts across rows instead of averaging sentence scores", () => {
    const result = evaluateGeneration(
      [
        { id: "1", candidate: "a", reference: "a" },
        { id: "2", candidate: "b b b", reference: "c c c" },
      ],
      { ...settings, order: 1 },
    );
    expect(result.bleu).toBe(0.25);
    expect(result.rouge1?.f1).toBe(0.5);
  });
  it("counts empty candidates as zero, excludes invalid references, and returns no score for no valid rows", () => {
    const result = evaluateGeneration(
      [
        { id: "empty", candidate: "", reference: "a" },
        { id: "invalid", candidate: "a", reference: null },
      ],
      settings,
    );
    expect(result.success).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.bleu).toBe(0);
    expect(evaluateGeneration([{ id: "1", candidate: "x", reference: "" }], settings).bleu).toBeNull();
  });
  it("supports Unicode codepoint evaluation and keeps precision/recall direction explicit", () => {
    const result = evaluateGeneration([{ id: "1", candidate: "你好 👋", reference: "你好 👋 世界" }], {
      ...settings,
      tokenization: "character",
      order: 1,
    });
    expect(result.candidateLength).toBe(3);
    expect(result.referenceLength).toBe(5);
    expect(result.rougeL?.precision).toBe(1);
    expect(result.rougeL?.recall).toBeCloseTo(0.6);
    expect(result.rougeL?.f1).toBeCloseTo(0.75);
  });
  it("bounds LCS and keeps over-limit rows in the report", () => {
    const result = evaluateGeneration([{ id: "long", candidate: "a ".repeat(2049), reference: "a" }], settings);
    expect(result.rows[0].error).toContain("预算");
    expect(result.bleu).toBeNull();
  });
});
