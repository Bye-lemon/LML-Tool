import { expect, it } from "vitest";
import { tokenParts } from "@/lib/agent-trace/metrics";
it("counts cached input and reasoning as subsets when charting", () => {
  const tokens = { input: 1000, cached: 400, cacheWrite: 0, output: 200, reasoning: 100 };
  expect(tokenParts(tokens).reduce((n, part) => n + part.value, 0)).toBe(1200);
});
