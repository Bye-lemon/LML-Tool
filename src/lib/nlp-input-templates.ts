export type InputTemplateKind = "dataset" | "corpus" | "query";
export type InputTemplate = { label: string; filename: string; content: string; mime: string };

const corpus = [
  { id: "doc-001", text: "请替换为第一条文本", label: "分组一" },
  { id: "doc-002", text: "请替换为第二条文本", label: "分组二" },
];
const pairs = [{ id: "pair-001", candidate: "请替换为候选文本", reference: "请替换为参考文本" }];
const jsonl = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
const file = (label: string, filename: string, content: string): InputTemplate => ({
  label,
  filename,
  content,
  mime: filename.endsWith(".csv")
    ? "text/csv;charset=utf-8"
    : filename.endsWith(".jsonl")
      ? "application/x-ndjson;charset=utf-8"
      : "text/plain;charset=utf-8",
});

export const inputTemplates: Record<InputTemplateKind, InputTemplate[]> = {
  dataset: [
    file(
      "语料 CSV",
      "corpus-template.csv",
      "\uFEFFid,text,label\r\ndoc-001,请替换为第一条文本,分组一\r\ndoc-002,请替换为第二条文本,分组二\r\n",
    ),
    file("语料 JSONL", "corpus-template.jsonl", jsonl(corpus)),
    file("语料 TXT", "corpus-template.txt", "请替换为第一条文本\n请替换为第二条文本\n"),
    file(
      "文本对比 CSV",
      "comparison-template.csv",
      "\uFEFFid,candidate,reference\r\npair-001,请替换为候选文本,请替换为参考文本\r\n",
    ),
    file("文本对比 JSONL", "comparison-template.jsonl", jsonl(pairs)),
  ],
  corpus: [
    file("语料 JSONL", "corpus-template.jsonl", jsonl(corpus)),
    file("语料 TXT", "corpus-template.txt", "请替换为第一条文本\n请替换为第二条文本\n"),
  ],
  query: [
    file(
      "查询 JSONL",
      "queries-template.jsonl",
      jsonl([{ id: "query-001", query: "请替换为查询文本", category: "查询类别", relevance: {} }]),
    ),
    file("查询 TXT", "queries-template.txt", "请替换为第一条查询\n请替换为第二条查询\n"),
  ],
};

export const inputTemplateHelp: Record<InputTemplateKind, string> = {
  dataset:
    "语料：text 为文本，id 为记录 ID，label 可选作分组；导入后选择对应字段。文本对比：同一文件的 candidate 列选为 A（候选），reference 列选为 B（参考），按源行配对。CSV 首行为列名，含逗号、换行或双引号的单元格需用双引号包裹，内部双引号写两次。",
  corpus:
    "text 必须为非空字符串；id 为唯一的非空字符串，label 为可选分组。TXT 每行一条文本；需要稳定文档 ID 或分组时使用 JSONL。",
  query:
    'query 必须为非空字符串；id 唯一，category 可选。relevance 是文档 ID 到 0–3 整数等级的映射，例如 {"doc-001":3,"doc-002":0}；请依据真实相关性填写。空对象表示尚未标注，省略的文档表示未判断。使用已有向量库时，文档 ID 必须与该库一致。TXT 每行一条查询，不含标注。',
};
