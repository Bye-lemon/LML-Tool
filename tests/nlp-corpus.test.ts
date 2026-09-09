import { describe, expect, it } from "vitest";
import { parseCsv, parseTextCorpus, readCorpusFile } from "@/lib/nlp-corpus";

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
    expect(data.rows).toHaveLength(5);
    expect(data.rows[1].error).toBeTruthy();
    expect(data.rows[3].values).toEqual({ other: 1 });
    expect(data.rows[4].values.text).toBe(42);
  });
  it("bounds parsed rows without changing Unicode or duplicate input", () => {
    const a = parseTextCorpus("a.txt", "你好👋\n你好👋\n\nbad�\na\u200Bb\nmore", 5);
    expect(a).toMatchObject({ total: 6, limited: true });
    expect(a.rows).toHaveLength(5);
    expect(a.rows[0].values.text).toBe("你好👋");
    expect(a.rows[1].values.text).toBe("你好👋");
  });
  it("rejects unsupported files before reading", async () => {
    await expect(readCorpusFile(new File(["x"], "a.xlsx"))).rejects.toThrow("仅支持");
  });
});
