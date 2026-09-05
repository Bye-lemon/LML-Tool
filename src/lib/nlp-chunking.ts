import type { TokenPiece } from "@/types/nlp";

export type ChunkMode = "characters" | "sentences" | "paragraphs" | "recursive" | "tokens";
export interface TextChunk {
  index: number;
  start: number;
  end: number;
  text: string;
  characters: number;
  tokens?: number;
  standalone_tokens?: number;
}

export const CHUNK_PRESETS: { label: string; detail: string; mode: ChunkMode; size: number; overlap: number }[] = [
  { label: "短段阅读", detail: "句段优先 · 256 / 32 字符", mode: "sentences", size: 256, overlap: 32 },
  { label: "文档检索", detail: "递归分隔 · 800 / 120 字符", mode: "recursive", size: 800, overlap: 120 },
  { label: "段落整理", detail: "段落优先 · 500 / 0 字符", mode: "paragraphs", size: 500, overlap: 0 },
  { label: "Token 预算", detail: "原文窗口 · 256 / 32 Token", mode: "tokens", size: 256, overlap: 32 },
];

/** Rule-based separators, in descending structural priority. Separators stay in
 * the source spans; this is intentionally not embedding/semantic chunking. */
const SEPARATOR_LEVELS = [/(?:\r?\n[\t ]*){2,}|\r{2,}/gu, /\r\n|\n|\r/gu, /[。！？!?；;]|\.(?=\s)/gu, /[\t ]+/gu];

export function chunkStructured(text: string, size: number, overlap: number, mode: "paragraphs" | "recursive") {
  validateChunkOptions(size, overlap);
  const offsets = boundaries(text);
  const charIndex = new Map(offsets.map((offset, index) => [offset, index]));
  const total = offsets.length - 1;
  const endpoints: number[] = [];
  const split = (start: number, end: number, level: number) => {
    if (end - start <= size || level >= SEPARATOR_LEVELS.length) {
      endpoints.push(end);
      return;
    }
    const fragment = text.slice(offsets[start], offsets[end]);
    const regex = new RegExp(SEPARATOR_LEVELS[level]);
    let cursor = start;
    for (const match of fragment.matchAll(regex)) {
      const cut = charIndex.get(offsets[start] + match.index + match[0].length)!;
      if (mode === "recursive") split(cursor, cut, level + 1);
      else endpoints.push(cut);
      cursor = cut;
    }
    if (cursor < end) {
      if (mode === "recursive") split(cursor, end, level + 1);
      else endpoints.push(end);
    }
  };
  split(0, total, 0);
  const chunks: TextChunk[] = [];
  let start = 0,
    candidate = 0;
  while (start < total) {
    const limit = Math.min(start + size, total);
    while (candidate < endpoints.length && endpoints[candidate] <= start + overlap) candidate++;
    let boundary = candidate,
      end = limit;
    while (boundary < endpoints.length && endpoints[boundary] <= limit) boundary++;
    if (limit < total && boundary > candidate) end = endpoints[boundary - 1];
    chunks.push(chunk(text, offsets[start], offsets[end], chunks.length));
    if (end === total) break;
    start = end - overlap;
  }
  return chunks;
}

export function summarizeChunks(chunks: TextChunk[]) {
  const totalCharacters = chunks.reduce((sum, item) => sum + item.characters, 0);
  let coveredCharacters = 0,
    previousEnd = 0;
  for (const item of chunks) {
    const newStart = Math.max(item.start, previousEnd);
    if (item.end > newStart) coveredCharacters += Array.from(item.text.slice(newStart - item.start)).length;
    previousEnd = Math.max(previousEnd, item.end);
  }
  const repeatedCharacters = totalCharacters - coveredCharacters;
  return {
    count: chunks.length,
    average: chunks.length ? totalCharacters / chunks.length : 0,
    maximum: chunks.reduce((max, item) => Math.max(max, item.characters), 0),
    minimum: chunks.length ? chunks.reduce((min, item) => Math.min(min, item.characters), Infinity) : 0,
    totalCharacters,
    coveredCharacters,
    repeatedCharacters,
    repetitionRatio: totalCharacters ? repeatedCharacters / totalCharacters : 0,
  };
}

