export type NormalizationForm = "NFC" | "NFD" | "NFKC" | "NFKD";
export type UnicodeRepresentation = "codepoints" | "js" | "utf8" | "utf16";
const utf8Encoder = new TextEncoder();
export function representUnicode(text: string, format: UnicodeRepresentation): string {
  if (format === "utf8")
    return Array.from(utf8Encoder.encode(text), (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
  if (format === "utf16")
    return Array.from({ length: text.length }, (_, i) =>
      text.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0"),
    ).join(" ");
  return Array.from(text, (char) => {
    const code = char.codePointAt(0)!;
    return format === "codepoints"
      ? `U+${code.toString(16).toUpperCase().padStart(4, "0")}`
      : code > 0xffff
        ? `\\u{${code.toString(16).toUpperCase()}}`
        : `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
  }).join(format === "codepoints" ? " " : "");
}
export interface UnicodeEntry {
  character: string;
  codepoint: string;
  offset: number;
  utf16: string;
  utf8: string;
  grapheme: number;
  flags: string[];
}

/** Build once per analysis so each search only compares prepared strings. */
export function indexUnicodeEntries(entries: UnicodeEntry[]) {
  return entries.map((entry) => ({
    entry,
    search: [entry.character, entry.codepoint, entry.utf16, visibleCharacter(entry.character), ...entry.flags]
      .join(" ")
      .toLowerCase(),
  }));
}
export function filterUnicodeEntries(index: ReturnType<typeof indexUnicodeEntries>, query: string, flagged: boolean) {
  const search = query.toLowerCase();
  return index
    .filter(({ entry, search: value }) => (!flagged || entry.flags.length > 0) && (!search || value.includes(search)))
    .map(({ entry }) => entry);
}

const NAMES: Record<string, string> = {
  " ": "空格",
  "\t": "制表符",
  "\n": "换行",
  "\r": "回车",
  "\u00a0": "不换行空格",
  "\u200b": "零宽空格",
  "\u200c": "零宽非连接符",
  "\u200d": "零宽连接符",
  "\u2060": "单词连接符",
  "\ufeff": "BOM / 零宽不换行空格",
};
export function visibleCharacter(character: string): string {
  if (NAMES[character]) return NAMES[character];
  if (/\p{M}/u.test(character)) return `◌${character}`;
  if (/\p{C}|\p{Z}/u.test(character)) return `\\u{${character.codePointAt(0)!.toString(16).toUpperCase()}}`;
  return character;
}
export function unicodeFlags(character: string): string[] {
  const flags: string[] = [];
  if (/[\u3000\uFF01-\uFF60\uFFE0-\uFFE6]/u.test(character)) flags.push("全角形式");
  if (/[\uFF61-\uFFDC\uFFE8-\uFFEE]/u.test(character)) flags.push("半角形式");
  if (/\p{Cf}/u.test(character)) flags.push("格式 / 隐形");
  if (/\p{Cc}/u.test(character)) flags.push("控制字符");
  if (/\p{M}/u.test(character)) flags.push("组合标记");
  if (/\p{Z}/u.test(character)) flags.push("分隔空白");
  if (/\p{Cs}/u.test(character)) flags.push("孤立代理项");
  if (/[\u202a-\u202e\u2066-\u2069]/u.test(character)) flags.push("双向控制");
  if (character === "\uFFFD") flags.push("替换字符");
  return flags;
}
export function inspectUnicode(text: string): { entries: UnicodeEntry[]; graphemes: number; bytes: number } {
  const segments = Array.from(new Intl.Segmenter("und", { granularity: "grapheme" }).segment(text));
  let offset = 0;
  let grapheme = 0;
  const entries = Array.from(text, (character) => {
    while (grapheme + 1 < segments.length && segments[grapheme + 1].index <= offset) grapheme++;
    const flags = unicodeFlags(character);
    const entry: UnicodeEntry = {
      character,
      offset,
      grapheme: grapheme + 1,
      flags,
      codepoint: `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`,
      utf16: Array.from({ length: character.length }, (_, i) =>
        character.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0"),
      ).join(" "),
      utf8: Array.from(utf8Encoder.encode(character), (byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(
        " ",
      ),
    };
    offset += character.length;
    return entry;
  });
  return { entries, graphemes: segments.length, bytes: utf8Encoder.encode(text).length };
}
