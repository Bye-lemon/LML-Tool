import { describe, expect, it } from "vitest";
import {
  cleanText,
  CLEANING_RECIPES,
  parseCleaningRecipe,
  serializeCleaningRecipe,
  stepsForRecipe,
} from "@/lib/nlp-cleaning";
import { extractRegex, REGEX_PRESETS } from "@/lib/nlp-regex";

describe("reusable cleaning recipes", () => {
  it("roundtrips step order and disabled steps without storing source text", () => {
    const steps = stepsForRecipe(CLEANING_RECIPES[1].kinds);
    expect(parseCleaningRecipe(serializeCleaningRecipe(steps))).toEqual(steps);
    expect(Object.keys(JSON.parse(serializeCleaningRecipe(steps)))).toEqual(["version", "steps"]);
  });
  it("rejects malformed, unknown, duplicate or unbounded recipes", () => {
    for (const input of [
      "[",
      "[]",
      '{"version":2,"steps":[]}',
      '{"version":1,"steps":[{"kind":"__proto__","enabled":true}]}',
      '{"version":1,"steps":[{"kind":"trim","enabled":"false"}]}',
      '{"version":1,"steps":[{"kind":"trim","enabled":true},{"kind":"trim","enabled":false}]}',
      '{"version":1,"steps":[],"input":"private"}',
      " ".repeat(16385),
    ]) {
      expect(() => parseCleaningRecipe(input)).toThrow();
    }
  });
  it("normalizes mixed newlines while preserving emoji joiners and interior BOM by default", () => {
    const input = "\uFEFFA\r\nB\rC\u2028D\u2029\uFEFF👩‍💻\u200c\u200b\u2060";
    const normalized = cleanText(input, [
      { kind: "bom", enabled: true },
      { kind: "newlines", enabled: true },
    ]);
    expect(normalized.text).toBe("A\nB\nC\nD\n\uFEFF👩‍💻\u200c\u200b\u2060");
    expect(normalized.reports.map((report) => report.changes)).toEqual([1, 4]);
    expect(cleanText(normalized.text, [{ kind: "zeroWidth", enabled: true }]).text).toBe("A\nB\nC\nD\n👩‍💻\u200c");
  });
  it("deduplicates lines in first-seen order and preserves paragraph gaps", () => {
    const result = cleanText(" B \nA\nB\n\nA\n\n", stepsForRecipe(["trim", "deduplicateLines"]));
    expect(result.text).toBe("B\nA\n\n\n");
    expect(result.reports[1].changes).toBe(2);
  });
});

describe("bounded replacement using exact worker matches", () => {
  it.each([
    ["date: 2026-09", "(?<year>\\d{4})-(\\d{2})(x)?", "$<year>/$2/$3/$<missing>/$$/$&"],
    ["xxabyyabzz", "(a)(b)", "$`:$&:$':$01:$12:$99:$0:$00:$<none>"],
    ["👋A", "(?:)", "[$&]"],
    ["a", "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)?|a", "$10:$11:$99:$01"],
  ])("matches native JS replacement semantics for %s", (text, pattern, replacement) => {
    const result = extractRegex({ text, pattern, replacement, flags: "u", batch: false });
    expect(result.replacement?.text).toBe(text.replace(new RegExp(pattern, "gu"), replacement));
  });
  it("limits prefix/suffix substitutions to their record in batch mode", () => {
    const text = "first ab!\nsecond ab?";
    const pattern = "(?<letter>a)b";
    const replacement = "$`<$<letter>>$'";
    expect(extractRegex({ text, pattern, replacement, flags: "", batch: true }).replacement?.text).toBe(
      text
        .split("\n")
        .map((line) => line.replace(new RegExp(pattern, "g"), replacement))
        .join("\n"),
    );
  });
  it("never offers partial replacements when extraction hits its cap", () => {
    const result = extractRegex({ text: "a".repeat(2001), pattern: "a", flags: "", batch: false, replacement: "b" });
    expect(result.truncated).toBe(true);
    expect(result.replacement).toBeUndefined();
  });
  it("checks amplification while expanding substitutions", () => {
    expect(() =>
      extractRegex({ text: "a".repeat(65536), pattern: "a+", flags: "", batch: false, replacement: "$&".repeat(100) }),
    ).toThrow("替换结果超过");
    expect(() =>
      extractRegex({ text: "a", pattern: "a", flags: "", batch: false, replacement: "x".repeat(8193) }),
    ).toThrow("8,192");
  });
  it("every preset extracts its intended example with a usable replacement", () => {
    for (const preset of REGEX_PRESETS) {
      const result = extractRegex({
        text: preset.example,
        pattern: preset.pattern,
        flags: preset.flags,
        replacement: preset.replacement,
        batch: true,
      });
      expect(result.matches.length, preset.id).toBeGreaterThan(0);
      expect(result.replacement, preset.id).toBeDefined();
    }
  });
});
