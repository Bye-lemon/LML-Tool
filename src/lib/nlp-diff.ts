import { diffArrays } from "diff";
import type { TokenPiece } from "@/types/nlp";

export type DiffGranularity = "line" | "word" | "character" | "token";
export interface DiffOptions {
  granularity: DiffGranularity;
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
}
export interface DiffPart {
  kind: "equal" | "insert" | "delete";
  text: string;
  /** Original left-hand representation when equality ignores formatting. */
  beforeText?: string;
  count: number;
  tokenIds?: number[];
}
type Unit = { value: string; key: string; id?: number };
export function compareText(before: string, after: string, options: DiffOptions): DiffPart[] {
  if (options.granularity === "token") throw new Error("Token 比较需要缓存分词器返回的 ID 序列。");
  if (before.length > 64000 || after.length > 64000)
    throw new Error("每侧最多支持 64,000 个 UTF-16 单元，请缩小文本后比较。");
  const tokenize = (text: string) => {
    const raw =
      options.granularity === "line"
        ? (text.match(/[^\n]*\n|[^\n]+$/g) ?? [])
        : Array.from(
            new Intl.Segmenter("zh", { granularity: options.granularity === "word" ? "word" : "grapheme" }).segment(
              text,
            ),
            (item) => item.segment,
          );
    const units = raw
      .map((value) => ({ value, key: options.ignoreCase ? value.toLowerCase() : value }))
      .map((item) => ({ ...item, key: options.ignoreWhitespace ? item.key.replace(/\s+/gu, "") : item.key }));
    if (!options.ignoreWhitespace) return units;
    // Keep formatting in source values while ignoring it in comparison keys.
    const kept: Unit[] = [];
    let leading = "";
    for (const item of units) {
      if (item.key === "") {
        if (kept.length) kept[kept.length - 1].value += item.value;
        else leading += item.value;
      } else {
        kept.push({ ...item, value: leading + item.value });
        leading = "";
      }
    }
    return kept;
  };
  const a = tokenize(before),
    b = tokenize(after);
  const parts = compareUnits(a, b);
  if ((!a.length && before) || (!b.length && after))
    parts.unshift({ kind: "equal", text: !b.length ? after : "", beforeText: !a.length ? before : "", count: 0 });
  return parts;
}

/** Compare actual vocabulary IDs. Normalization is deliberately unavailable:
 * normalizing the input would change token boundaries and obscure the ID diff. */
export function compareTokens(before: TokenPiece[], after: TokenPiece[]): DiffPart[] {
  const units = (pieces: TokenPiece[]): Unit[] =>
    pieces.map((piece) => ({
      value: piece.token,
      key: `${piece.special ? "special" : "text"}:${piece.id}`,
      id: piece.id,
    }));
  return compareUnits(units(before), units(after));
}

function compareUnits(a: Unit[], b: Unit[]): DiffPart[] {
  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], item: Unit, before?: Unit) => {
    const last = parts.at(-1);
    if (last?.kind === kind) {
      if (before && (last.beforeText !== undefined || before.value !== item.value))
        last.beforeText =
          (last.beforeText ?? last.text) + (item.id === undefined ? before.value : ` · ${before.value}`);
      last.text += item.id === undefined ? item.value : ` · ${item.value}`;
      last.count++;
      if (item.id !== undefined) last.tokenIds!.push(item.id);
    } else
      parts.push({
        kind,
        text: item.value,
        count: 1,
        ...(before && before.value !== item.value ? { beforeText: before.value } : {}),
        ...(item.id === undefined ? {} : { tokenIds: [item.id] }),
      });
  };
  const hunks = diffArrays(a, b, { comparator: (left, right) => left.key === right.key });
  let leftIndex = 0;
  let rightIndex = 0;
  for (const hunk of hunks) {
    if (hunk.added) {
      for (const item of hunk.value) {
        push("insert", item);
        rightIndex++;
      }
    } else if (hunk.removed) {
      for (const item of hunk.value) {
        push("delete", item);
        leftIndex++;
      }
    } else {
      for (let i = 0; i < hunk.value.length; i++) {
        push("equal", b[rightIndex++], a[leftIndex++]);
      }
    }
  }
  return parts;
}
