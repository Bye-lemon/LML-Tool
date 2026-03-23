import { describe, expect, it } from "vitest";
import { estimateTokensLocal } from "./token-estimator.js";

describe("estimateTokensLocal", () => {
  it("returns 0 for empty text", () => {
    expect(estimateTokensLocal("")).toBe(0);
  });

  it("returns at least 1 for non-empty text", () => {
    expect(estimateTokensLocal("a")).toBe(1);
  });

  it("scales with text length", () => {
    expect(estimateTokensLocal("1234")).toBe(1);
    expect(estimateTokensLocal("12345")).toBe(2);
    expect(estimateTokensLocal("x".repeat(40))).toBe(10);
  });
});
