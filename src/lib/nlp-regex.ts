export type RegexRequest = { text: string; pattern: string; flags: string; batch: boolean; replacement?: string };

export type RegexCapture = { name: string; value: string | null; start: number | null; end: number | null };
export type RegexMatch = { line: number; value: string; start: number; end: number; captures: RegexCapture[] };
export type RegexResult = {
  matches: RegexMatch[];
  records: { line: number; text: string; matched: boolean; count: number }[];
  truncated: boolean;
  replacement?: { text: string; count: number };
};
export function extractRegex({ text, pattern, flags, batch, replacement }: RegexRequest): RegexResult {
  if (text.length > 65536) throw new Error("输入最多 65,536 个 UTF-16 单元。");
  if (!pattern || pattern.length > 2048) throw new Error("正则表达式长度必须为 1–2,048。");
  if (replacement !== undefined && replacement.length > 8192) throw new Error("替换模板最多 8,192 个 UTF-16 单元。");
  if (/[^gimsuy]/.test(flags) || new Set(flags).size !== flags.length)
    throw new Error("标志只支持不重复的 g i m s u y。");
  const expression = new RegExp(pattern, `${flags.replaceAll("g", "")}gd`);
  const matches: RegexMatch[] = [];
  const records: RegexResult["records"] = [];
  let offset = 0;
  let truncated = false;
  let outputUnits = 0;
  let captureCount = 0;
  const lines = batch ? text.split("\n") : [text];
  if (lines.length > 5000) throw new Error("逐行批量验证最多 5,000 行。");
  for (const [index, value] of lines.entries()) {
    expression.lastIndex = 0;
    const beforeCount = matches.length;
    let match: RegExpExecArray | null;
    while ((match = expression.exec(value)) !== null) {
      if (matches.length >= 2000) {
        truncated = true;
        break;
      }
      const indices = match.indices!;
      const capture = (
        name: string,
        captureValue: string | undefined,
        bounds: [number, number] | undefined,
      ): RegexCapture => ({
        name,
        value: captureValue ?? null,
        start: bounds ? offset + bounds[0] : null,
        end: bounds ? offset + bounds[1] : null,
      });
      const captures = match.slice(1).map((item, i) => capture(String(i + 1), item, indices[i + 1]));
      for (const [name, item] of Object.entries(match.groups ?? {}))
        captures.push(capture(name, item, indices.groups?.[name]));
      outputUnits += match[0].length + captures.reduce((total, item) => total + (item.value?.length ?? 0), 0);
      captureCount += captures.length;
      if (outputUnits > 2 * 1024 * 1024 || captureCount > 10000) {
        truncated = true;
        break;
      }
      matches.push({
        line: index + 1,
        value: match[0],
        start: offset + match.index,
        end: offset + match.index + match[0].length,
        captures,
      });
      if (match[0].length === 0)
        expression.lastIndex += flags.includes("u") && (value.codePointAt(expression.lastIndex) ?? 0) > 0xffff ? 2 : 1;
    }
    records.push({
      line: index + 1,
      text: value,
      matched: matches.length > beforeCount,
      count: matches.length - beforeCount,
    });
    if (truncated) break;
    offset += value.length + 1;
  }
  const result: RegexResult = { matches, records, truncated };
  // Reuse exact worker matches; never execute an untrusted expression on the UI thread.
  if (replacement !== undefined && !truncated) {
    const output: string[] = [];
    let cursor = 0;
    let units = 0;
    const recordOffsets = [0];
    for (let index = 0; index < records.length - 1; index++)
      recordOffsets.push(recordOffsets[index] + records[index].text.length + 1);
    const append = (value: string) => {
      units += value.length;
      if (units > 2 * 1024 * 1024) throw new Error("替换结果超过 2 Mi 个 UTF-16 单元，请缩小输入或替换模板。");
      output.push(value);
    };
    for (const match of matches) {
      append(text.slice(cursor, match.start));
      const subject = batch ? records[match.line - 1].text : text;
      const base = batch ? recordOffsets[match.line - 1] : 0;
      const captures = new Map(match.captures.map((capture) => [capture.name, capture.value ?? ""]));
      const named = match.captures.some((capture) => !/^\d+$/.test(capture.name));
      const expandCode = (literal: string, code: string): string => {
        if (code === "$") return "$";
        if (code === "&") return match.value;
        if (code === "`") return subject.slice(0, match.start - base);
        if (code === "'") return subject.slice(match.end - base);
        if (code.startsWith("<")) return named ? (captures.get(code.slice(1, -1)) ?? "") : literal;
        if (captures.has(String(Number(code)))) return captures.get(String(Number(code)))!;
        if (code.length === 2 && captures.has(code[0])) return captures.get(code[0])! + code[1];
        return literal;
      };
      let templateCursor = 0;
      for (const token of replacement.matchAll(/\$(\$|&|`|'|<[^>]*>|\d{1,2})/g)) {
        append(replacement.slice(templateCursor, token.index));
        append(expandCode(token[0], token[1]));
        templateCursor = token.index + token[0].length;
      }
      append(replacement.slice(templateCursor));
      cursor = match.end;
    }
    append(text.slice(cursor));
    result.replacement = { text: output.join(""), count: matches.length };
  }
  return result;
}
