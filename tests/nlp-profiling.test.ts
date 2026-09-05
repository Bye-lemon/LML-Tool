import { expect, it } from "vitest";
import { inspectCorpus, parseTextCorpus } from "@/lib/nlp-corpus";
import { representUnicode } from "@/lib/nlp-unicode";

it("profiles only valid string lengths and reports unique flagged rows", () => {
  const data = parseTextCorpus(
    "data.jsonl",
    [{ text: "" }, { text: "👋" }, { text: "abc" }, { text: null }, { text: 42 }]
      .map((row) => JSON.stringify(row))
      .join("\n"),
  );
  const report = inspectCorpus([{ data, field: "text" }], 2);
  expect(report.lengthStats).toEqual({ count: 3, mean: 4 / 3, median: 1, p95: 3, max: 3 });
  expect(report.flagged).toBe(4);
  expect(report.scanned).toBe(5);
  expect(report.histogram.reduce((sum, bin) => sum + bin.count, 0)).toBe(report.lengthStats.count);
});

it("does not treat malformed or missing records as zero-length strings", () => {
  const data = parseTextCorpus("data.jsonl", 'invalid\nnull\n{"text":"a"}');
  const report = inspectCorpus([{ data, field: "text" }]);
  expect(report.lengthStats.count).toBe(1);
  expect(report.histogram[0].count).toBe(0);
  expect(report.histogram[1].count).toBe(1);
});

it("normalizes only duplicate keys without changing source text or sample previews", () => {
  const data = parseTextCorpus("data.txt", "ＡＢＣ\n abc \nabc\nabc");
  const source = [{ data, field: "text" }];
  expect(inspectCorpus(source).duplicate).toBe(1);
  expect(inspectCorpus(source, 10000, "trim").duplicate).toBe(2);
  const normalized = inspectCorpus(source, 10000, "normalized");
  expect(normalized.duplicate).toBe(3);
  expect(normalized.samples[0].text).toBe(" abc ");
  expect(data.rows[0].values.text).toBe("ＡＢＣ");
});

it("converts emoji and isolated surrogates to explicit, lossless UTF16 and JS representations", () => {
  expect(representUnicode("A👋", "codepoints")).toBe("U+0041 U+1F44B");
  expect(representUnicode("A👋", "utf16")).toBe("0041 D83D DC4B");
  expect(representUnicode("👋", "utf8")).toBe("F0 9F 91 8B");
  expect(representUnicode("👋\ud800", "js")).toBe("\\u{1F44B}\\uD800");
});
