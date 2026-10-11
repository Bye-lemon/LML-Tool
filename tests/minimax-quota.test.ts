import { expect, it } from "vitest";
import { quotaCounts } from "@/lib/minimax";
it("uses remaining percentage to disambiguate provider count semantics", () => {
  expect(quotaCounts(20, 100, 80)).toEqual({ used: 20, remaining: 80 });
  expect(quotaCounts(80, 100, 80)).toEqual({ used: 20, remaining: 80 });
  expect(quotaCounts(50, 100, 50)).toEqual({ used: 50, remaining: 50 });
});
it("keeps inconsistent or missing quota values unknown", () => {
  expect(quotaCounts(20, 100, 30)).toBeNull();
  expect(quotaCounts(20, 100, undefined)).toBeNull();
  expect(quotaCounts(0, 0, 100)).toBeNull();
  expect(quotaCounts(20, 100, NaN)).toBeNull();
});
