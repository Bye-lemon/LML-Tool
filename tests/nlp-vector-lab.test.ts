import { expect, it } from "vitest";
import { parseVectorCorpus, projectQuery, vectorRows, type VectorAnalysis } from "@/lib/nlp-vector-lab";

it("preserves source lines, spaces, duplicates and JSONL grouping without demo data", () => {
  expect(parseVectorCorpus("\uFEFF 文本 \r\n\r\n文本\r文本", "lines")).toEqual({
    rows: [
      { line: 1, text: " 文本 ", label: null },
      { line: 3, text: "文本", label: null },
      { line: 4, text: "文本", label: null },
    ],
    blank: 1,
    duplicates: 1,
  });
  expect(parseVectorCorpus('{"text":"a","label":"组一"}\n\n{"text":"b","document_id":"文档二"}', "jsonl").rows).toEqual(
    [
      { line: 1, text: "a", label: "组一" },
      { line: 3, text: "b", label: null, documentId: "文档二" },
    ],
  );
});
it("keeps document identity, topic and scalar metadata separate", () => {
  const [row] = parseVectorCorpus(
    '{"text":"原文","id":"row-1","document_id":"manual","label":"主题","year":2026,"metadata":{"reviewed":true,"missing":null}}',
    "jsonl",
  ).rows;
  expect(row).toEqual({
    line: 1,
    text: "原文",
    id: "row-1",
    documentId: "manual",
    label: "主题",
    metadata: { year: 2026, reviewed: true, missing: null },
  });
  expect(() => parseVectorCorpus('{"text":"a","metadata":{"nested":{"value":1}}}', "jsonl")).toThrow("元数据必须");
  expect(() => parseVectorCorpus('{"text":"a","__proto__":1}', "jsonl")).toThrow("字段名无效");
  expect(() => parseVectorCorpus('{"text":"a","year":2026,"metadata":{"year":2025}}', "jsonl")).toThrow("重复");
  expect(() => parseVectorCorpus('{"text":"a","id":"one"}\n{"text":"b","id":"one"}', "jsonl")).toThrow("ID one 重复");
  expect(() => parseVectorCorpus('{"text":"a","document_id":"one","documentId":"two"}', "jsonl")).toThrow("不一致");
});
it("rejects malformed rows and limits rather than silently dropping input", () => {
  expect(() => parseVectorCorpus("\n ", "lines")).toThrow("至少一条");
  expect(() => parseVectorCorpus("a\n".repeat(5001), "lines")).toThrow("5000");
  expect(() => parseVectorCorpus("字".repeat(22000), "lines")).toThrow("64 KiB");
  expect(() => parseVectorCorpus("a".repeat(8 * 1024 * 1024 + 1), "lines")).toThrow("8 MiB");
  expect(() => parseVectorCorpus('{"text":"ok"}\nBAD', "jsonl")).toThrow("第 2 行");
  expect(() => parseVectorCorpus('{"text":3}', "jsonl")).toThrow("字符串字段 text");
  expect(() => parseVectorCorpus('{"text":"a","label":3}', "jsonl")).toThrow("必须为字符串");
  expect(() => parseVectorCorpus('{"text":" "}', "jsonl")).toThrow("text 为空");
});
it("requires exact alignment between model output and source rows", () => {
  const rows = parseVectorCorpus("\na", "lines").rows;
  const units = [
    { index: 1, text: "a", tokens: 4, usedTokens: 3, inputIds: [0, 1, 2], encodedText: "a", vector: [1, 0] },
  ];
  expect(vectorRows(rows, units)[0]).toMatchObject({ line: 2, tokens: 4, usedTokens: 3, vector: [1, 0] });
  expect(() => vectorRows(rows, [])).toThrow("数量");
  expect(() => vectorRows(rows, [{ ...units[0], index: 0 }])).toThrow("对应关系");
});
it("projects query against the stored centered PCA basis, without refitting", () => {
  const projection = {
    center: [0.5, 0.5],
    components: [
      [1, 0],
      [0, 1],
    ],
  } as VectorAnalysis["projection"];
  expect(projectQuery([0, 2], projection)).toEqual({ x: -0.5, y: 0.5 });
  expect(() => projectQuery([0, 0], projection)).toThrow("无效");
  expect(() => projectQuery([1], projection)).toThrow("维度");
  const spatial = {
    ...projection,
    center: [0.5, 0.5, 0],
    components: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  };
  expect(projectQuery([0, 0, 5], spatial)).toEqual({ x: -0.5, y: -0.5, z: 1 });
});
