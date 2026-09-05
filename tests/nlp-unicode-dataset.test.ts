import { expect, it } from "vitest";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { selectDatasetRecords, buildDatasetManifest } from "@/lib/nlp-dataset";
import { analyzeUnicodeDataset, UNICODE_DATASET_BUDGET } from "@/lib/nlp-unicode-dataset";

function run(texts: unknown[]) {
  const files = [
    {
      data: parseTextCorpus("rows.jsonl", texts.map((text, id) => JSON.stringify({ id, text })).join("\n")),
      field: "text",
      idField: "id",
      groupField: "",
    },
  ];
  const config = { strategy: "first" as const, limit: 5000, seed: 42 };
  const records = selectDatasetRecords(files, config);
  return analyzeUnicodeDataset(records, buildDatasetManifest(files, config, records));
}
it("distinguishes UTF16 positions, codepoints, frequency and document counts", () => {
  const report = run(["😀a\u200ba", "a�\u202e", ""]);
  expect(report.summary).toMatchObject({ selected: 3, success: 3, empty: 1, characters: 7 });
  expect(report.distribution.find((item) => item.character === "a")).toMatchObject({ count: 3, documents: 2 });
  expect(report.rows[0].positions[0]).toMatchObject({ offset: 3, character: "\u200b" });
  expect(report.rows[1].flags["双向控制"]).toBe(1);
  expect(report.rows[1].flags["替换字符"]).toBe(1);
});
it("shows canonical and compatibility collisions separately, not ordinary identical duplicates", () => {
  const report = run(["é", "e\u0301", "Ａ", "A", "identical", "identical"]);
  expect(report.collisionGroups).toEqual({ NFC: 1, NFD: 1, NFKC: 2, NFKD: 2 });
  expect(report.summary.normalizationChanges).toEqual({ NFC: 1, NFD: 1, NFKC: 2, NFKD: 2 });
  expect(report.collisions.some((group) => group.preview === "identical")).toBe(false);
  expect(report.rows[2].record.text).toBe("Ａ");
});
it("keeps non-string, null and oversize records out of successful metrics", () => {
  const report = run([null, 42, "x".repeat(64001), "ok"]);
  expect(report.summary).toMatchObject({ success: 1, invalid: 2, tooLong: 1, characters: 2 });
  expect(report.rows.map((row) => row.status)).toEqual(["invalid", "invalid", "too-long", "ok"]);
});
it("exposes rows not scanned because the actual batch budget ran out", () => {
  const size = 64000;
  const count = Math.floor(UNICODE_DATASET_BUDGET / size);
  const report = run(Array.from({ length: count + 2 }, () => "x".repeat(size)));
  expect(report.summary.success).toBe(count);
  expect(report.summary.unscanned).toBe(2);
  expect(report.summary.characters).toBe(count * size);
}, 15000);
