export const CORPUS_ROW_LIMIT = 5000;
export const CORPUS_FILE_LIMIT = 32 * 1024 * 1024;

export interface CorpusRow {
  line: number;
  values: Record<string, unknown>;
  error?: string;
  raw?: string;
}
export interface CorpusFile {
  name: string;
  fields: string[];
  rows: CorpusRow[];
  total: number;
  limited: boolean;
}

/** RFC-style quoted cells, including embedded commas, escaped quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  return Array.from(csvRows(text));
}
function* csvRows(text: string): Generator<string[]> {
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else cell += c;
    } else if (c === ",") {
      row.push(cell);
      cell = "";
      closed = false;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      yield row;
      row = [];
      cell = "";
      closed = false;
    } else if (c === '"' && cell === "" && !closed) quoted = true;
    else {
      if (closed || c === '"') throw new Error("CSV 引号格式错误");
      cell += c;
    }
  }
  if (quoted) throw new Error("CSV 引号未闭合");
  if (cell || row.length || closed) {
    row.push(cell);
    yield row;
  }
}

export function parseTextCorpus(name: string, input: string, limit = CORPUS_ROW_LIMIT): CorpusFile {
  const text = input.replace(/^\uFEFF/, "");
  const ext = name.split(".").pop()?.toLowerCase();
  let fields = ["text"];
  let rows: CorpusRow[];
  let total: number;
  if (ext === "csv") {
    const csv = csvRows(text);
    fields = csv.next().value ?? [];
    if (!fields.length || fields.some((f) => !f.trim()) || new Set(fields).size !== fields.length)
      throw new Error("CSV 需要非空且不重复的列名");
    total = 0;
    rows = [];
    for (const values of csv) {
      total++;
      if (rows.length < limit)
        rows.push({
          line: total + 1,
          values: Object.fromEntries(fields.map((f, j) => [f, values[j]])),
          error: values.length !== fields.length ? "列数不一致" : undefined,
        });
    }
  } else {
    const lines: string[] = [];
    total = 0;
    for (const match of text.matchAll(/([^\r\n]*)(?:\r\n|\n|\r|$)/g)) {
      if (match.index === text.length) break;
      total++;
      if (lines.length < limit) lines.push(match[1]);
    }
    rows = lines.slice(0, limit).map((line, i) => {
      if (ext !== "jsonl" && ext !== "ndjson") return { line: i + 1, values: { text: line } };
      try {
        const value: unknown = JSON.parse(line);
        if (typeof value === "string" || value === null) return { line: i + 1, values: { text: value } };
        if (typeof value !== "object" || Array.isArray(value)) throw new Error("需要 JSON 对象或字符串");
        return { line: i + 1, values: value as Record<string, unknown> };
      } catch {
        return { line: i + 1, values: {}, raw: line, error: "无效 JSONL 记录" };
      }
    });
    fields = [...new Set(rows.flatMap((r) => Object.keys(r.values)))];
    if (!fields.length) fields = ["text"];
  }
  return { name, fields, rows, total, limited: total > rows.length };
}

export async function readCorpusFile(file: File): Promise<CorpusFile> {
  if (file.size > CORPUS_FILE_LIMIT) throw new Error("单文件上限 32 MiB，请先拆分文件");
  if (!/\.(txt|csv|jsonl|ndjson|parquet)$/i.test(file.name)) throw new Error("仅支持 TXT、CSV、JSONL 和 Parquet");
  if (!/\.parquet$/i.test(file.name)) return parseTextCorpus(file.name, await file.text());
  const [{ parquetMetadataAsync, parquetSchema, parquetReadObjects }, { compressors }] = await Promise.all([
    import("hyparquet"),
    import("hyparquet-compressors"),
  ]);
  const buffer = {
    byteLength: file.size,
    slice: (start: number, end?: number) => Promise.resolve(file.slice(start, end).arrayBuffer()),
  };
  const metadata = await parquetMetadataAsync(buffer);
  const total = Number(metadata.num_rows);
  const expanded = metadata.row_groups.reduce((sum, group) => sum + Number(group.total_byte_size), 0);
  if (expanded > 256 * 1024 * 1024) throw new Error("Parquet 解压后超过 256 MiB，请先拆分文件");
  const fields = parquetSchema(metadata).children.map((c) => c.element.name);
  const values = await parquetReadObjects({
    file: buffer,
    metadata,
    compressors,
    rowEnd: Math.min(total, CORPUS_ROW_LIMIT),
  });
  return {
    name: file.name,
    fields,
    total,
    limited: total > values.length,
    rows: values.map((values, i) => ({ line: i + 1, values })),
  };
}
