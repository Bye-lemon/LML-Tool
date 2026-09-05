import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanText } from "@/lib/nlp-cleaning";
import { extractRegex } from "@/lib/nlp-regex";
import { runRegexWorker } from "@/lib/nlp-regex-client";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("cleaning pipeline", () => {
  it("preserves disabled steps, tracks replacements and applies order", () => {
    const result = cleanText(" Ａ  B ， \n\n\n", [
      { kind: "nfkc", enabled: true },
      { kind: "spaces", enabled: true },
      { kind: "trim", enabled: true },
      { kind: "blankLines", enabled: true },
    ]);
    expect(result.text).toBe("A B ,\n\n");
    expect(result.reports).toHaveLength(4);
    expect(result.reports[1].changes).toBe(1);
    expect(cleanText("Ａ", [{ kind: "nfkc", enabled: false }]).text).toBe("Ａ");
  });
  it("extracts inert HTML with entities and removes executable/style content", () => {
    const result = cleanText(
      '<p>A &amp; B<br>C</p><script>bad()</script><style>bad</style><img src=x onerror="bad()">',
      [{ kind: "html", enabled: true }],
    );
    expect(result.text).toBe("A & B\nC\n");
    expect(result.reports[0].changes).toBe(1);
  });
  it("rejects oversized input", () => expect(() => cleanText("a".repeat(65537), [])).toThrow("65,536"));
});
describe("regex extraction", () => {
  it("uses exact indices for repeated and named capture groups", () => {
    const result = extractRegex({ text: "xx aa-aa", pattern: "(?<first>aa)-(aa)(z)?", flags: "u", batch: false });
    expect(result.matches[0].captures).toContainEqual({ name: "2", value: "aa", start: 6, end: 8 });
    expect(result.matches[0].captures).toContainEqual({ name: "first", value: "aa", start: 3, end: 5 });
    expect(result.matches[0].captures).toContainEqual({ name: "3", value: null, start: null, end: null });
  });
  it("advances zero width matches over full Unicode codepoints", () => {
    expect(
      extractRegex({ text: "👋A", pattern: "(?:)", flags: "u", batch: false }).matches.map((match) => match.start),
    ).toEqual([0, 2, 3]);
  });
  it("validates all lines and returns global offsets", () => {
    const result = extractRegex({ text: "12\nno\n34", pattern: "\\d+", flags: "", batch: true });
    expect(result.records.map((record) => record.matched)).toEqual([true, false, true]);
    expect(result.matches[1]).toMatchObject({ line: 3, start: 6, end: 8 });
  });
  it("caps matches and rejects invalid expressions and flags", () => {
    expect(extractRegex({ text: "a".repeat(2001), pattern: "a", flags: "", batch: false })).toMatchObject({
      truncated: true,
    });
    expect(() => extractRegex({ text: "", pattern: "[", flags: "", batch: false })).toThrow();
    expect(() => extractRegex({ text: "", pattern: "a", flags: "ii", batch: false })).toThrow("标志");
  });
  it("bounds amplified capture output", () => {
    const result = extractRegex({ text: "a".repeat(65536), pattern: "(?=(.*))", flags: "u", batch: false });
    expect(result.truncated).toBe(true);
    expect(result.matches.length).toBeLessThan(100);
  });
  it("terminates a stuck worker on timeout", async () => {
    vi.useFakeTimers();
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        terminate = terminate;
        postMessage() {}
      },
    );
    const pending = runRegexWorker({ text: "a", pattern: "a", flags: "", batch: false });
    const assertion = expect(pending).rejects.toThrow("超过 2 秒");
    await vi.advanceTimersByTimeAsync(2000);
    await assertion;
    expect(terminate).toHaveBeenCalledOnce();
  });
  it("terminates a worker when the input changes or page leaves", async () => {
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        terminate = terminate;
        postMessage() {}
      },
    );
    const controller = new AbortController();
    const pending = runRegexWorker({ text: "a", pattern: "a", flags: "", batch: false }, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow("取消");
    expect(terminate).toHaveBeenCalledOnce();
  });
});