/** Segments of the active block, partitioned at all overlap boundaries. */
export function chunkOverlapSegments(chunks: TextChunk[], index: number) {
  const active = chunks[index];
  if (!active) return [];
  const previousEnd = Math.min(active.end, Math.max(active.start, chunks[index - 1]?.end ?? active.start));
  const nextStart = Math.max(active.start, Math.min(active.end, chunks[index + 1]?.start ?? active.end));
  const boundaries = [...new Set([active.start, previousEnd, nextStart, active.end])].sort((a, b) => a - b);
  return boundaries.slice(0, -1).map((start, i) => ({
    start,
    end: boundaries[i + 1],
    text: active.text.slice(start - active.start, boundaries[i + 1] - active.start),
    previous: start < previousEnd,
    next: boundaries[i + 1] > nextStart,
  }));
}

export function validateChunkOptions(size: number, overlap: number) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 65536) throw new Error("块大小必须是 1–65536 的整数。");
  if (!Number.isSafeInteger(overlap) || overlap < 0 || overlap >= size)
    throw new Error("重叠量必须是大于等于 0、且小于块大小的整数。");
}

function boundaries(text: string) {
  const offsets = [0];
  for (const char of text) offsets.push(offsets[offsets.length - 1] + char.length);
  return offsets;
}

function chunk(text: string, start: number, end: number, index: number): TextChunk {
  const value = text.slice(start, end);
  return { index, start, end, text: value, characters: Array.from(value).length };
}

export function chunkCharacters(text: string, size: number, overlap: number, semantic = false): TextChunk[] {
  validateChunkOptions(size, overlap);
  const chars = Array.from(text);
  const offsets = boundaries(text);
  const chunks: TextChunk[] = [];
  let start = 0;
  while (start < chars.length) {
    let end = Math.min(start + size, chars.length);
    if (semantic && end < chars.length) {
      // Prefer the latest sentence/paragraph boundary inside the budget. Leave
      // at least overlap + 1 characters so every next chunk moves forward.
      for (let at = end; at > start + overlap; at--) {
        if (/[\n\r。！？!?;；.]/u.test(chars[at - 1])) {
          end = at;
          break;
        }
      }
    }
    chunks.push(chunk(text, offsets[start], offsets[end], chunks.length));
    if (end === chars.length) break;
    start = end - overlap;
  }
  return chunks;
}

export function chunkTokens(text: string, pieces: TokenPiece[], size: number, overlap: number): TextChunk[] {
  validateChunkOptions(size, overlap);
  if (!text) return [];
  const offsets = boundaries(text);
  const floor = (offset: number) => {
    let lo = 0,
      hi = offsets.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (offsets[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return offsets[lo];
  };
  const ceil = (offset: number) => {
    const lower = floor(offset);
    return lower === offset ? lower : lower + (text.codePointAt(lower)! > 0xffff ? 2 : 1);
  };
  const spans = pieces
    .filter((p) => !p.special && p.end > p.start)
    .map((p) => {
      if (!Number.isInteger(p.start) || !Number.isInteger(p.end) || p.start < 0 || p.end > text.length) {
        throw new Error("Tokenizer 返回了无效的原文位置。");
      }
      return { start: floor(p.start), end: ceil(p.end) };
    });
  for (let i = 1; i < spans.length; i++) {
    if (spans[i].start < spans[i - 1].start || spans[i].end < spans[i - 1].end) {
      throw new Error("该 Tokenizer 的原文位置不是顺序排列，暂不支持按 Token 切块。");
    }
  }
  if (!spans.length) return [{ ...chunk(text, 0, text.length, 0), tokens: 0 }];
  const chunks: TextChunk[] = [];
  let first = 0,
    start = 0;
  while (first < spans.length && start < text.length) {
    let stop = Math.min(first + size, spans.length);
    // Multiple byte tokens can describe one code point. Keep the entire
    // overlapping span together even when this exceeds the target budget.
    while (stop < spans.length && spans[stop].start < spans[stop - 1].end) stop++;
    const end = stop === spans.length ? text.length : Math.max(spans[stop - 1].end, spans[stop].start);
    chunks.push({ ...chunk(text, start, end, chunks.length), tokens: stop - first });
    if (stop === spans.length) break;
    let next = Math.max(first + 1, stop - overlap);
    // Rewind overlap to a whole character boundary; if that cannot progress,
    // reduce overlap instead. Never emit identical chunks indefinitely.
    while (next > first && spans[next - 1].end > spans[next].start) next--;
    if (next <= first || spans[next].start <= start) next = stop;
    first = next;
    start = spans[next].start;
  }
  return chunks;
}

export function chunksToJsonl(
  chunks: TextChunk[],
  metadata: { mode: ChunkMode; model?: string; size: number; overlap: number; measured_model?: string },
) {
  return chunks
    .map((item) => JSON.stringify({ ...item, ...metadata, offset_unit: "utf16", character_unit: "unicode-codepoint" }))
    .join("\n");
}
