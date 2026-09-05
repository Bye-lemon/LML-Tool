import { describe, expect, it } from "vitest";
import { inspectCorpus, parseCsv, parseTextCorpus, readCorpusFile } from "@/lib/nlp-corpus";

describe("corpus text formats", () => {
  it("handles quoted CSV newlines, escaped quotes, BOM and malformed widths", () => {
    const data = parseTextCorpus("a.csv", '\uFEFFtext,id\r\n"hello,\nworld",1\r\n"a""b",2\r\nbad\r\n');
    expect(data.rows[0].values.text).toBe("hello,\nworld");
    expect(data.rows[1].values.text).toBe('a"b');
    expect(data.rows[2].error).toBe("列数不一致");
    expect(() => parseCsv('text\n"open')).toThrow("未闭合");
    expect(() => parseTextCorpus("a.csv", "x,x\n1,2")).toThrow("列名");
  });
  it("preserves JSONL failures and null records, detects missing or non-string fields", () => {
    const data = parseTextCorpus("a.jsonl", '{"text":"hello"}\ninvalid\nnull\n{"other":1}\n{"text":42}\n');
    const report = inspectCorpus([{ data, field: "text" }]);
    expect(report).toMatchObject({ scanned: 5, invalid: 1, empty: 2, nonText: 1 });
  });
  it("reports exact cross-file duplicates, unicode lengths, flags and bounded scans", () => {
    const a = parseTextCorpus("a.txt", "你好👋\n你好👋\n\nbad�\na\u200Bb\nmore", 5);
    const b = parseTextCorpus("b.csv", "text\n你好👋\n");
    const report = inspectCorpus(
      [
        { data: a, field: "text" },
        { data: b, field: "text" },
      ],
      3,
    );
    expect(a).toMatchObject({ total: 6, limited: true });
    expect(report).toMatchObject({ scanned: 6, duplicate: 2, empty: 1, replacement: 1, invisible: 1, tooLong: 1 });
    expect(report.characters).toBe(16);
  });
  it("rejects unsupported files before reading", async () => {
    await expect(readCorpusFile(new File(["x"], "a.xlsx"))).rejects.toThrow("仅支持");
  });
});
