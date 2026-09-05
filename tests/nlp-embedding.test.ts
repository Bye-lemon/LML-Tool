import { describe, expect, it } from "vitest";
import { EMBEDDING_MODELS, embeddingUnits, nearestAlignment, vectorMetrics } from "@/lib/nlp-embedding";

describe("embedding vector geometry", () => {
  it("matches orthogonal, antipodal and unequal-norm reference vectors", () => {
    expect(vectorMetrics([1, 0], [0, 1])).toMatchObject({ cosine: 0, angleDegrees: 90, dot: 0 });
    expect(vectorMetrics([1, 0], [0, 1]).euclidean).toBeCloseTo(Math.SQRT2);
    expect(vectorMetrics([1, 0], [-1, 0])).toEqual({ cosine: -1, euclidean: 2, angleDegrees: 180, dot: -1 });
    expect(vectorMetrics([2, 0], [5, 0])).toEqual({ cosine: 1, euclidean: 3, angleDegrees: 0, dot: 10 });
    const normalized = vectorMetrics([0.6, 0.8], [1, 0]);
    expect(normalized.cosine).toBeCloseTo(0.6);
    expect(normalized.euclidean ** 2).toBeCloseTo(2 - 2 * normalized.cosine);
    expect(normalized.angleDegrees).toBeCloseTo(53.130102354);
  });
  it("rejects zero, empty, incompatible and nonfinite vectors", () => {
    expect(() => vectorMetrics([0, 0], [1, 0])).toThrow("零向量");
    expect(() => vectorMetrics([1, 0], [0, 0])).toThrow("零向量");
    expect(() => vectorMetrics([], [])).toThrow("为空");
    expect(() => vectorMetrics([1, 0], [1])).toThrow("维度");
    expect(() => vectorMetrics([NaN], [1])).toThrow("无效数值");
    expect(() => vectorMetrics([1], [Infinity])).toThrow("无效数值");
  });
  it("computes independent directional coverage and allows many-to-one matches", () => {
    const result = nearestAlignment(
      [
        [0.9, 0.2],
        [0.85, 0.4],
        [0.1, 0.7],
      ],
      0.8,
    );
    expect(result.left.map((pair) => pair.to)).toEqual([0, 0, 1]);
    expect(result.right.map((pair) => pair.to)).toEqual([0, 2]);
    expect(result.leftCoverage).toBeCloseTo(2 / 3);
    expect(result.rightCoverage).toBe(0.5);
    expect(nearestAlignment([[0.8, 0.8]], 0.8)).toMatchObject({
      leftCoverage: 1,
      rightCoverage: 1,
      left: [{ from: 0, to: 0, score: 0.8 }],
    });
  });
  it("rejects undefined matrix shapes and invalid coverage thresholds", () => {
    for (const matrix of [[], [[]], [[0.5], [0.5, 0.6]]]) expect(() => nearestAlignment(matrix, 0.5)).toThrow("形状");
    for (const threshold of [-1.01, 1.01, NaN]) expect(() => nearestAlignment([[1]], threshold)).toThrow("阈值");
  });
});

describe("embedding source boundaries", () => {
  it("preserves raw source text and original line indices while skipping empty lines", () => {
    const source = "  first  \r\n\r\n\t\r second \n 👋 ";
    expect(embeddingUnits(source, "document")).toEqual([{ text: source, index: 0 }]);
    expect(embeddingUnits(source, "lines")).toEqual([
      { text: "  first  ", index: 0 },
      { text: " second ", index: 3 },
      { text: " 👋 ", index: 4 },
    ]);
    expect(() => embeddingUnits("\r\n \t\r", "lines")).toThrow("非空文本");
  });
  it("enforces bytes rather than UTF16 length, and limits nonempty rows", () => {
    expect(embeddingUnits("👋".repeat(16384), "document")).toHaveLength(1);
    expect(() => embeddingUnits("👋".repeat(16385), "document")).toThrow("64 KiB");
    expect(embeddingUnits(Array(32).fill("\ntext\n").join("\n"), "lines")).toHaveLength(32);
    expect(() => embeddingUnits(Array(33).fill("text").join("\n"), "lines")).toThrow("32");
  });
  it("pins model identity, supported dimensionality and task-prefix behavior", () => {
    expect(EMBEDDING_MODELS).toHaveLength(2);
    for (const model of EMBEDDING_MODELS) {
      expect(model.revision).toMatch(/^[a-f0-9]{40}$/);
      expect(model.dimensions).toBe(384);
    }
    expect(EMBEDDING_MODELS.find((model) => model.id.includes("e5"))).toMatchObject({ prefix: true, maxTokens: 512 });
    expect(EMBEDDING_MODELS.find((model) => model.id.includes("MiniLM"))).toMatchObject({
      prefix: false,
      maxTokens: 256,
    });
  });
});
