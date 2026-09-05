export type RegexRequest = { text: string; pattern: string; flags: string; batch: boolean; replacement?: string };
export const REGEX_PRESETS = [
  {
    id: "date",
    label: "日期",
    pattern: "(?<year>\\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\\d|3[01])",
    flags: "u",
    replacement: "$<year>/$<month>/$<day>",
    example: "发布日期：2026-09-05\n下一版：2026-10-12\n待定",
    description: "提取 YYYY-MM-DD 与命名组；只校验格式及月日范围，不校验闰年或日历日期。",
  },
  {
    id: "version",
    label: "版本号",
    pattern:
      "\\bv?(?<major>0|[1-9]\\d*)\\.(?<minor>0|[1-9]\\d*)\\.(?<patch>0|[1-9]\\d*)(?:-(?<prerelease>[0-9A-Za-z.-]+))?(?:\\+(?<build>[0-9A-Za-z.-]+))?\\b",
    flags: "u",
    replacement: "$<major>.$<minor>.$<patch>",
    example: "升级 v2.10.3-beta.1+build.8\n当前 1.9.0\n非版本号 2026",
    description: "提取常见三段版本号及预发布信息；用于文本抽取，不是严格的 SemVer 校验器。",
  },
  {
    id: "windowsPath",
    label: "Windows 路径",
    pattern: '(?<drive>[A-Za-z]):\\\\(?:[^<>:"/\\\\|?*\\r\\n]+\\\\)*(?<name>[^<>:"/\\\\|?*\\r\\n]+)',
    flags: "u",
    replacement: "$<name>",
    example: "D:\\data\\corpus.jsonl\nC:\\Users\\Alice\\My Documents\\notes.txt",
    description: "逐行提取带盘符的路径，可包含空格；不覆盖 UNC、设备路径或路径后的解释文字。",
  },
  {
    id: "email",
    label: "邮箱",
    pattern: "(?<local>[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+)@(?<domain>[A-Z0-9](?:[A-Z0-9.-]*[A-Z0-9])?\\.[A-Z]{2,})",
    flags: "iu",
    replacement: "[email]",
    example: "联系 alice@example.com 或 qa+test@team.example.org\n没有邮箱的记录",
    description: "提取常见 ASCII 邮箱用于检查或脱敏；不覆盖完整 RFC 地址语法。",
  },
  {
    id: "url",
    label: "网页链接",
    pattern: "https?://[^\\s<>\"']+",
    flags: "iu",
    replacement: "[url]",
    example: "文档 https://example.com/docs?q=token\n镜像 https://hf-mirror.com/",
    description: "提取 http/https 链接；结尾紧邻的标点可能需要人工确认。",
  },
  {
    id: "keyValue",
    label: "键值记录",
    pattern: "(?<key>[A-Za-z_][\\w.-]*)\\s*[:=]\\s*(?<value>[^\\r\\n]+)",
    flags: "u",
    replacement: "$<key>=$<value>",
    example: "model: Qwen/Qwen3-0.6B\nbatch_size = 32\nnotes: 中文语料",
    description: "按行提取 key: value 或 key=value 形式的配置记录。",
  },
] as const;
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
