import { describe, expect, it } from "vitest";
import { extractRegex } from "@/lib/nlp-regex";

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
});
