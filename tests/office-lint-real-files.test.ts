import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { defaultRuleIds, fixOfficeFile, lintOfficeFile } from "@/lib/office-lint/engine";

const FIXTURES = path.resolve("tests/fixtures/office-lint");

function readFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
}

describe("office lint / real Office files", () => {
  it("reads a real xlsx, fixes selected rules and clears them", async () => {
    const bytes = readFixture("source.xlsx");
    const before = await lintOfficeFile(bytes, "source.xlsx", defaultRuleIds("xlsx"));
    const beforeIds = new Set(before.issues.map((issue) => issue.ruleId));
    expect(beforeIds.has("xlsx-active-sheet-a1")).toBe(true);
    expect(beforeIds.has("xlsx-uniform-zoom")).toBe(true);
    expect(beforeIds.has("xlsx-print-area")).toBe(true);

    const fixed = await fixOfficeFile(bytes, "source.xlsx", defaultRuleIds("xlsx"));
    expect(fixed.changes.length).toBeGreaterThan(0);
    expect(fixed.bytes.length).toBeGreaterThan(0);

    const after = await lintOfficeFile(fixed.bytes, "source.xlsx", defaultRuleIds("xlsx"));
    const afterIds = new Set(after.issues.map((issue) => issue.ruleId));
    for (const cleared of [
      "xlsx-active-sheet-a1",
      "xlsx-uniform-zoom",
      "xlsx-gridlines",
      "xlsx-print-area",
      "xlsx-metadata",
      "xlsx-fullwidth-alnum",
    ]) {
      expect(afterIds.has(cleared)).toBe(false);
    }
  });

  it("reads a real pptx, removes notes and unused layouts", async () => {
    const bytes = readFixture("source.pptx");
    const before = await lintOfficeFile(bytes, "source.pptx", defaultRuleIds("pptx"));
    const beforeIds = new Set(before.issues.map((issue) => issue.ruleId));
    expect(beforeIds.has("pptx-notes")).toBe(true);
    expect(beforeIds.has("pptx-unused-layout")).toBe(true);

    const fixed = await fixOfficeFile(bytes, "source.pptx", defaultRuleIds("pptx"));
    expect(fixed.changes.length).toBeGreaterThan(0);

    const after = await lintOfficeFile(fixed.bytes, "source.pptx", defaultRuleIds("pptx"));
    const afterIds = new Set(after.issues.map((issue) => issue.ruleId));
    expect(afterIds.has("pptx-notes")).toBe(false);
    expect(afterIds.has("pptx-unused-layout")).toBe(false);
    expect(afterIds.has("pptx-metadata")).toBe(false);
    expect(afterIds.has("pptx-fullwidth-alnum")).toBe(false);
  });
});
